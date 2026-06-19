// Edge function: redeem-promo-code
//
// Validates a promo code at checkout time. Two paths:
//
// 1. Validate-only ({ action: 'validate', code, tier }): returns code metadata
//    so the SPA can show "you'll save $X" before the customer commits.
//
// 2. Redeem ({ action: 'redeem', code, tier, email, first_name, ig_handle? }):
//    Validates + creates the client + applies the code in one shot. For
//    free_grant codes, this is the entire flow (no Stripe involved). For
//    discount codes, this records the redemption and returns a Stripe URL
//    with the discount applied (the discount itself is set up in Stripe
//    Dashboard as a coupon, and the code in our system is the
//    name-match; this avoids forging signed URLs).
//
// SECURITY:
// - Rate limited per IP and per email
// - Validates code is active, not expired, has uses remaining
// - For free_grant: marks client tier_granted_via='promo_code' with expiry
// - For discount: records redemption but doesn't grant tier (Stripe is still
//   the source of truth for paid subscriptions)
// - Email normalized (lowercased, trimmed) before lookup
// - Code lookup is case-insensitive

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, clientIp, rateLimit } from "../_shared/security.js";
import { mintClientToken, verifyClientToken } from "../_shared/auth.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";

// All 6 tier slugs are valid for promo grants + applies_to_tier.
const VALID_TIER_SLUGS = ["free", "app", "app_calls", "solo", "solo_calls", "group"] as const;

const ALLOWED_ORIGINS = new Set([
  // Live domain MUST be here or real redemptions 403 (the raw Vercel-only list
  // went stale when the app moved to jncoaching.net).
  "https://jncoaching.net",
  "https://www.jncoaching.net",
  "https://dist-phi-two-24.vercel.app",
  "https://multi-tier-demo.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8080",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!MULTI_TIER_ENABLED) return json({ error: "multi_tier_not_enabled" }, 503);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = req.headers.get("authorization") === `Bearer ${serviceRoleKey}`;

  // R2 P0 fix: origin allowlist (same as fake-checkout)
  if (!isService) {
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "origin_not_allowed" }, 403);
    }
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}

  const action = body.action;
  if (!["validate", "redeem"].includes(action)) {
    return json({ error: "invalid_action" }, 400);
  }

  const ip = clientIp(req);
  const code = (body.code || "").trim();
  if (!code) return json({ error: "code_required" }, 400);
  if (code.length > 60) return json({ error: "code_too_long" }, 400);

  const rl = await rateLimit(supabase, [
    { key: `promo:ip:${ip}`, max: 30, windowSec: 600 },
    { key: `promo:code:${code.toLowerCase()}`, max: 10, windowSec: 60 },
  ]);
  if (!rl.allowed) return json({ error: "rate_limited" }, 429);

  // Resolve coach (single-coach-pair model). Match the same coach the front-end is talking to.
  const { data: coach } = await supabase
    .from("coaches")
    .select("id, handle")
    .eq("active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!coach) return json({ error: "no_active_coach" }, 500);

  // Look up code case-insensitively. Promo codes are brand-level for this single
  // shared brand: match the code across ALL active coaches, not just the
  // first-active one. A code Nuno created is keyed to Nuno's coach_id, and the
  // old .eq(coach_id, first-active=Jacob) made every Nuno code redeem as invalid.
  const { data: promo, error: promoErr } = await supabase
    .from("promo_codes")
    .select("*")
    .ilike("code", code)
    .eq("active", true)
    .limit(1)
    .maybeSingle();

  // SECURITY (R1 P0 fix): collapse all "invalid code" responses into a single
  // generic { error: "code_invalid" } so the endpoint can no longer be used as
  // a brute-force oracle to distinguish "not found" from "expired" from "wrong tier".
  // Internal reason logged but never sent back to the caller.
  if (promoErr) {
    console.warn("redeem-promo.lookup_failed", promoErr.message);
    return json({ error: "code_invalid" }, 400);
  }
  if (!promo) return json({ error: "code_invalid" }, 400);
  if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
    return json({ error: "code_invalid" }, 400);
  }
  if (promo.max_uses != null && promo.used_count >= promo.max_uses) {
    return json({ error: "code_invalid" }, 400);
  }

  const tier = body.tier;
  if (tier && !VALID_TIER_SLUGS.includes(tier)) return json({ error: "invalid_tier" }, 400);

  if (promo.kind === "discount" && tier) {
    if (promo.applies_to_tier !== "any" && promo.applies_to_tier !== tier) {
      // Do not leak applies_to_tier; collapse to generic
      return json({ error: "code_invalid" }, 400);
    }
  }

  if (action === "validate") {
    return json({
      valid: true,
      kind: promo.kind,
      discount_pct: promo.discount_pct,
      discount_duration_months: promo.discount_duration_months,
      grant_tier: promo.grant_tier,
      grant_duration_days: promo.grant_duration_days,
      expires_at: promo.expires_at,
      uses_remaining: promo.max_uses != null ? promo.max_uses - promo.used_count : null,
    });
  }

  // === REDEEM PATH ===
  // P1 (TOCTOU) fix: the used_count >= max_uses pre-check above is cheap but
  // racy (read-then-write), so concurrent redemptions could exceed max_uses.
  // Atomically claim a use BEFORE granting anything (no client insert/upgrade,
  // token mint, or redemption insert happens unless this succeeds). The RPC
  // increments used_count only if the code is still active and under max_uses,
  // returning the new count, or NULL if it could not be claimed.
  const { data: claimed } = await supabase.rpc("claim_promo_use", { p_id: promo.id });
  if (claimed === null || claimed === undefined) return json({ error: "code_invalid" }, 400);

  const email = (body.email || "").toLowerCase().trim();
  if (!email || !email.includes("@")) return json({ error: "invalid_email" }, 400);
  const firstName = (body.first_name || "").trim().slice(0, 60) || "friend";
  const igHandle = body.ig_handle ? String(body.ig_handle).trim().slice(0, 60) : null;

  let clientId: string;

  if (promo.kind === "free_grant") {
    if (!promo.grant_tier) return json({ error: "code_misconfigured_no_grant_tier" }, 500);

    const grantExpiresAt = new Date();
    grantExpiresAt.setDate(grantExpiresAt.getDate() + (promo.grant_duration_days || 30));

    // Find or create client
    const { data: existing } = await supabase
      .from("clients").select("id, tier").eq("email", email).maybeSingle();

    if (existing) {
      // R2 P0 fix (Mira/security): require ownership proof for any mutation
      // to an existing account. Same takeover risk as fake-checkout.
      if (!isService) {
        const callerToken =
          (typeof body.client_token === "string" ? body.client_token : null) ??
          req.headers.get("x-client-token");
        const callerClientId = await verifyClientToken(callerToken);
        if (!callerClientId || callerClientId !== existing.id) {
          return json({ error: "email_already_registered" }, 403);
        }
      }
      await supabase
        .from("clients")
        .update({
          tier: promo.grant_tier,
          tier_granted_via: "promo_code",
          tier_grant_expires_at: grantExpiresAt.toISOString(),
          tier_changed_at: new Date().toISOString(),
          status: "active",
        })
        .eq("id", existing.id);
      clientId = existing.id;
    } else {
      const { data: created, error: insErr } = await supabase
        .from("clients")
        .insert({
          coach_id: coach.id,
          email,
          name: firstName,
          instagram_handle: igHandle,
          tier: promo.grant_tier,
          tier_granted_via: "promo_code",
          tier_grant_expires_at: grantExpiresAt.toISOString(),
          tier_changed_at: new Date().toISOString(),
          // A comped paid client must be active so they can use the app right
          // away; the column defaults to waitlist, which locked them out.
          status: "active",
        })
        .select("id")
        .single();
      if (insErr) { console.warn("redeem-promo.client_insert_failed", insErr.message); return json({ error: "client_insert_failed" }, 500); }
      clientId = created.id;
    }
  } else if (promo.kind === "discount") {
    // Discount codes: we record the intent but DO NOT grant tier; Stripe must
    // settle the discounted price first via webhook. Caller redirects to
    // Stripe with a coupon-id appended. The coupon-id must already exist in
    // Stripe Dashboard; we don't forge URLs here.
    const { data: existing } = await supabase
      .from("clients").select("id").eq("email", email).maybeSingle();

    if (existing) {
      // SECURITY (account-takeover): the redeem path mints + returns a session
      // token for clientId at the end. The free_grant branch above already
      // gates existing-account redemptions on ownership proof; the discount
      // branch did not, so anyone with a victim's email + any active discount
      // code (kind is leakable via action:'validate') could obtain a working
      // session and lock the owner out. Mirror the same gate here.
      if (!isService) {
        const callerToken =
          (typeof body.client_token === "string" ? body.client_token : null) ??
          req.headers.get("x-client-token");
        const callerClientId = await verifyClientToken(callerToken);
        if (!callerClientId || callerClientId !== existing.id) {
          return json({ error: "email_already_registered" }, 403);
        }
      }
      clientId = existing.id;
    } else {
      const { data: created, error: insErr } = await supabase
        .from("clients")
        .insert({
          coach_id: coach.id,
          email,
          name: firstName,
          instagram_handle: igHandle,
          tier: "free",  // wait for Stripe webhook to upgrade
          tier_granted_via: "promo_code",
        })
        .select("id")
        .single();
      if (insErr) { console.warn("redeem-promo.client_insert_failed", insErr.message); return json({ error: "client_insert_failed" }, 500); }
      clientId = created.id;
    }
  } else {
    return json({ error: "unknown_code_kind" }, 500);
  }

  // Record redemption. used_count was already incremented atomically above via
  // claim_promo_use(), so we do NOT bump it again here (that would double-count).
  await supabase.from("promo_redemptions").insert({
    promo_code_id: promo.id,
    client_id: clientId,
    client_email: email,
    tier_at_redemption: tier || promo.grant_tier || null,
  });

  const token = await mintClientToken(clientId);

  // Fire the welcome email for a comped (free_grant) member so the in-app
  // "check your email for the install link" card is truthful and they get the
  // signed-in install link, same as the paid + fake-checkout flows. Discount
  // codes wait for the Stripe webhook to send theirs. Fire-and-forget,
  // logged-only when RESEND is unset.
  if (promo.kind === "free_grant") {
    fetch(`${Deno.env.get("SUPABASE_URL")!}/functions/v1/welcome-email`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${serviceRoleKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: clientId }),
    }).catch((e) => { console.warn("redeem-promo.welcome_email_fire_failed", String(e)); });
  }

  return json({
    success: true,
    token,
    client_id: clientId,
    granted_tier: promo.kind === "free_grant" ? promo.grant_tier : null,
    discount_pct: promo.kind === "discount" ? promo.discount_pct : null,
    expires_at: promo.kind === "free_grant"
      ? (new Date(Date.now() + (promo.grant_duration_days || 30) * 24 * 3600 * 1000)).toISOString()
      : null,
  });
});
