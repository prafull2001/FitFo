// Edge function: lead-capture
//
// Public endpoint. Opt-in form from landing pages, IG/TikTok bio links,
// quiz funnels, etc.
//
// Body: { email, phone?, name?, source?, source_url?, utm?, tier_interest?, coach_preference? }
// Returns: { lead_id, next_step: 'qualifier' | 'book' | 'thanks' }
//
// Always creates (or upserts) a lead, then fires lead.created event so the
// new-lead-nurture automation can kick off.
//
// Auth: public, rate-limited per IP + per-email.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { normalizeInstagramHandle, normalizeTiktokHandle } from "../_shared/handles.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // R30i (Mike): null/array JSON bodies bypassed the try/catch and crashed
  // when later code accessed body.x on null. Normalize to an object always.
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  if (!body.email && !body.phone) return json({ error: "email_or_phone_required" }, 400);
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return json({ error: "invalid_email" }, 400);
  }
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    return json({ error: "name_required" }, 400);
  }
  // R30v (sim Hannah/Lex/Priya/Tyler/River/Becca): tier_interest validation
  // was case-sensitive and rejected "Group" with cryptic 400s.
  // Normalize to lowercase before validating.
  if (body.tier_interest) {
    const rawTier = String(body.tier_interest).trim().toLowerCase();
    body.tier_interest = rawTier;
    if (!["free","group"].includes(body.tier_interest)) {
      return json({ error: "invalid_tier_interest", got: body.tier_interest, expected: ["free","group"] }, 400);
    }
  }

  // R30f: IG handle is now REQUIRED for landing-page captures. SMS is cut so
  // IG DM (via ManyChat or coach-manual Live Chat) is the primary
  // cross-window comms channel. Without an IG handle the lead is essentially
  // unreachable for warm follow-up. We exempt source="lead_magnet" (top-of-
  // funnel guide opt-ins where we only want email) and source="coach_intake"
  // (manual lead creation from coach side).
  const REQUIRE_IG = !["lead_magnet", "coach_intake"].includes(String(body.source ?? ""));
  if (REQUIRE_IG) {
    const rawIg = String(body.instagram_handle ?? body.instagram ?? "").trim();
    if (!rawIg) return json({ error: "instagram_required" }, 400);
    // Validation matches client-side: alphanumerics + . + _, max 30 chars,
    // after stripping @ or profile URL prefix. We do the strip here to avoid
    // false negatives if the client sent a different shape.
    let probe = rawIg;
    if (probe.startsWith("@")) probe = probe.slice(1);
    const urlM = probe.match(/instagram\.com\/([^/?#]+)/i);
    if (urlM) probe = urlM[1];
    probe = probe.toLowerCase().replace(/\s+/g, "");
    if (!/^[a-z0-9._]{1,30}$/.test(probe)) return json({ error: "invalid_instagram" }, 400);
  }

  // Jacob and Nuno are equal coach partners. ManyChat links and landing pages
  // can pass coach_handle=jacob or coach_handle=nuno to attribute the lead to
  // the right coach. Resolve the handle to that coach's UUID via the coaches
  // table; fall back to env-configured default if no handle (or unknown
  // handle) is provided. An explicit coach_preference UUID always wins.
  let coachPreferenceId: string | null = null;
  if (body.coach_preference && /^[0-9a-f]{8}-/.test(String(body.coach_preference))) {
    coachPreferenceId = body.coach_preference;
  } else if (body.coach_handle && typeof body.coach_handle === "string") {
    const handle = body.coach_handle.trim().toLowerCase();
    if (handle) {
      const { data: coachRow } = await supabase
        .from("coaches")
        .select("id")
        .eq("handle", handle)
        .maybeSingle();
      if (coachRow?.id) {
        coachPreferenceId = coachRow.id;
      } else {
        // Hardcoded fallback for the two known coach handles, in case the
        // coaches table lookup misses (e.g. row not yet seeded in a given env).
        if (handle === "nuno") coachPreferenceId = "b50affa6-8515-4c90-a619-1fce62ed4bb5";
        else if (handle === "jacob") coachPreferenceId = "effe4529-0af5-4850-8b17-12debedc1b4a";
      }
    }
  }
  if (!coachPreferenceId) {
    coachPreferenceId = Deno.env.get("JACOB_COACH_ID") ?? null;
  }

  // R30m (Mike P1): idempotency-before-rate-limit. Triple-clicking submit on
  // the Apply modal was locking legit users out for an hour because every
  // click charged the per-email 3/hour bucket. Now: if there's a lead row
  // with this email created in the last 5 minutes, treat the second+ POSTs
  // as idempotent duplicates and return the existing lead_id without
  // charging rate-limit at all. The lead has already been captured; the
  // user just clicked twice.
  const emailLc = (body.email ?? "").toLowerCase();
  if (emailLc) {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: recentDup } = await supabase
      .from("leads")
      .select("id, created_at")
      .eq("email", emailLc)
      .gte("created_at", fiveMinAgo)
      .maybeSingle();
    if (recentDup) {
      return json({ lead_id: recentDup.id, next_step: "qualifier", deduped: true }, 200);
    }
  }

  // Rate limit aggressively, this is the most-abused public endpoint.
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `lead-capture:ip:${ip}`, max: 10, windowSec: 600 },
    { key: `lead-capture:email:${emailLc}`, max: 3, windowSec: 3600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Normalize social handles before storing
  const igHandle = normalizeInstagramHandle(body.instagram_handle ?? body.instagram ?? null);
  const tikHandle = normalizeTiktokHandle(body.tiktok_handle ?? body.tiktok ?? null);

  // If we don't have an explicit IG handle but source_url is an IG profile,
  // pull it from there as a best-effort attribution
  const igFromSourceUrl = !igHandle && body.source_url ? normalizeInstagramHandle(body.source_url) : null;
  const finalIg = igHandle ?? igFromSourceUrl;

  // Upsert by email (canonical); if no email, by phone.
  const matchOn = body.email ? "email" : "phone";
  const matchVal = (body.email ?? body.phone).toLowerCase();
  const { data: existing } = await supabase
    .from("leads")
    .select("id, status")
    .eq(matchOn, matchVal)
    .maybeSingle();

  // Normalize referral_source to a small allow-list. Free text would let the
  // public POST land arbitrary strings in the analytics column.
  const ALLOWED_REFERRAL_SOURCES = new Set([
    "instagram", "tiktok", "youtube", "friend", "search", "other",
  ]);
  const referralSource =
    typeof body.referral_source === "string" && ALLOWED_REFERRAL_SOURCES.has(body.referral_source.toLowerCase())
      ? body.referral_source.toLowerCase()
      : null;

  let leadId: string;
  if (existing) {
    leadId = existing.id;
    // Refresh source / interest / coach pref without downgrading status
    await supabase
      .from("leads")
      .update({
        name: body.name ?? undefined,
        source: body.source ?? undefined,
        source_url: body.source_url ?? undefined,
        utm: body.utm ?? undefined,
        tier_interest: body.tier_interest ?? undefined,
        coach_preference: coachPreferenceId ?? undefined,
        instagram_handle: finalIg ?? undefined,
        tiktok_handle: tikHandle ?? undefined,
        referral_source: referralSource ?? undefined,
      })
      .eq("id", leadId);
  } else {
    // SMS opt-in is implicit if they provided phone with the disclosure shown.
    // We version the disclosure so the audit trail records *which* language
    // they consented to. Update SMS_COMPLIANCE.md whenever you change the
    // disclosure text and bump this version string.
    const smsOptInAt = body.phone ? new Date().toISOString() : null;
    const smsDisclosureVersion = body.phone ? "v1_2026_05" : null;

    const { data, error } = await supabase
      .from("leads")
      .insert({
        email: body.email ?? null,
        phone: body.phone ?? null,
        name: body.name.trim(),
        source: body.source ?? null,
        source_url: body.source_url ?? null,
        utm: body.utm ?? {},
        tier_interest: body.tier_interest ?? null,
        coach_preference: coachPreferenceId,
        opt_in_sms_at: smsOptInAt,
        sms_disclosure_version: smsDisclosureVersion,
        instagram_handle: finalIg,
        tiktok_handle: tikHandle,
        referral_source: referralSource,
      })
      .select("id")
      .single();
    if (error) return json({ error: error.message }, 500);
    leadId = data.id;
  }

  // Log event (legacy per-lead stream)
  await supabase.from("lead_events").insert({
    lead_id: leadId,
    kind: "created",
    meta: { ip, source: body.source ?? null, tier_interest: body.tier_interest ?? null },
  });

  // Log to unified events stream, only on first creation, not on re-capture.
  if (!existing) {
    await logEvent(supabase, "lead.created", {
      lead_id: leadId,
      coach_id: coachPreferenceId,
      props: {
        source: body.source ?? null,
        source_url: body.source_url ?? null,
        tier_interest: body.tier_interest ?? null,
        referral_source: referralSource,
        has_email: !!body.email,
        has_phone: !!body.phone,
        has_instagram: !!finalIg,
        utm: body.utm ?? {},
      },
    });
  }

  // Schedule new-lead-nurture or lead-magnet-followup based on source.
  // Lead-magnet opt-ins explicitly skip new-lead-nurture so they don't get
  // both sequences. The qualifier-followup hourly job still picks them up
  // for stalled-state nudging if they never get back to us.
  if (body.source === "lead_magnet") {
    await maybeEnqueueAutomation(supabase, "lead-magnet-followup", { lead_id: leadId });
    await logEvent(supabase, "lead.magnet_opt_in", {
      lead_id: leadId,
      coach_id: coachPreferenceId,
      props: { lead_magnet_id: body.lead_magnet_id ?? "start-stop" },
    });
  } else {
    await maybeEnqueueAutomation(supabase, "new-lead-nurture", { lead_id: leadId });
  }

  // Suggest next step based on intent
  let next_step = "thanks";
  if (body.source === "lead_magnet") next_step = "guide";
  else if (body.tier_interest === "group")  next_step = "qualifier";

  return json({ lead_id: leadId, next_step }, 200);
});

async function maybeEnqueueAutomation(supabase: any, slug: string, ctx: { lead_id?: string; client_id?: string }) {
  const { data: automation } = await supabase
    .from("automations")
    .select("id, steps, is_active")
    .eq("slug", slug)
    .maybeSingle();
  if (!automation || !automation.is_active) return;

  // Steps can carry inline `body` + `subject` (lead-magnet style) OR a
  // template_slug that maps to the TEMPLATES table inside automation-runner.
  // We forward both shapes to meta so automation-runner picks whichever it
  // finds.
  const steps = automation.steps as Array<{ delay_h: number; channel: string; template_slug?: string; body?: string; subject?: string }>;
  const now = Date.now();
  const rows = steps.map((s, i) => ({
    automation_id: automation.id,
    lead_id: ctx.lead_id ?? null,
    client_id: ctx.client_id ?? null,
    step_index: i,
    scheduled_for: new Date(now + (s.delay_h ?? 0) * 3600_000).toISOString(),
    channel: s.channel,
    status: "pending" as const,
    meta: {
      template_slug: s.template_slug,
      ...(s.body    ? { template_body:    s.body }    : {}),
      ...(s.subject ? { template_subject: s.subject } : {}),
    },
  }));
  if (rows.length > 0) await supabase.from("automation_runs").insert(rows);
}
