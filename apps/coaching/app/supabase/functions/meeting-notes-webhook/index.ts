// Edge function: meeting-notes-webhook
//
// Receives Fireflies.ai webhooks fired on call completion. Each event carries
// the AI summary + transcript URL + attendee list. We:
//
//   1. Verify the shared-secret header (X-Fireflies-Signature or
//      X-Webhook-Secret depending on which one Fireflies actually sends ,
//      we accept both).
//   2. Match the call to one of our clients by attendee email first, then
//      by fuzzy meeting-title match against client name as a fallback.
//   3. Insert a meeting_notes row tagged source='fireflies' with the
//      summary, action items, key topics, and transcript URL.
//   4. Notify the coach so they see "new call notes ready" in-app.
//   5. Return 200 fast so Fireflies stops retrying. Errors get swallowed
//      into 200s on purpose, we'd rather log + investigate than have
//      Fireflies hammer the endpoint.
//
// Auth: FIREFLIES_WEBHOOK_SECRET env var.
//   supabase secrets set FIREFLIES_WEBHOOK_SECRET="$(openssl rand -base64 32)"
// If unset, we log a warning and accept the request anyway (dev mode).
//
// Payload shape (from Fireflies docs):
//   {
//     transcript_id, meeting_link, meeting_title, organizer_email, duration,
//     attendees: [{ email, name }],
//     transcript_url,
//     summary: {
//       keywords, action_items, outline, shorthand_bullet,
//       overview, bullet_gist, gist, short_summary
//     }
//   }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // ─── auth ────────────────────────────────────────────────────────────────
  const expected = Deno.env.get("FIREFLIES_WEBHOOK_SECRET");
  const provided =
    req.headers.get("x-fireflies-signature") ??
    req.headers.get("x-webhook-secret") ??
    req.headers.get("x-fireflies-webhook-secret");
  if (!expected) {
    console.warn("fireflies_webhook_secret_not_configured: accepting anyway (dev mode)");
  } else if (provided !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  // ─── payload ─────────────────────────────────────────────────────────────
  let payload: any = {};
  try { payload = await req.json(); } catch { return json({ error: "invalid_body" }, 400); }

  // Fireflies sometimes wraps the meeting object in { data: { ... } } or
  // { meeting: { ... } }. Unwrap if present.
  const data = payload.data ?? payload.meeting ?? payload;

  const transcriptId: string = data.transcript_id ?? data.id ?? "";
  if (!transcriptId) {
    console.warn("fireflies_webhook_missing_transcript_id", payload);
    return json({ ok: true, ignored: true, reason: "missing_transcript_id" }, 200);
  }

  const meetingTitle: string = (data.meeting_title ?? data.title ?? "").toString();
  const organizerEmail: string = (data.organizer_email ?? data.organizer?.email ?? "").toString().toLowerCase();
  const durationSecRaw = data.duration ?? data.duration_seconds ?? 0;
  // Fireflies docs are inconsistent, some payloads send seconds, some send
  // minutes already. Heuristic: anything over 240 we treat as seconds.
  const durationMin = Number(durationSecRaw) > 240
    ? Math.round(Number(durationSecRaw) / 60)
    : Math.round(Number(durationSecRaw) || 0);
  const transcriptUrl: string = data.transcript_url ?? data.meeting_link ?? "";
  const attendees: Array<{ email?: string; name?: string }> = Array.isArray(data.attendees) ? data.attendees : [];
  const summary = data.summary ?? {};

  const actionItems = normalizeActionItems(summary.action_items);
  const keyTopics   = normalizeKeywords(summary.keywords);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // ─── match coach ─────────────────────────────────────────────────────────
  // Organizer email is the most reliable signal, that's the coach who owns
  // the Fireflies seat. Fallback: pick the first coach in the table (single-
  // coach deploys are common in early days of this product).
  let coachId: string | null = null;
  if (organizerEmail) {
    const { data: coach } = await supabase
      .from("coaches").select("id").eq("email", organizerEmail).maybeSingle();
    if (coach) coachId = coach.id;
  }
  if (!coachId) {
    const { data: anyCoach } = await supabase
      .from("coaches").select("id").order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (anyCoach) coachId = anyCoach.id;
  }

  // ─── match client ────────────────────────────────────────────────────────
  // Priority order:
  //   1. Attendee email matches a client row (strongest signal).
  //   2. Meeting title fuzzy-matches a client's name or handle.
  //   3. Leave client_id null, coach can still see the notes pinned to "no
  //      client" and reassign.
  let clientId: string | null = null;
  const attendeeEmails = attendees
    .map((a) => (a.email ?? "").toLowerCase().trim())
    .filter((e) => e && e !== organizerEmail);

  if (attendeeEmails.length > 0) {
    const { data: matched } = await supabase
      .from("clients").select("id, email, name").in("email", attendeeEmails);
    if (matched && matched.length > 0) clientId = matched[0].id;
  }

  if (!clientId && meetingTitle) {
    // Fuzzy title match: pull all clients for this coach, lowercase compare
    // against meeting_title. We do this in app code rather than SQL ilike
    // because the title is usually "<First Last> // weekly check-in" or
    // "<Coach> <-> <Client>" and we want either side to count as a hit.
    const { data: roster } = await supabase
      .from("clients")
      .select("id, name")
      .eq("coach_id", coachId ?? "")
      .limit(500);
    if (roster && roster.length > 0) {
      const t = meetingTitle.toLowerCase();
      const hit = roster.find((c: any) => {
        const name = (c.name ?? "").toLowerCase().trim();
        if (!name) return false;
        if (t.includes(name)) return true;
        // Also try first-name-only match if their full name didn't land.
        const first = name.split(/\s+/)[0];
        return first.length >= 3 && t.includes(first);
      });
      if (hit) clientId = hit.id;
    }
  }

  // ─── infer meeting kind ──────────────────────────────────────────────────
  const meetingKind = inferKind(meetingTitle);

  // ─── upsert meeting_notes ────────────────────────────────────────────────
  // Key on fireflies_transcript_id so retries are idempotent. We carry
  // booking_id=null on these rows, Fireflies-sourced notes float free of
  // the Cal.com booking spine.
  const { error: insertError } = await supabase
    .from("meeting_notes")
    .upsert(
      {
        client_id: clientId,
        coach_id: coachId,
        source: "fireflies",
        meeting_kind: meetingKind,
        meeting_title: meetingTitle,
        kind: meetingKind, // mirror into the original column so existing UIs filter cleanly
        summary: summary.short_summary ?? summary.overview ?? summary.gist ?? null,
        raw_summary: summary,
        action_items: actionItems,
        key_topics: keyTopics,
        transcript_url: transcriptUrl,
        fireflies_transcript_id: transcriptId,
        duration_minutes: durationMin || null,
      },
      { onConflict: "fireflies_transcript_id" },
    );

  if (insertError) {
    console.error("meeting_notes_insert_failed", insertError.message, { transcriptId });
    // Still return 200, re-driving from Fireflies retries won't fix a
    // schema/permission bug. We log and move on.
    return json({ ok: true, warning: "insert_failed", message: insertError.message }, 200);
  }

  // ─── notify coach ────────────────────────────────────────────────────────
  if (coachId) {
    const bodyParts = [meetingTitle || "Untitled call"];
    if (durationMin) bodyParts.push(`${durationMin} min`);
    const { error: notifyError } = await supabase.from("notifications").insert({
      coach_id: coachId,
      kind: "meeting_notes_received",
      title: "New call notes from Fireflies",
      body: bodyParts.join(" · "),
      link_path: clientId ? `/clients/${clientId}#notes` : `/meeting-notes`,
    });
    if (notifyError) {
      console.warn("notifications_insert_failed", notifyError.message);
    }
  }

  return json({
    ok: true,
    transcript_id: transcriptId,
    coach_id: coachId,
    client_id: clientId,
    meeting_kind: meetingKind,
    action_items_count: actionItems.length,
  }, 200);
});

// ─── helpers ───────────────────────────────────────────────────────────────

/** Fireflies sends action_items as either a string (newline-joined),
 *  string[], or [{ text }]. Normalize to text[]. */
function normalizeActionItems(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((x) => typeof x === "string" ? x : (x as any)?.text ?? "")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n|•|–|,|;/)
      .map((s) => s.replace(/^[-*\d.)\s]+/, "").trim())
      .filter((s) => s.length > 2);
  }
  return [];
}

/** Fireflies sends keywords as either string[] or comma-joined string. */
function normalizeKeywords(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/** Post-pivot: only 'group_call' kind exists on bookings, so meeting notes
 *  inherit that single value. The schema enum was simplified alongside the
 *  pivot; keeping any of the old variants here would foreign-key-conflict. */
function inferKind(_title: string): "group_call" {
  return "group_call";
}
