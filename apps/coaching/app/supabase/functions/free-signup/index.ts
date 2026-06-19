// Edge function: free-signup
//
// Public endpoint. Direct path from IG follow / ManyChat invite / free CTA
// to a free-tier client account. This is NOT a lead, leads get qualified.
// A free signup is "I want to be in the community and use the tracker, I'm
// not paying yet."
//
// Body: { email, name, instagram_handle, ig_source_handle?, coach_handle?, source? }
// Returns: { client_id, token, channel_slug: "free-lobby" }
//
// The token is the same client-token shape used by paid clients (HMAC over
// client_id) so the SPA can sign in immediately after signup.
//
// Auth: public, rate-limited per IP + per-email.
//
// Why a separate function from lead-capture:
//  - lead-capture creates a LEAD row that goes through the qualifier
//  - free-signup creates a CLIENT row at tier='free' directly
//  - free clients don't have an open lead, they're a soft "self-served"
//    relationship the coach can later invite to a discovery call
//
// Tranche B (R30 series): free tier resurrection per user's product
// direction. The funnel is: IG follow → ManyChat DM → invite to free →
// signup here → free-lobby community → coach pulls them to discovery.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { mintClientToken, verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = req.headers.get("authorization") === `Bearer ${serviceRoleKey}`;

  // SECURITY (panel P0): Origin allowlist, same gate fake-checkout and
  // redeem-promo-code use, so this account endpoint can't be driven from an
  // arbitrary attacker-controlled origin. MUST include the live domain
  // (jncoaching.net) or the real funnel 403s. Internal service-role fan-outs
  // (welcome-email, etc.) skip the check.
  const ALLOWED_ORIGINS = new Set([
    "https://jncoaching.net",
    "https://www.jncoaching.net",
    "https://dist-phi-two-24.vercel.app",
    "https://multi-tier-demo.vercel.app",
    "http://localhost:5173",
    "http://localhost:3000",
    "http://localhost:8080",
  ]);
  if (!isService) {
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "origin_not_allowed" }, 403);
    }
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    serviceRoleKey,
  );

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // Validate inputs
  if (!body.email || typeof body.email !== "string") return json({ error: "email_required" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return json({ error: "invalid_email" }, 400);
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) return json({ error: "name_required" }, 400);

  // IG handle is optional. If provided, normalize + validate format. If blank, store null.
  const rawIg = String(body.instagram_handle ?? body.instagram ?? body.ig_handle ?? "").trim();
  let igHandle: string | null = null;
  if (rawIg) {
    let h = rawIg;
    if (h.startsWith("@")) h = h.slice(1);
    const urlM = h.match(/instagram\.com\/([^/?#]+)/i);
    if (urlM) h = urlM[1];
    h = h.toLowerCase().replace(/\s+/g, "");
    if (!/^[a-z0-9._]{1,30}$/.test(h)) return json({ error: "invalid_instagram" }, 400);
    igHandle = h;
  }

  // Rate limit. Was calling rateLimit with the legacy (key, max, windowSec)
  // shape against the new (buckets[]) signature so rl.ok was always undefined
  // → !rl.ok → ALWAYS returned 429 regardless of actual usage. Migrated to
  // the new buckets[] API matching every other public endpoint
  // (signup, lead-capture, intake, etc).
  //
  // 20/hour per IP is the sane ceiling: real users retry on typos and
  // abandoned-cart re-attempts, drive-by spammers burn it in seconds. The
  // email cap (1/minute) is a second wall so a single address can't be
  // hammered even from different IPs.
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `free-signup:ip:${ip}`, max: 20, windowSec: 3600 },
    { key: `free-signup:email:${String(body.email).trim().toLowerCase()}`, max: 5, windowSec: 60 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Idempotency: if this email already has a client, return the existing one
  const email = String(body.email).trim().toLowerCase();
  const { data: existing } = await supabase
    .from("clients")
    .select("id, tier")
    .eq("email", email)
    .maybeSingle();

  let clientId: string;
  let upgraded = false;
  // SECURITY (panel P0): a session token is only minted for an account that
  // ALREADY EXISTS when the caller proves ownership. Matching by email alone
  // must never hand back a token, or this endpoint becomes an account-takeover
  // oracle (read PII + PAR-Q health + DMs, then seize via client-set-password).
  // New accounts created below are safe to tokenize (the caller just made them).
  let canMintToken = true;

  if (existing) {
    clientId = existing.id;
    // Prove ownership: a valid client token (header or body) resolving to THIS
    // account, or an internal service-role call. Anything else is treated as an
    // unauthenticated re-signup attempt.
    const callerToken =
      (typeof body.client_token === "string" ? body.client_token : null) ??
      req.headers.get("x-client-token");
    const callerClientId = callerToken ? await verifyClientToken(callerToken) : null;
    const provesOwnership = isService || (callerClientId != null && callerClientId === existing.id);

    if (provesOwnership) {
      // Proven owner: safe to return a session.
      if (existing.tier !== "free") {
        const token = await mintClientToken(clientId);
        return json({ client_id: clientId, token, channel_slug: "free-lobby", already_paid: true }, 200);
      }
      upgraded = true;  // proven free owner, refresh attribution, token minted at end
    } else if (body.paid_intent === true) {
      // Checkout path for a returning user we can't authenticate inline. We
      // still record hot intent (below) and return client_id so the SPA can set
      // client_reference_id on the Stripe link. client_id is NOT a credential
      // (the token is), and post-payment sign-in happens via the emailed magic
      // link, so withholding the token here is safe. Do NOT mint a token.
      upgraded = true;
      canMintToken = false;
    } else {
      // Free community re-signup, unauthenticated: never auto-login an
      // email-only match. Email a secure sign-in link instead and return a
      // benign result with NO token and NO client_id.
      fetch(`${Deno.env.get("SUPABASE_URL")!}/functions/v1/client-request-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({ email }),
      }).catch(() => {});
      return json({ ok: true, existing_account: true, channel_slug: "free-lobby" }, 200);
    }
  } else {
    // Resolve source coach (the IG account that brought them in)
    let sourceCoachId: string | null = null;
    const sourceHandle = String(body.ig_source_handle ?? body.coach_handle ?? "").trim().toLowerCase();
    if (sourceHandle && (sourceHandle === "jacob" || sourceHandle === "nuno")) {
      const { data: c } = await supabase
        .from("coaches")
        .select("id")
        .eq("handle", sourceHandle)
        .eq("active", true)
        .maybeSingle();
      if (c) sourceCoachId = c.id;
    }
    // Fall back: pick the coach with more capacity (so free members get spread)
    if (!sourceCoachId) {
      const { data: anyCoach } = await supabase
        .from("coaches")
        .select("id")
        .eq("active", true)
        .order("created_at")
        .limit(1)
        .maybeSingle();
      sourceCoachId = anyCoach?.id ?? null;
    }

    const { data: newClient, error: createErr } = await supabase
      .from("clients")
      .insert({
        email,
        name: String(body.name).trim(),
        preferred_name: String(body.name).trim().split(/\s+/)[0],
        tier: "free",
        // The tier the buyer picked at checkout, stored so the Stripe webhook
        // can grant the right tier after payment without per-tier price-id
        // secrets. Group CTA sends "group"; the comparison/checkout modal sends
        // the chosen slug. Only set for paid-intent signups.
        intended_tier: (body.paid_intent === true)
          ? (["app", "app_calls", "solo", "solo_calls", "group"].includes(String(body.intended_tier)) ? String(body.intended_tier) : "group")
          : null,
        status: "active",
        coach_id: sourceCoachId,
        assigned_coach_id: null,            // free members aren't assigned
        instagram_handle: igHandle,
        ig_source_handle: sourceHandle || null,
        became_free_at: new Date().toISOString(),
        // Free community members skip the intake quiz, BUT paid-intent
        // signups (created at checkout step 2, about to be upgraded by
        // fake-checkout / stripe-webhook) must NOT be pre-stamped: the
        // intake gate is how the coaches get the data to build their
        // program. Panel P0: every funnel buyer was silently skipping
        // intake because of this stamp.
        intake_completed_at: body.paid_intent === true ? null : new Date().toISOString(),
        tier_started_at: new Date().toISOString(),
        timezone: body.timezone ?? "America/Los_Angeles",
        baseline: {},
        schedule: {},
      })
      .select("id")
      .single();
    if (createErr || !newClient) {
      console.error("free_signup_create_failed", createErr);
      return json({ error: "create_failed" }, 500);
    }
    clientId = newClient.id;
  }

  await logEvent(supabase, upgraded ? "free_signup.refreshed" : "free_signup.created", {
    client_id: clientId,
    props: {
      source: body.source ?? "web",
      ig_handle: igHandle,
      ig_source: body.ig_source_handle ?? null,
      paid_intent: body.paid_intent === true,
    },
  });

  // R12 design fix: paid_intent=true marks this signup as a hot
  // start-group-training click. In addition to the free client row, write a
  // qualified lead so Jacob and Nuno see them at the top of CoachLeads and
  // can text the live Stripe URL the moment it's ready. Best-effort; never
  // blocks the free-signup return.
  //
  // R13 fix: email-keyed UPSERT semantic so that a qualifier completion
  // (lead row A) followed by a Start Group Training click (lead row B) does
  // NOT create two disconnected rows. We SELECT by lower-cased email first,
  // then either UPDATE (merging hot-intent context onto the existing row,
  // preserving source/notes) or INSERT a fresh row.
  // R20 P0 #4 (Sam): the qualifier chat digest sent from the SPA's
  // StartCheckoutModal. We append it to the lead's notes so the coach
  // opens CoachLeads and immediately sees what the lead said in the
  // qualifier (goal, injuries, deeper why) instead of a blank row.
  // Optional, trimmed, capped at 2000 chars to keep notes readable.
  const rawQualifierSummary = typeof body.qualifier_summary === "string"
    ? body.qualifier_summary.trim().slice(0, 2000)
    : "";
  const qualifierSummaryLine = rawQualifierSummary
    ? `qualifier said: ${rawQualifierSummary}`
    : "";

  let paid_intent_lead_id: string | null = null;
  if (body.paid_intent === true) {
    try {
      const hotIntentLine = "hot intent: clicked Start Group Training before checkout was live. text the live Stripe URL when ready.";
      // R19 P0-3 fix: respect body.source IF it's in the allowlist of
      // pre-Stripe hot-intent surfaces, otherwise fall back to the legacy
      // 'start_group_training_pre_stripe' default. Keeps attribution honest
      // across multiple acquisition surfaces (qualifier, notify-when-live,
      // and the new StartCheckoutModal) while still guaranteeing the row
      // lands on me-cohort's PaidIntentHotCard filter. Must stay in sync
      // with PRE_STRIPE_SOURCES in me-cohort/index.ts.
      const ALLOWED_PAID_INTENT_SOURCES = ["start_group_training_pre_stripe", "notify_when_live", "start_checkout_modal"];
      const requestedSource = typeof body.source === "string" ? body.source : null;
      const resolvedSource = requestedSource && ALLOWED_PAID_INTENT_SOURCES.includes(requestedSource)
        ? requestedSource
        : "start_group_training_pre_stripe";
      const { data: existingLead } = await supabase
        .from("leads")
        .select("id, source, notes, instagram_handle")
        .eq("email", email)
        .maybeSingle();

      if (existingLead) {
        const baseNotes = existingLead.notes && String(existingLead.notes).trim()
          ? `${existingLead.notes}\n\n${hotIntentLine}`
          : hotIntentLine;
        // R20 P0 #4 (Sam): append qualifier digest if present so coach
        // sees what the lead said in chat on the lead row.
        const mergedNotes = qualifierSummaryLine
          ? `${baseNotes}\n\n${qualifierSummaryLine}`
          : baseNotes;
        // R14 fix: always overwrite source on paid_intent so me-cohort's
        // PaidIntentHotCard filter actually surfaces the row. Was preserving
        // the original qualifier source ('landing' / 'web_free_cta') which
        // made qualifier-completed hot leads invisible to the coach's hot-lead
        // surface. Original source is preserved in the merged notes block via
        // the appended hotIntentLine.
        // R19 P0-3: resolvedSource now respects body.source when it's in
        // ALLOWED_PAID_INTENT_SOURCES (above), so the SPA's StartCheckoutModal
        // surface ('start_checkout_modal') isn't silently rewritten away.
        const { data: updatedLead, error: updateErr } = await supabase
          .from("leads")
          .update({
            tier_interest: "group",
            status: "qualified",
            source: resolvedSource,
            notes: mergedNotes,
            instagram_handle: existingLead.instagram_handle ?? igHandle,
          })
          .eq("id", existingLead.id)
          .select("id")
          .single();
        if (updateErr) {
          console.warn("free_signup.paid_intent_lead_update_failed", updateErr.message);
          paid_intent_lead_id = existingLead.id;
        } else {
          paid_intent_lead_id = updatedLead?.id ?? existingLead.id;
        }
      } else {
        // R20 P0 #4 (Sam): include qualifier digest on the fresh lead row
        // so the coach has chat context the moment they open CoachLeads.
        const insertNotes = qualifierSummaryLine
          ? `${hotIntentLine}\n\n${qualifierSummaryLine}`
          : hotIntentLine;
        const { data: leadRow, error: leadErr } = await supabase.from("leads").insert({
          email,
          name: String(body.name).trim(),
          instagram_handle: igHandle,
          tier_interest: "group",
          status: "qualified",
          source: resolvedSource,
          source_url: body.source_url ?? null,
          notes: insertNotes,
        }).select("id").single();
        if (leadErr) {
          console.warn("free_signup.paid_intent_lead_failed", leadErr.message);
        } else {
          paid_intent_lead_id = leadRow?.id ?? null;
        }
      }
    } catch (e) {
      console.warn("free_signup.paid_intent_lead_threw", (e as Error)?.message ?? e);
    }

    // R13 P0-5: auto-trigger coach notification for paid_intent leads.
    // Without this nothing pings the coach when a hot "I want to pay"
    // signal lands, so the lead sits cold until the next time the coach
    // happens to open the leads board.
    //
    // R14 fix: fan out to ALL active non-demo coaches, not just the oldest.
    // Was using ORDER BY created_at LIMIT 1 which meant in the Jacob + Nuno
    // world only Jacob ever got the bell. Now both coaches get notified so
    // whichever one is at their phone first can DM the Stripe link.
    try {
      const { data: coachRows } = await supabase
        .from("coaches")
        .select("id")
        .eq("active", true)
        .neq("handle", "demo");
      const rows = (coachRows ?? []).filter((c: any) => c?.id);
      if (rows.length > 0) {
        const body_text = `${String(body.name).trim()} (${email}${igHandle ? `, @${igHandle}` : ""}) started Group Training checkout — follow up if they don't return.`;
        await supabase.from("notifications").insert(rows.map((c: any) => ({
          client_id: clientId,
          coach_id: c.id,
          kind: "paid_intent_lead",
          title: "Hot intent, awaiting checkout link",
          body: body_text,
          link_path: "/coach/today",
        })));
      }
    } catch (e) {
      console.warn("free_signup.paid_intent_notification_threw", (e as Error)?.message ?? e);
    }
  }

  // Mint client token for immediate sign-in. EXCEPTION: an existing account we
  // could not prove ownership of (canMintToken=false) gets client_id only, no
  // session token. The SPA guards on the presence of token.
  const token = canMintToken ? await mintClientToken(clientId) : null;

  // Fire welcome email (logged-only fallback if RESEND_API_KEY missing).
  // Fire-and-forget so the signup response isn't gated on email delivery.
  fetch(
    `${Deno.env.get("SUPABASE_URL")!}/functions/v1/welcome-email`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ client_id: clientId }),
    },
  ).catch((e) => { console.warn("free-signup.welcome_email_fire_failed", String(e)); });

  return json({
    client_id: clientId,
    token,
    channel_slug: "free-lobby",
    upgraded,
    paid_intent_lead_id,
  }, 200);
});
