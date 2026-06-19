// Edge function: fake-checkout
//
// Creates a real client account at a chosen tier WITHOUT calling Stripe. Used
// for demo + QA so Jacob and Nuno can drive every tier through the actual
// app without spending money or setting up real Stripe Payment Links yet.
//
// Accounts created here are flagged `is_test = true` so they can be bulk-deleted.
// Tier grant expires after FAKE_CHECKOUT_GRANT_DAYS (default 90) so test
// accounts auto-expire and don't litter production.
//
// SECURITY:
// - Gated behind FAKE_CHECKOUT_ENABLED env var. If env var is missing or 'false',
//   the endpoint returns 503 immediately. This prevents accidental enablement
//   in production once real Stripe goes live.
// - Rate limited per IP: 10 requests / hour.
// - Email rate limited: 5 per minute.
// - Honors paid_intent / intended_tier from the request body but VALIDATES
//   tier against TIER_SLUGS allowlist.
//
// Body: { email, first_name, ig_handle?, intended_tier, billing_cycle? }
// Returns: { token, client_id, tier, redirect_url }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, clientIp, rateLimit } from "../_shared/security.js";
import { mintClientToken, verifyClientToken } from "../_shared/auth.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";
import { sendCoachEmail } from "../_shared/coach_email.js";

// fake-checkout stands up paid-tier accounts. Free has its own flow at
// free-signup. All 5 paid tier slugs are valid here so the smart-pricing
// step-down (Solo / App / Group / etc) can route through this function.
const VALID_TIER_SLUGS = ["app", "app_calls", "solo", "solo_calls", "group"] as const;

const FAKE_CHECKOUT_GRANT_DAYS = 90;

// R2 P0 fix (Mira/security): Origin allowlist so fake-checkout can't be
// called from arbitrary attacker-controlled origins. Browser requests carry
// Origin; missing Origin (curl, scripts) is rejected unless the caller has
// the service-role bearer (internal edge-function fan-outs).
const ALLOWED_ORIGINS = new Set([
  "https://dist-phi-two-24.vercel.app",
  "https://multi-tier-demo.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8080",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Hard gate: must be both feature flag on AND fake-checkout env explicitly enabled.
  const fakeEnabled = Deno.env.get("FAKE_CHECKOUT_ENABLED") === "true";
  if (!MULTI_TIER_ENABLED || !fakeEnabled) {
    return json({ error: "fake_checkout_disabled" }, 503);
  }

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = req.headers.get("authorization") === `Bearer ${serviceRoleKey}`;

  // Origin allowlist (skip for internal service-role calls)
  if (!isService) {
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "origin_not_allowed" }, 403);
    }
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  // Rate limit
  const ip = clientIp(req);
  let body: any = {};
  try { body = await req.json(); } catch {}
  const email = (body.email || "").toLowerCase().trim();
  if (!email || !email.includes("@")) return json({ error: "invalid_email" }, 400);

  const rl = await rateLimit(supabase, [
    { key: `fake-checkout:ip:${ip}`, max: 10, windowSec: 3600 },
    { key: `fake-checkout:email:${email}`, max: 5, windowSec: 60 },
  ]);
  if (!rl.allowed) return json({ error: "rate_limited" }, 429);

  const tier = body.intended_tier;
  if (!VALID_TIER_SLUGS.includes(tier)) return json({ error: "invalid_tier" }, 400);

  const firstName = (body.first_name || "").trim().slice(0, 60) || "test";
  const igHandle = body.ig_handle ? String(body.ig_handle).trim().slice(0, 60) : null;
  const billingCycle = body.billing_cycle === "annual" ? "annual" : "monthly";

  // Resolve coach. For now, pick the first active coach (single coach pair model).
  const { data: coach } = await supabase
    .from("coaches")
    .select("id, handle")
    .eq("active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!coach) return json({ error: "no_active_coach" }, 500);

  const grantExpiresAt = new Date();
  grantExpiresAt.setDate(grantExpiresAt.getDate() + FAKE_CHECKOUT_GRANT_DAYS);

  // Insert client (or update existing with this email to upgrade tier)
  const { data: existing } = await supabase
    .from("clients")
    .select("id, tier")
    .eq("email", email)
    .maybeSingle();

  let clientId: string;
  if (existing) {
    // R2 P0 fix (Mira/security): existing-client upserts could be used to take
    // over any account whose email is guessable. The caller MUST prove
    // ownership of the existing row by passing a valid client_token (from
    // body.client_token or x-client-token header) that resolves to the same
    // client_id. Internal service-role calls also pass.
    if (!isService) {
      const callerToken =
        (typeof body.client_token === "string" ? body.client_token : null) ??
        req.headers.get("x-client-token");
      const callerClientId = await verifyClientToken(callerToken);
      if (!callerClientId || callerClientId !== existing.id) {
        return json({ error: "email_already_registered" }, 403);
      }
    }
    // Upgrade existing test/free account. Intake-requiring tiers (solo,
    // solo_calls, group) get intake_completed_at cleared so the IntakeGate
    // fires on next sign-in: the row may carry a stamp from an old free
    // signup, and the coaches need real intake data to build the program.
    const INTAKE_TIERS = new Set(["solo", "solo_calls", "group"]);
    const upgradePatch: Record<string, unknown> = {
      tier,
      billing_cycle: billingCycle,
      is_test: true,
      tier_granted_via: "fake_checkout",
      tier_grant_expires_at: grantExpiresAt.toISOString(),
      tier_changed_at: new Date().toISOString(),
    };
    if (INTAKE_TIERS.has(tier)) upgradePatch.intake_completed_at = null;
    const { error: upErr } = await supabase
      .from("clients")
      .update(upgradePatch)
      .eq("id", existing.id);
    if (upErr) { console.warn("fake-checkout.client_update_failed", upErr.message); return json({ error: "client_update_failed" }, 500); }
    clientId = existing.id;
  } else {
    const { data: created, error: insErr } = await supabase
      .from("clients")
      .insert({
        coach_id: coach.id,
        email,
        name: firstName,
        instagram_handle: igHandle,
        tier,
        billing_cycle: billingCycle,
        is_test: true,
        tier_granted_via: "fake_checkout",
        tier_grant_expires_at: grantExpiresAt.toISOString(),
        tier_changed_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (insErr) { console.warn("fake-checkout.client_insert_failed", insErr.message); return json({ error: "client_insert_failed" }, 500); }
    clientId = created.id;
  }

  // Mint client token
  const token = await mintClientToken(clientId);

  // Archetype router runs in the BACKGROUND so the checkout response is
  // fast (it used to be awaited, adding seconds to the user-facing demo
  // payment). Failure logging is preserved: any error path still inserts a
  // client_events row of kind 'archetype_router_failed' for the coach Today
  // surface. EdgeRuntime.waitUntil keeps the work alive after the response.
  if (tier === "group") {
    const routerWork = (async () => {
      try {
        const r = await fetch(
          `${Deno.env.get("SUPABASE_URL")!}/functions/v1/archetype-router`,
          {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${serviceRoleKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ client_id: clientId, source: "fake_checkout" }),
          },
        );
        const routerResp = await r.json().catch(() => ({}));
        if (!r.ok || routerResp.error) {
          await supabase.from("client_events").insert({
            client_id: clientId,
            kind: "archetype_router_failed",
            payload: {
              source: "fake_checkout",
              status: r.status,
              error: routerResp.error || "unknown",
              detail: routerResp.detail || null,
            },
          }).then(() => {}, () => {});
        }
      } catch (e) {
        console.warn("fake-checkout.archetype_router_error", String(e));
        await supabase.from("client_events").insert({
          client_id: clientId,
          kind: "archetype_router_failed",
          payload: { source: "fake_checkout", error: "exception", detail: String(e).slice(0, 200) },
        }).then(() => {}, () => {});
      }
    })();
    try {
      // deno-lint-ignore no-explicit-any
      (globalThis as any).EdgeRuntime?.waitUntil?.(routerWork);
    } catch { /* best effort */ }
  }

  // Push email to the coach: a new paying client just landed
  // (logged-only until RESEND_API_KEY is configured).
  sendCoachEmail(
    supabase,
    coach.id,
    `New client: ${firstName} (${tier})`,
    `${firstName} (${email}) just joined on the ${tier} tier. Their intake ${["solo","solo_calls","group"].includes(tier) ? "fires on first sign-in; the program follows" : "is not required on this tier"}.`,
    "new_members",
  ).catch(() => {});

  // Audit (fire-and-forget, no await needed before responding)
  supabase.from("client_events").insert({
    client_id: clientId,
    kind: "fake_checkout_completed",
    payload: { tier, billing_cycle: billingCycle, expires_at: grantExpiresAt.toISOString() },
  }).then(() => {}, () => {});

  // Fire welcome email (logged-only when RESEND missing). Fire-and-forget.
  fetch(
    `${Deno.env.get("SUPABASE_URL")!}/functions/v1/welcome-email`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ client_id: clientId }),
    },
  ).catch((e) => { console.warn("fake-checkout.welcome_email_fire_failed", String(e)); });

  return json({
    token,
    client_id: clientId,
    tier,
    is_test: true,
    expires_at: grantExpiresAt.toISOString(),
    redirect_url: "/?fake_checkout=1&signed_in=1",
  });
});
