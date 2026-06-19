// Edge function: notify-when-live
//
// Public endpoint. Minimal email-only "notify me when checkout opens" form.
// Replaces the prior StartCheckoutModal flow which was creating a free
// client + lead + DM-channel signup; per Ethan, checkout should be a
// typical SaaS checkout on the website, not a custom DM-coordination
// funnel. When the coach hasn't pasted a live Stripe URL yet, the SPA
// shows a tiny "notify me" button that posts here, which:
//   - rate-limits per IP
//   - email-keyed UPSERTs a leads row with source='notify_when_live',
//     tier_interest='group', status='new'
//   - fans a coach notification to every active non-demo coach so they
//     can email the live Stripe URL the moment it's wired
//
// No free client creation. No IG capture. No DM coordination. The lead
// is purely an "email me when checkout opens" signal.
//
// Body: { email, source_url? }
// Returns: { ok: true, lead_id, already_subscribed? }
//
// Auth: public, rate-limited per IP.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  if (!body.email || typeof body.email !== "string") return json({ error: "email_required" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return json({ error: "invalid_email" }, 400);

  const ip = clientIp(req);
  // Was calling rateLimit with the legacy (key, max, windowSec) signature
  // against the new (buckets[]) API; rl.ok was always undefined → always 429.
  // Migrated to the buckets[] API matching every other public endpoint.
  // 20/hour per IP, 5/minute per email — same shape as free-signup.
  const rl = await rateLimit(supabase, [
    { key: `notify-when-live:ip:${ip}`, max: 20, windowSec: 3600 },
    { key: `notify-when-live:email:${String(body.email).trim().toLowerCase()}`, max: 5, windowSec: 60 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  const email = String(body.email).trim().toLowerCase();
  const sourceUrl = typeof body.source_url === "string" ? body.source_url.slice(0, 1000) : null;

  // Email-keyed UPSERT: if there's already a lead for this email, just
  // refresh the source/status so the coach sees a fresh signal. Otherwise
  // INSERT a tight leads row with the minimum information needed.
  let leadId: string | null = null;
  let alreadySubscribed = false;
  try {
    const { data: existingLead } = await supabase
      .from("leads")
      .select("id, source, notes")
      .eq("email", email)
      .maybeSingle();

    if (existingLead) {
      alreadySubscribed = true;
      const appendLine = "re-pinged: clicked Notify me when checkout opens.";
      const mergedNotes = existingLead.notes && String(existingLead.notes).trim()
        ? `${existingLead.notes}\n\n${appendLine}`
        : appendLine;
      await supabase
        .from("leads")
        .update({
          tier_interest: "group",
          status: "new",
          source: "notify_when_live",
          source_url: sourceUrl,
          notes: mergedNotes,
        })
        .eq("id", existingLead.id);
      leadId = existingLead.id;
    } else {
      const { data: leadRow, error: leadErr } = await supabase.from("leads").insert({
        email,
        tier_interest: "group",
        status: "new",
        source: "notify_when_live",
        source_url: sourceUrl,
        notes: "clicked Notify me when checkout opens. email when Stripe URL is live.",
      }).select("id").single();
      if (leadErr) {
        console.warn("notify_when_live.lead_insert_failed", leadErr.message);
      } else {
        leadId = leadRow?.id ?? null;
      }
    }
  } catch (e) {
    console.warn("notify_when_live.lead_threw", (e as Error)?.message ?? e);
  }

  await logEvent(supabase, "notify_when_live.subscribed", {
    lead_id: leadId ?? undefined,
    props: { source_url: sourceUrl, already_subscribed: alreadySubscribed },
  });

  // Fan a coach notification to every active non-demo coach so whoever
  // is at their phone first can mark the email when Stripe goes live.
  try {
    const { data: coachRows } = await supabase
      .from("coaches")
      .select("id")
      .eq("active", true)
      .neq("handle", "demo");
    const rows = (coachRows ?? []).filter((c: any) => c?.id);
    if (rows.length > 0) {
      const body_text = `${email} clicked "Notify me when checkout opens". email them the live Stripe URL when wired.`;
      await supabase.from("notifications").insert(rows.map((c: any) => ({
        coach_id: c.id,
        kind: "notify_when_live_lead",
        title: "Notify-me signup",
        body: body_text,
        link_path: leadId ? `/coach/leads?id=${leadId}` : "/coach/today",
      })));
    }
  } catch (e) {
    console.warn("notify_when_live.notification_threw", (e as Error)?.message ?? e);
  }

  return json({ ok: true, lead_id: leadId, already_subscribed: alreadySubscribed }, 200);
});
