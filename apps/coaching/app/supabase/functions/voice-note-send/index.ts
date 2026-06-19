// Edge function: voice-note-send
//
// Coach records 30-60 sec of audio in CoachToday. SPA uploads here via
// multipart/form-data. We:
//   1. Stash the audio in the private "voice-notes" storage bucket
//   2. Create a coach_voice_notes row
//   3. Resolve audience to a set of client_ids
//   4. Insert one voice_note_deliveries row per recipient
//   5. Insert one notifications row per recipient so it shows up in their drawer
//   6. (Optional) fire push to subscribed clients via existing push infra
//
// Multipart form fields:
//   audio       (File, required), webm/opus, mp4/aac, mp3, ogg, or wav
//   duration_sec  (number)
//   caption     (text, optional)
//   audience    ('active_clients' | 'one_on_one' | 'group' | 'custom')
//   recipient_ids (json array of uuids, only when audience='custom')
//
// Auth: coach passcode (X-Coach-Passcode header) OR client token
// (X-Client-Token header), the client path records a 1:1 voice note from the
// client back to their assigned coach (Panel Loop R1 P0 #1).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach, requireClient, coachFromRequest } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";
import { sendWebPush } from "../_shared/webpush.js";
import { sendCoachEmail } from "../_shared/coach_email.js";
import { pushToRecipient } from "../_shared/push_notify.js";

// VAPID for the client → coach push fanout (R2 P1). Same env vars the
// automation-runner uses; if missing, push is skipped silently and the
// in-app notification still lands.
const VAPID_PUBLIC_KEY  = Deno.env.get("VAPID_PUBLIC_KEY")  ?? "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT     = Deno.env.get("VAPID_SUBJECT")     ?? "mailto:ops@jacobandnuno.com";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Branch on identity. A client token wins if present (clients only send
  // 1:1 voice notes to their assigned coach). Otherwise fall back to the
  // coach passcode path that already handles broadcasts.
  const hasClientToken = !!req.headers.get("x-client-token");
  if (hasClientToken) {
    return await handleClientSend(req, supabase);
  }

  const ce = requireCoach(req);
  if (ce) return ce;

  const coach = await coachFromRequest(supabase, req);
  if (!coach) return json({ error: "no_active_coach" }, 500);

  // Pull full coach record so we have name for notification copy + push.
  const { data: coachFull } = await supabase
    .from("coaches")
    .select("id, name, handle")
    .eq("id", coach.id)
    .maybeSingle();
  const coachName = coachFull?.name ?? "Your coach";

  // ---- Parse multipart -----------------------------------------------------
  let form: FormData;
  try {
    form = await req.formData();
  } catch (e) {
    return json({ error: "invalid_multipart", detail: String(e) }, 400);
  }
  const file = form.get("audio");
  if (!(file instanceof File)) return json({ error: "audio_required" }, 400);
  if (file.size === 0) return json({ error: "audio_empty" }, 400);
  if (file.size > 5_242_880) return json({ error: "audio_too_large", max_bytes: 5_242_880 }, 413);

  const duration_sec = Number(form.get("duration_sec") ?? 0) || null;
  const caption = (form.get("caption") as string | null)?.toString().slice(0, 500) || null;
  const audience = ((form.get("audience") as string | null) || "active_clients").toLowerCase();
  if (!["active_clients","one_on_one","group","custom"].includes(audience)) {
    return json({ error: "invalid_audience" }, 400);
  }
  let recipientIds: string[] = [];
  if (audience === "custom") {
    const raw = form.get("recipient_ids");
    try { recipientIds = JSON.parse(String(raw ?? "[]")); } catch { return json({ error: "invalid_recipient_ids" }, 400); }
    if (!Array.isArray(recipientIds) || recipientIds.length === 0) return json({ error: "no_recipients" }, 400);
  }

  // Mime + extension. We accept webm/opus (Chrome/Firefox default), mp4/aac
  // (iOS Safari), plus mp3, ogg, wav for completeness.
  const mime = file.type || "audio/webm";
  const ext = ({
    "audio/webm": "webm",
    "audio/mp4":  "m4a",
    "audio/mpeg": "mp3",
    "audio/ogg":  "ogg",
    "audio/wav":  "wav",
  } as Record<string, string>)[mime] || "bin";

  // ---- 1. Insert the voice note row (so we have the id for the storage key)
  const { data: vn, error: vnErr } = await supabase
    .from("coach_voice_notes")
    .insert({
      coach_id: coach.id,
      audio_path: "",              // we update below once uploaded
      audio_mime: mime,
      duration_sec,
      caption,
      audience,
      recipient_ids: recipientIds,
    })
    .select("id")
    .single();
  if (vnErr || !vn) return json({ error: vnErr?.message ?? "voice_note_insert_failed" }, 500);

  const audioPath = `${coach.id}/${vn.id}.${ext}`;

  // ---- 2. Upload audio to storage -----------------------------------------
  const audioBytes = new Uint8Array(await file.arrayBuffer());
  const { error: upErr } = await supabase.storage
    .from("voice-notes")
    .upload(audioPath, audioBytes, {
      contentType: mime,
      upsert: true,
    });
  if (upErr) {
    // Roll the row back so we don't leave an orphan.
    await supabase.from("coach_voice_notes").delete().eq("id", vn.id);
    return json({ error: "audio_upload_failed", detail: upErr.message }, 500);
  }
  await supabase.from("coach_voice_notes").update({ audio_path: audioPath }).eq("id", vn.id);

  // Transcription: Whisper when OPENAI_API_KEY is configured, so inbound
  // notes are skimmable text instead of mandatory audio. Runs in the
  // background; the card shows the transcript once it lands.
  const openaiKey = Deno.env.get("OPENAI_API_KEY");
  if (openaiKey) {
    const transcribe = (async () => {
      try {
        const fd2 = new FormData();
        fd2.append("file", new Blob([audioBytes], { type: mime }), `note.${ext}`);
        fd2.append("model", "whisper-1");
        const tr = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: { "Authorization": `Bearer ${openaiKey}` },
          body: fd2,
        });
        if (tr.ok) {
          const tj = await tr.json().catch(() => ({}));
          if (tj?.text) {
            await supabase.from("coach_voice_notes")
              .update({ transcript: String(tj.text).slice(0, 4000) })
              .eq("id", vn.id);
          }
        } else {
          console.warn("voice_note.transcribe_failed", tr.status);
        }
      } catch (e) {
        console.warn("voice_note.transcribe_threw", String(e).slice(0, 160));
      }
    })();
    try { (globalThis as any).EdgeRuntime?.waitUntil?.(transcribe); } catch { /* best effort */ }
  } else {
    console.log("voice_note.transcription_skipped_no_openai_key");
  }

  // ---- 3. Resolve audience to client_ids -----------------------------------
  // Live tier set (20260617001000_reconcile_tier_schema_drift): the legacy
  // "one_on_one" tier no longer exists. Paid tiers are app/app_calls/solo/
  // solo_calls/group. "All active" must reach every paying client, not just
  // group, or the majority of paid members silently miss coach broadcasts
  // (P1-8/21/29). One-on-one now maps to the solo tiers.
  const PAID_TIERS = ["app", "app_calls", "solo", "solo_calls", "group"];
  let clientIds: string[] = [];
  if (audience === "custom") {
    clientIds = recipientIds;
    // Demo isolation (P1-14): a walkthrough passcode must not reach real
    // clients even via an explicit recipient list. Scope custom sends to the
    // demo coach's own sandbox roster.
    if (coach.handle === "demo" && clientIds.length > 0) {
      const { data: owned } = await supabase
        .from("clients")
        .select("id")
        .in("id", clientIds)
        .or(`coach_id.eq.${coach.id},assigned_coach_id.eq.${coach.id}`);
      clientIds = (owned ?? []).map((c: any) => c.id);
    }
  } else {
    let q = supabase.from("clients").select("id").eq("status", "active");
    // Shared cohort: real coaches (Jacob, Nuno) co-run ALL clients, so a
    // broadcast reaches the whole paying roster. Demo stays scoped to its own
    // sandbox clients so a walkthrough passcode can't message real people.
    if (coach.handle === "demo") {
      q = q.or(`coach_id.eq.${coach.id},assigned_coach_id.eq.${coach.id}`);
    }
    if (audience === "active_clients") q = q.in("tier", PAID_TIERS);
    if (audience === "one_on_one")     q = q.in("tier", ["solo", "solo_calls"]);
    if (audience === "group")          q = q.eq("tier", "group");
    const { data, error } = await q;
    if (error) { console.error("voice_note_audience_query_failed", error.message); return json({ error: "audience_query_failed" }, 500); }
    clientIds = (data ?? []).map((c: any) => c.id);
  }
  if (clientIds.length === 0) {
    // No recipients but the audio is uploaded. Leave the row so the coach
    // can see "0 delivered" and we don't waste the recording.
    return json({ voice_note_id: vn.id, delivered_to: 0, warning: "no_active_clients" }, 200);
  }

  // ---- 4. Bulk-insert deliveries -------------------------------------------
  const deliveries = clientIds.map((cid) => ({
    voice_note_id: vn.id,
    client_id: cid,
  }));
  const { error: delErr } = await supabase.from("voice_note_deliveries").insert(deliveries);
  if (delErr) console.error("voice_note_delivery_insert_failed", delErr.message);

  // ---- 5. Notifications row per client -------------------------------------
  // Title + body are coach voice, no AI tells, no em dashes.
  const title = caption ? caption : `New voice note from ${coachName}`;
  const body = caption ? `${coachName} sent a quick voice note. Tap to listen.` : null;
  const notifs = clientIds.map((cid) => ({
    client_id: cid,
    kind: "voice_note",
    title,
    body,
    link_path: `/voice-notes/${vn.id}`,
  }));
  await supabase.from("notifications").insert(notifs);

  // ---- 6. Update denormalized count ---------------------------------------
  await supabase.from("coach_voice_notes").update({ delivered_to: clientIds.length }).eq("id", vn.id);

  // ---- 7. Event log -------------------------------------------------------
  await logEvent(supabase, "voice_note.sent", {
    coach_id: coach.id,
    props: {
      voice_note_id: vn.id,
      audience,
      delivered_to: clientIds.length,
      duration_sec,
      has_caption: !!caption,
    },
  });

  return json({
    voice_note_id: vn.id,
    delivered_to: clientIds.length,
  }, 200);
});

// ---------------------------------------------------------------------------
// Client → coach voice note (Panel Loop R1 P0 #1)
//
// Mirrors the coach path but flipped: the client uploads audio, we stash it
// under voice-notes/<client_id>/<uuid>.<ext>, write a row with from_client_id
// + to_coach_id set to the client's assigned coach, and drop a notification
// in the coach's drawer.
// ---------------------------------------------------------------------------
async function handleClientSend(req: Request, supabase: any): Promise<Response> {
  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  // Look up client + their coach for delivery.
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, assigned_coach_id, coach_id, tier")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  const toCoachId = client.assigned_coach_id ?? client.coach_id;
  if (!toCoachId) return json({ error: "no_assigned_coach" }, 400);

  // Parse multipart, same shape as the coach path.
  let form: FormData;
  try {
    form = await req.formData();
  } catch (e) {
    return json({ error: "invalid_multipart", detail: String(e) }, 400);
  }
  const file = form.get("audio");
  if (!(file instanceof File)) return json({ error: "audio_required" }, 400);
  if (file.size === 0) return json({ error: "audio_empty" }, 400);
  if (file.size > 5_242_880) return json({ error: "audio_too_large", max_bytes: 5_242_880 }, 413);

  const duration_sec = Number(form.get("duration_sec") ?? 0) || null;
  const caption = (form.get("caption") as string | null)?.toString().slice(0, 500) || null;
  // R2 P1: SPA threads a reply off the coach voice note the client is
  // answering. Server stores the pointer so the coach surface can render
  // "in reply to: <preview>" above the inbound note. UUID-shaped or null;
  // anything else gets dropped silently, we don't want to fail the send
  // over a malformed optional field.
  const replyToRaw = (form.get("reply_to_voice_note_id") as string | null)?.toString().trim() || null;
  const replyToVoiceNoteId = (replyToRaw && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(replyToRaw))
    ? replyToRaw
    : null;

  const mime = file.type || "audio/webm";
  const ext = ({
    "audio/webm": "webm",
    "audio/mp4":  "m4a",
    "audio/mpeg": "mp3",
    "audio/ogg":  "ogg",
    "audio/wav":  "wav",
  } as Record<string, string>)[mime] || "bin";

  // Insert the row first so we have the id for the storage key. The
  // reply_to_voice_note_id column lands in the 20260604050000 migration;
  // if it isn't applied yet, retry without that field so the send still
  // lands and only the threading link is dropped.
  const baseInsert: Record<string, unknown> = {
    coach_id: null,
    from_client_id: clientId,
    to_coach_id: toCoachId,
    audio_path: "",
    audio_mime: mime,
    duration_sec,
    caption,
    audience: "one_on_one",
  };
  if (replyToVoiceNoteId) baseInsert.reply_to_voice_note_id = replyToVoiceNoteId;
  let { data: vn, error: vnErr } = await supabase
    .from("coach_voice_notes")
    .insert(baseInsert)
    .select("id")
    .single();
  if (vnErr && (vnErr.code === "42703" || /column .* does not exist/i.test(vnErr.message ?? ""))) {
    delete baseInsert.reply_to_voice_note_id;
    const retry = await supabase
      .from("coach_voice_notes")
      .insert(baseInsert)
      .select("id")
      .single();
    vn = retry.data;
    vnErr = retry.error as any;
  }
  if (vnErr || !vn) return json({ error: vnErr?.message ?? "voice_note_insert_failed" }, 500);

  // Storage path: voice-notes/<from_id>/<uuid>.<ext>  (matches the coach
  // path's per-sender prefix so signed-URL minting is symmetric).
  const audioPath = `${clientId}/${vn.id}.${ext}`;
  const audioBytes = new Uint8Array(await file.arrayBuffer());
  const { error: upErr } = await supabase.storage
    .from("voice-notes")
    .upload(audioPath, audioBytes, { contentType: mime, upsert: true });
  if (upErr) {
    await supabase.from("coach_voice_notes").delete().eq("id", vn.id);
    return json({ error: "audio_upload_failed", detail: upErr.message }, 500);
  }
  await supabase.from("coach_voice_notes").update({ audio_path: audioPath }).eq("id", vn.id);

  // Notify the coach so it surfaces in their drawer.
  const clientName = client.preferred_name ?? client.name ?? "A client";
  // Push email so the coach hears about it without opening the app
  // (logged-only until RESEND_API_KEY is configured).
  sendCoachEmail(
    supabase,
    toCoachId,
    `Voice note from ${clientName}`,
    `${clientName} sent you a voice note${caption ? `: "${caption}"` : ""}. Open the app to listen and reply.`,
    "client_messages",
  ).catch(() => {});
  // Web push to the coach's subscribed devices.
  pushToRecipient(supabase, { coach_id: toCoachId }, {
    title: `Voice note from ${clientName}`,
    body: caption || "Tap to listen.",
    tag: "voice-note",
  }, "client_messages").catch(() => {});
  const pushTitle = caption ? caption : `New voice note from ${clientName}`;
  const pushBody  = caption ? `${clientName} sent a voice note. Tap to listen.` : "Tap to listen.";
  await supabase.from("notifications").insert({
    coach_id: toCoachId,
    kind: "voice_note_inbound",
    title: pushTitle,
    body: caption ? `${clientName} sent a voice note. Tap to listen.` : null,
    link_path: `/voice-notes/${vn.id}`,
  });

  // R2 P1: web-push fan-out to the coach so they get the buzz on
  // their phone, not just an in-app dot. Mirrors the broadcast path
  // (which already does this for clients) flipped for coaches.
  // Tolerant of: no VAPID env, no coach_id column on push_subscriptions
  // (the schema only has client_id / lead_id today, if a coach_id
  // column has been added in a later migration we'll find subs; if
  // not, the select returns nothing and we skip silently).
  if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
    try {
      const { data: coachSubs } = await supabase
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("coach_id", toCoachId)
        .is("failed_at", null);
      const payload = JSON.stringify({
        title: pushTitle,
        body: pushBody,
        url: `/voice-notes/${vn.id}`,
        tag: "voice_note_inbound",
      });
      for (const sub of (coachSubs ?? [])) {
        try {
          const res = await sendWebPush({
            subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            vapid: { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT },
            ttl: 86400,
          });
          if (res.ok) {
            await supabase.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", sub.id);
          } else if (res.status === 404 || res.status === 410) {
            await supabase.from("push_subscriptions").update({ failed_at: new Date().toISOString(), failure_reason: `gone_${res.status}` }).eq("id", sub.id);
          }
        } catch (e) {
          console.warn("coach_push_send_threw", { id: sub.id, error: String(e) });
        }
      }
    } catch (_) { /* push_subscriptions may not have coach_id column yet */ }
  }

  await logEvent(supabase, "voice_note.sent_by_client", {
    client_id: clientId,
    coach_id: toCoachId,
    props: {
      voice_note_id: vn.id,
      duration_sec,
      has_caption: !!caption,
    },
  });

  return json({
    voice_note_id: vn.id,
    to_coach_id: toCoachId,
  }, 200);
}
