// Edge function: tier-upgrade
//
// Post-pivot: single paid tier (Group Training). The only upgrade is
// free -> group. Returns a Stripe Checkout URL prefilled with the client's
// id + email so the webhook can attribute the upgrade.
//
// SECURITY: client-callable reconciliation path REMOVED. Stripe webhook
// (signature-verified) is the only source of truth for paid tier changes.
//
// Auth: client token (the customer initiates the upgrade).
//
// Body: { to_tier: 'group', billing_cycle?: 'monthly'|'annual' }
//
// Returns: { success: bool, stripe_url: string, new_tier_pending: 'group' }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}

  const VALID_PAID_TIERS = new Set(["app", "app_calls", "solo", "solo_calls", "group"]);
  const toTier = body.to_tier;
  if (!VALID_PAID_TIERS.has(toTier)) {
    return json({ error: "invalid_target_tier" }, 400);
  }

  // Resolve calling client via token
  const token = req.headers.get("x-client-token") || body.client_token;
  if (!token) return json({ error: "client_token_required" }, 401);
  // verifyClientToken (HMAC) is the real auth. There is NO client_tokens table,
  // so the old table lookup always 401'd and this whole upgrade path was dead.
  const verifiedClientId = await verifyClientToken(token);
  if (!verifiedClientId) return json({ error: "invalid_client_token" }, 401);

  const { data: client } = await supabase
    .from("clients")
    .select("*, coaches(*)")
    .eq("id", verifiedClientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  const fromTier = client.tier;
  if (fromTier === "group") {
    return json({ error: "already_on_group" }, 400);
  }

  const billingCycle = body.billing_cycle === "annual" ? "annual" : "monthly";

  // Reconciliation path closed; webhook is source of truth.
  if (body.stripe_session_id) {
    return json({ error: "reconciliation_handled_by_webhook" }, 410);
  }

  // Outbound path: return a Stripe Checkout URL the customer hits.
  const coach = (client.coaches ?? {}) as any;
  const stripeUrl: string | null =
    coach.stripe_group_checkout_url || coach.stripe_group_url || null;
  if (!stripeUrl) {
    return json({
      error: "stripe_url_not_configured",
      detail: "Jacob has not set the Group Training Stripe URL in Settings.",
    }, 422);
  }

  // Append reference + email so Stripe webhook can attribute the upgrade.
  const url = new URL(stripeUrl);
  url.searchParams.set("client_reference_id", client.id);
  if (client.email) url.searchParams.set("prefilled_email", client.email);
  url.searchParams.set("from_tier", fromTier);
  url.searchParams.set("to_tier", "group");
  url.searchParams.set("billing_cycle", billingCycle);

  return json({
    success: true,
    stripe_url: url.toString(),
    new_tier_pending: "group",
  });
});
