// Edge function: apply-credit
//
// Bridges the use-it-get-it-free credit system to Stripe (or any other billing
// layer). Called either:
//   1. After adherence-eval issues a credit (chained call), OR
//   2. On a pre-renewal schedule (~24h before each cycle's invoice date)
//
// For each unapplied `free_month` credit:
//   1. Look up the client's Stripe customer + active subscription
//   2. Create a one-time 100%-off coupon scoped to next invoice
//   3. Attach it to the subscription
//   4. Mark credits.applied_at = now()
//
// Idempotent: re-running on already-applied credits is a no-op (the `applied_at`
// check + the unique constraint on (cycle_id, credit_type) protect from double-apply.
//
// SECRETS REQUIRED:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   STRIPE_SECRET_KEY   , your Stripe live or test mode key
//
// CLIENT METADATA EXPECTED:
//   clients.stripe_customer_id (text)   , add via a migration if not present
//   clients.stripe_subscription_id (text), same
//
// Stripe wiring is intentionally a template, swap for Paddle/Lemon Squeezy
// by replacing the `applyToBilling` function. The credit shape from
// adherence-eval is portable.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCronAuth } from "../_shared/security.js";

const STRIPE_API = "https://api.stripe.com/v1";

interface Credit {
  id: string;
  client_id: string;
  cycle_id: string;
  amount_cents: number;
  currency: string;
  valid_for_cycle_starting: string;
  issued_reason: string;
}

interface Client {
  id: string;
  email: string;
  stripe_customer_id?: string;
  stripe_subscription_id?: string;
}

Deno.serve(async (req) => {
  const authError = requireCronAuth(req);
  if (authError) return authError;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (!stripeKey) {
    return json({ error: "missing_stripe_secret" }, 500);
  }

  // Pull every unapplied credit.
  const { data: credits, error } = await supabase
    .from("credits")
    .select("id, client_id, cycle_id, amount_cents, currency, valid_for_cycle_starting, issued_reason")
    .is("applied_at", null);

  if (error) return json({ error: error.message }, 500);
  if (!credits || credits.length === 0) {
    return json({ applied: 0, results: [] }, 200);
  }

  const results: any[] = [];

  for (const credit of credits as Credit[]) {
    try {
      // Pull client billing info.
      const { data: client } = await supabase
        .from("clients")
        .select("id, email, stripe_customer_id, stripe_subscription_id")
        .eq("id", credit.client_id)
        .single();

      if (!client?.stripe_customer_id || !client?.stripe_subscription_id) {
        results.push({
          credit_id: credit.id,
          status: "skipped",
          reason: "client missing stripe_customer_id or stripe_subscription_id",
        });
        continue;
      }

      const couponRes = await applyToBilling(stripeKey, credit, client as Client);

      // Mark applied
      await supabase
        .from("credits")
        .update({ applied_at: new Date().toISOString() })
        .eq("id", credit.id);

      results.push({
        credit_id: credit.id,
        status: "applied",
        coupon_id: couponRes.coupon_id,
      });
    } catch (err: any) {
      results.push({
        credit_id: credit.id,
        status: "error",
        error: err.message ?? String(err),
      });
    }
  }

  return json({ applied: results.filter((r) => r.status === "applied").length, results }, 200);
});

/**
 * Create a one-time 100%-off coupon and attach it to the client's
 * subscription so the next invoice is zeroed. Replace this function to
 * swap billing providers.
 */
async function applyToBilling(
  stripeKey: string,
  credit: Credit,
  client: Client,
): Promise<{ coupon_id: string }> {
  // 1. Create the coupon
  const couponBody = new URLSearchParams({
    duration: "once",
    percent_off: "100",
    name: `free-month-${credit.cycle_id.slice(0, 8)}`,
    "metadata[credit_id]": credit.id,
    "metadata[client_id]": client.id,
    "metadata[issued_reason]": credit.issued_reason,
  });

  const couponRes = await stripe(stripeKey, "POST", "/coupons", couponBody);

  // 2. Attach to subscription via the `discount` field
  const subBody = new URLSearchParams({
    "discounts[0][coupon]": couponRes.id,
  });
  await stripe(stripeKey, "POST", `/subscriptions/${client.stripe_subscription_id}`, subBody);

  return { coupon_id: couponRes.id };
}

async function stripe(
  key: string,
  method: "GET" | "POST",
  path: string,
  body?: URLSearchParams,
): Promise<any> {
  const res = await fetch(STRIPE_API + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body?.toString(),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Stripe ${path} failed: ${json.error?.message ?? res.statusText}`);
  }
  return json;
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
