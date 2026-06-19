// Edge function: subscription-pause
//
// Customer-initiated 1, 2, or 3 month pause. Inserts row into
// subscription_pauses, sets clients.paused_until + pause_resumes_at, calls
// Stripe to pause the subscription. A daily cron (pause-resume-runner)
// auto-resumes when resumes_at passes.
//
// PARKED: deploy only when MULTI_TIER_ENABLED flips to true per HOW_TO_SHIP.md.
//
// Auth: client token
//
// Body:
//   - To pause:  { action: 'pause', months: 1|2|3, reason?: string }
//   - To resume: { action: 'resume' }
//   - To cancel: { action: 'cancel' }
//
// Returns: { success, paused_until?, resumes_at?, status }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";
import { verifyClientToken } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!MULTI_TIER_ENABLED) {
    return json({ error: "multi_tier_not_enabled" }, 503);
  }

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}

  // Resolve calling client via HMAC-signed token, the real auth used across
  // every me/* and log/* function (see _shared/auth.ts). There is NO
  // client_tokens table, so the old table lookup always 401'd and this whole
  // endpoint was dead. verifyClientToken returns the client_id or null.
  const token = req.headers.get("x-client-token") || body.client_token;
  if (!token) return json({ error: "client_token_required" }, 401);
  const verifiedClientId = await verifyClientToken(token);
  if (!verifiedClientId) return json({ error: "invalid_client_token" }, 401);

  const { data: client } = await supabase
    .from("clients")
    .select("*")
    .eq("id", verifiedClientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  const action = body.action;

  // Fail closed: Stripe pause/resume/cancel not yet wired (pause_collection /
  // subscription cancel API calls are TODO). Failing closed so we never tell a
  // client they are paused while Stripe keeps charging. Re-enable when the
  // Stripe calls below are implemented.
  //
  // The endpoint is parked behind MULTI_TIER_ENABLED and is NOT called by the
  // SPA. Until the Stripe REST calls in each branch below are real, every
  // membership-change action returns 503 and writes NOTHING to the DB, so no
  // code path can leave a client believing they are paused/cancelled while
  // their subscription is untouched in Stripe. The original DB-only stub code
  // is preserved (unreachable) below each branch as a wiring guide.
  if (action === "pause" || action === "resume" || action === "cancel") {
    return json({
      error: "not_available",
      message: "Membership changes are handled by your coach for now. Contact support.",
    }, 503);
  }

  if (action === "pause") {
    const months = Number(body.months);
    if (![1, 2, 3].includes(months)) {
      return json({ error: "invalid_months", detail: "must be 1, 2, or 3" }, 400);
    }

    // Check if already paused
    if (client.paused_until && new Date(client.paused_until) > new Date()) {
      return json({ error: "already_paused", paused_until: client.paused_until }, 409);
    }

    const now = new Date();
    const resumesAt = new Date(now);
    resumesAt.setMonth(resumesAt.getMonth() + months);

    // Insert pause row + flip client.paused_until
    const { data: pause, error: pauseErr } = await supabase
      .from("subscription_pauses")
      .insert({
        client_id: client.id,
        paused_at: now.toISOString(),
        resumes_at: resumesAt.toISOString(),
        months_paused: months,
        reason: body.reason || null,
        status: "active",
      })
      .select()
      .single();

    if (pauseErr) return json({ error: "pause_insert_failed", detail: pauseErr.message }, 500);

    await supabase
      .from("clients")
      .update({
        paused_until: resumesAt.toISOString(),
        pause_resumes_at: resumesAt.toISOString(),
      })
      .eq("id", client.id);

    // TODO when Stripe is live: call Stripe API to set pause_collection on
    // the subscription. Without Stripe call, the subscription will continue
    // billing the customer. For initial launch, this is acceptable if pricing
    // model treats pause as "we still bill but you'll get extended access."
    // See HOW_TO_SHIP.md for the Stripe API wiring once payment links are
    // upgraded to full subscription API access.

    return json({
      success: true,
      paused_until: resumesAt.toISOString(),
      resumes_at: resumesAt.toISOString(),
      months_paused: months,
      pause_id: pause.id,
    });
  }

  if (action === "resume") {
    if (!client.paused_until) {
      return json({ error: "not_currently_paused" }, 409);
    }

    // Mark active pause as resumed
    await supabase
      .from("subscription_pauses")
      .update({
        resumed_early_at: new Date().toISOString(),
        status: "resumed",
      })
      .eq("client_id", client.id)
      .eq("status", "active");

    // Clear client.paused_until
    await supabase
      .from("clients")
      .update({
        paused_until: null,
        pause_resumes_at: null,
      })
      .eq("id", client.id);

    // TODO: call Stripe to remove pause_collection.

    return json({ success: true, status: "resumed" });
  }

  if (action === "cancel") {
    // Mark any active pause as canceled, then cancel the subscription.
    await supabase
      .from("subscription_pauses")
      .update({ status: "canceled" })
      .eq("client_id", client.id)
      .eq("status", "active");

    await supabase
      .from("clients")
      .update({
        tier: "free",
        paused_until: null,
        pause_resumes_at: null,
        tier_changed_at: new Date().toISOString(),
      })
      .eq("id", client.id);

    // TODO: cancel the Stripe subscription.

    return json({ success: true, status: "canceled", new_tier: "free" });
  }

  return json({ error: "unknown_action", detail: "action must be pause, resume, or cancel" }, 400);
});
