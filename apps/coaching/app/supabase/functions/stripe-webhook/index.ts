// Edge function: stripe-webhook
//
// Listens to Stripe events and:
//   - checkout.session.completed     => assign tier + create client (if needed) + fire onboarding automation
//   - customer.subscription.updated  => keep tier in sync (downgrade/upgrade)
//   - customer.subscription.deleted  => downgrade client to free
//
// Tier mapping via stripe_price_id env vars:
//   STRIPE_PRICE_GROUP          = price_xxx (group cohort plan)
//
// We expect the checkout session metadata to include lead_id. The landing
// page wires this in when creating the session.
//
// Auth: Stripe signature verification (STRIPE_WEBHOOK_SECRET).
//
// Post-pivot note: the one_on_one tier path is dead. The clients table tier
// check constraint is ('free','group') only. The priceIdToTier function and
// every downstream branch returns/handles group exclusively.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { mintClientToken } from "../_shared/auth.js";
import { sendCoachEmail } from "../_shared/coach_email.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const sig = req.headers.get("stripe-signature");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!webhookSecret) return json({ error: "stripe_webhook_secret_not_configured" }, 500);
  if (!sig) return json({ error: "missing_signature" }, 400);

  const rawBody = await req.text();
  const verified = await verifyStripeSignature(rawBody, sig, webhookSecret);
  if (!verified) return json({ error: "invalid_signature" }, 401);

  let event: any;
  try { event = JSON.parse(rawBody); } catch { return json({ error: "invalid_body" }, 400); }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // R13 BUG 1 fix (idempotency ordering): we MUST check the dedupe table BEFORE
  // running the handler, but we MUST stamp the dedupe row only AFTER the handler
  // succeeds. The previous version stamped first, so a handler throw (unknown_tier
  // 400, DB insert 500, anything) would leave the dedupe row behind. Stripe's
  // retry then hits the dedupe row, gets a silent 200, and the event is lost
  // forever (full LTV per drop). Order now is:
  //   1. lookup event.id in stripe_events => if seen, return 200 (idempotent)
  //   2. run the handler (wrapped in try/catch)
  //   3. on success only, insert event.id into stripe_events
  //   4. on failure, return 500 so Stripe retries; next retry can succeed
  if (event.id) {
    const { data: seen, error: seenErr } = await supabase
      .from("stripe_events")
      .select("id")
      .eq("id", event.id)
      .maybeSingle();
    // 42P01 = stripe_events table doesn't exist yet, log non-fatal + continue.
    if (seenErr && seenErr.code !== "42P01" && seenErr.code !== "PGRST116") {
      console.warn("stripe_events_lookup_failed", seenErr);
    }
    if (seen) {
      console.log("stripe_webhook_duplicate_event", event.id, event.type);
      return json({ ok: true, deduped: true, event_id: event.id }, 200);
    }
  }

  let response: Response;
  try {
    switch (event.type) {
      case "checkout.session.completed":
        response = await onCheckoutCompleted(supabase, event.data.object);
        break;
      case "customer.subscription.updated":
        response = await onSubscriptionUpdated(supabase, event.data.object);
        break;
      case "customer.subscription.deleted":
        response = await onSubscriptionDeleted(supabase, event.data.object);
        break;
      default:
        response = json({ ignored: true, type: event.type }, 200);
    }
  } catch (e) {
    // Handler threw. Do NOT stamp dedupe; return 500 so Stripe retries.
    // Log the detail server-side; return a generic body (no raw error leak).
    console.error("stripe_webhook_error", event.type, e);
    return json({ error: "handler_error" }, 500);
  }

  // If the handler returned a non-2xx, also skip the dedupe stamp so Stripe
  // can retry. Only stamp on success (2xx).
  if (response.status >= 200 && response.status < 300 && event.id) {
    const { error: dupErr } = await supabase.from("stripe_events").insert({
      id: event.id,
      type: event.type,
      received_at: new Date().toISOString(),
    });
    // Race: a concurrent retry stamped first. Harmless, the work is done.
    if (dupErr && dupErr.code !== "42P01" && dupErr.code !== "23505") {
      console.warn("stripe_events_insert_failed", dupErr);
    }
  }
  return response;
});

// Loop R7 fix (Greg): stamp stripe_webhook_first_seen_at only on the
// resolved coach for this event, not globally across the table. Previous
// version with no .eq() filter would have flipped every coach green on
// the first webhook ever fired, fine for single-coach, wrong for two.
async function flagStripeSeenForCoach(supabase: any, coachId: string | null) {
  if (!coachId) return;
  await supabase.from("coaches")
    .update({ stripe_webhook_first_seen_at: new Date().toISOString() })
    .eq("id", coachId)
    .is("stripe_webhook_first_seen_at", null);
}

type Tier = "free" | "app" | "app_calls" | "solo" | "solo_calls" | "group";
const PAID_TIERS = ["app", "app_calls", "solo", "solo_calls", "group"];
function validPaidTier(v: unknown): Tier | null {
  return typeof v === "string" && PAID_TIERS.includes(v) ? (v as Tier) : null;
}

// Map a Stripe price id to a tier IF the matching STRIPE_PRICE_* secret is set.
// This is OPTIONAL: the primary grant path uses the tier the buyer chose at
// checkout (client.intended_tier), so go-live does not require these secrets.
// Setting them additionally lets customer.subscription.updated sync the tier
// when a customer changes plans.
function priceIdToTier(priceId: string): Tier | null {
  const env: Record<string, string | undefined> = {
    app: Deno.env.get("STRIPE_PRICE_APP"),
    app_calls: Deno.env.get("STRIPE_PRICE_APP_CALLS"),
    solo: Deno.env.get("STRIPE_PRICE_SOLO"),
    solo_calls: Deno.env.get("STRIPE_PRICE_SOLO_CALLS"),
    group: Deno.env.get("STRIPE_PRICE_GROUP"),
  };
  for (const k of Object.keys(env)) {
    if (env[k] && priceId === env[k]) return k as Tier;
  }
  return null;
}

async function onCheckoutCompleted(supabase: any, session: any) {
  const customerId = session.customer;
  const subscriptionId = session.subscription;
  const meta = session.metadata ?? {};
  const leadId = meta.lead_id ?? null;
  // R13 BUG 3 fix (deterministic upgrade key): when the SPA-side
  // GroupCheckoutButton sends an already-known user to Stripe, it should
  // append ?client_reference_id=<client_id>&prefilled_email=<email> to the
  // Payment Link URL. Stripe surfaces client_reference_id back here on the
  // session object. We prefer it over email lookup because email can be
  // changed at the Stripe checkout step (or differ from the row email after
  // a user updates it in the SPA), which would silently create a duplicate
  // client row. client_reference_id is set by us and immutable for the
  // session, so it's the safer upgrade key. Falls back to email lookup if
  // the field is absent (direct link visits, legacy flows).
  const clientRefId: string | null = typeof session.client_reference_id === "string" && session.client_reference_id.length > 0
    ? session.client_reference_id
    : null;

  // R7 fix (Greg): line_items isn't on checkout.session.completed by default.
  // Resolution order:
  //   1. metadata.price_id (set by landing page when creating session)
  //   2. subscription.items.data[0].price.id (one round-trip if needed)
  //   3. line_items expansion (rare, we don't request it)
  // If we can't resolve a price_id we now return an error rather than
  // silently defaulting to "group", silent mis-tier was the previous bug.
  let priceId: string | null = session?.line_items?.data?.[0]?.price?.id
    ?? session?.metadata?.price_id
    ?? null;

  if (!priceId && subscriptionId) {
    // Fall back: pull the subscription so we can read its price.
    try {
      const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
      if (stripeKey) {
        const r = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}`, {
          headers: { "Authorization": `Bearer ${stripeKey}` },
        });
        if (r.ok) {
          const sub = await r.json();
          priceId = sub?.items?.data?.[0]?.price?.id ?? null;
        }
      }
    } catch (e) { console.error("stripe_subscription_fetch_failed", e); }
  }

  // Tier from the Stripe price map (only if STRIPE_PRICE_* secrets are set).
  // The final tier is resolved AFTER the client lookup below so we can fall
  // back to the tier the buyer chose at checkout (client.intended_tier).
  const priceTier: Tier | null = priceId ? priceIdToTier(priceId) : null;

  // Resolve lead → client (existing or new)
  let lead: any = null;
  if (leadId) {
    const { data } = await supabase.from("leads").select("*").eq("id", leadId).maybeSingle();
    lead = data;
  }
  // The buyer's email can live in several places. Stripe Payment Links put it
  // in customer_details.email, NOT customer_email, which is why every live
  // purchase was failing with "no_email_on_session". Read all of them.
  let email: string | null =
    session.customer_details?.email
    ?? session.customer_email
    ?? lead?.email
    ?? meta.email
    ?? null;
  const name = meta.name ?? session.customer_details?.name ?? lead?.name ?? null;

  // Resolve client. Prefer client_reference_id (the SPA sets it on the Payment
  // Link URL); it's deterministic and needs no email. Fall back to email
  // lookup for direct link visits.
  let existingClient: { id: string; coach_id: string | null; tier: string | null; intended_tier: string | null; email: string | null } | null = null;
  if (clientRefId) {
    const { data } = await supabase
      .from("clients")
      .select("id, coach_id, tier, intended_tier, email")
      .eq("id", clientRefId)
      .maybeSingle();
    if (data) existingClient = data;
  }
  if (!existingClient && email) {
    const { data } = await supabase
      .from("clients")
      .select("id, coach_id, tier, intended_tier, email")
      .eq("email", email.toLowerCase())
      .maybeSingle();
    if (data) existingClient = data;
  }

  // Last resort: take the email off the row we matched by client_reference_id.
  if (!email && existingClient?.email) email = existingClient.email;

  // We can only proceed if we know who bought, by email OR a matched row.
  if (!email && !existingClient) return json({ error: "no_email_on_session" }, 400);

  // Resolve the tier to grant. The Stripe price map wins (if STRIPE_PRICE_*
  // secrets are set), otherwise the tier the buyer chose at checkout (stored
  // on their pre-created row as intended_tier), then any tier passed in the
  // session metadata. This is what lets every tier's Payment Link grant the
  // correct access without per-tier price-id secrets.
  const tier: Tier | null =
    priceTier
    || validPaidTier(existingClient?.intended_tier)
    || validPaidTier(meta.tier);
  if (!tier) {
    console.error("stripe_webhook_unknown_tier", { session_id: session.id, price_id: priceId, meta_tier: meta.tier, intended_tier: existingClient?.intended_tier ?? null });
    return json({ error: "unknown_tier", price_id: priceId }, 400);
  }

  // Post-pivot: solo jacob, single active coach. Keep existing coach_id if
  // present (preserves legacy multi-coach rows), otherwise grab the first
  // active coach (Jacob).
  let coachId = existingClient?.coach_id ?? null;
  if (!coachId) {
    const { data: anyCoach } = await supabase.from("coaches").select("id").eq("active", true).order("created_at").limit(1).maybeSingle();
    coachId = anyCoach?.id;
  }

  // assigned_coach_id is just Jacob now (or null if env unset). No tier
  // branching post-pivot since one_on_one is dead.
  const jacobCoachId = Deno.env.get("JACOB_COACH_ID") ?? null;

  // R7 fix (Greg): stamp first-seen flag on JUST this coach, not all of them.
  await flagStripeSeenForCoach(supabase, coachId);

  let clientId: string;
  if (existingClient) {
    clientId = existingClient.id;
    // R13 BUG 2 fix (free => paid upgrade clears intake gate): the free-signup
    // path stamps intake_completed_at=NOW so free members skip the intake
    // gate (they don't get a program). When that same row upgrades to a paid
    // tier via checkout.completed, we MUST clear intake_completed_at,
    // otherwise IntakeGate sees a completed intake, program_generation_state
    // stays pending_intake, program-generate-tick never fires, and the
    // paying client lands in an empty TodayTab forever. Only clear on a
    // real tier change (was free, now paid) so we don't blow away a
    // genuine intake when the same paid client is re-billed.
    const isFreeToPaidUpgrade = (existingClient.tier ?? null) === "free" && tier !== "free";
    const updatePatch: Record<string, unknown> = {
      tier,
      assigned_coach_id: jacobCoachId,
      tier_started_at: new Date().toISOString(),
      stripe_customer_id: customerId,
      stripe_subscription_id: subscriptionId,
      stripe_price_id: priceId ?? null,
      status: "active",
      // P0 fix: do not fire program-generate synchronously on checkout. The
      // intake-quiz finish handler is the only entry point for the first
      // program. Mark the row so downstream surfaces know we are waiting
      // on intake.
      // Pre-intake: no generation scheduled yet. Must be a value allowed by
      // clients_program_generation_state_check (none/scheduled/generating/
      // applied/failed). The intake-quiz finish handler moves it forward.
      // (Was "pending_intake", which the CHECK rejected, silently failing the
      // whole upgrade and leaving paid buyers on free.)
      program_generation_state: "none",
    };
    if (isFreeToPaidUpgrade) {
      updatePatch.intake_completed_at = null;
    }
    const { error: updErr } = await supabase.from("clients").update(updatePatch).eq("id", clientId);
    // Surface failures: returning 500 makes Stripe retry instead of the old
    // silent-swallow that left a 2xx + an un-upgraded client. Log detail
    // server-side; return a generic body so no raw Postgres error leaks.
    if (updErr) { console.error("stripe_webhook.client_update_failed", updErr.message); return json({ error: "client_update_failed" }, 500); }
  } else {
    const { data: ins, error } = await supabase.from("clients").insert({
      email: email.toLowerCase(),
      name,
      coach_id: coachId,
      assigned_coach_id: jacobCoachId,
      tier,
      tier_started_at: new Date().toISOString(),
      stripe_customer_id: customerId,
      stripe_subscription_id: subscriptionId,
      stripe_price_id: priceId ?? null,
      status: "active",
      source: lead?.source ?? "stripe_checkout",
      // Pre-intake: no generation scheduled yet. Must be a value allowed by
      // clients_program_generation_state_check (none/scheduled/generating/
      // applied/failed). The intake-quiz finish handler moves it forward.
      // (Was "pending_intake", which the CHECK rejected, silently failing the
      // whole upgrade and leaving paid buyers on free.)
      program_generation_state: "none",
    }).select("id").single();
    if (error) { console.error("stripe_webhook.client_insert_failed", error.message); return json({ error: "client_insert_failed" }, 500); }
    clientId = ins.id;
  }

  // Mark lead as won + link
  if (lead) {
    await supabase.from("leads").update({
      status: "closed_won",
      converted_client_id: clientId,
    }).eq("id", lead.id);
    await supabase.from("lead_events").insert({
      lead_id: lead.id, kind: "purchased",
      meta: { tier, stripe_session_id: session.id, client_id: clientId },
    });
  }

  // Mint a magic-link login token so the welcome email can drop the client
  // straight into the SPA. Reuses the existing HMAC client_token pattern
  // (see _shared/auth.ts). The SPA reads ?ct=<token> and persists it to
  // localStorage on first load (see app/index.html L378-394).
  let loginUrl: string | null = null;
  try {
    const token = await mintClientToken(clientId);
    loginUrl = `${Deno.env.get("APP_PUBLIC_URL") ?? "https://jncoaching.net"}/?ct=${encodeURIComponent(token)}&first=1`;
  } catch (e) {
    console.error("mint_client_token_failed", e);
  }

  // Kick off onboarding automation. Post-pivot: always group-onboarding
  // since one_on_one tier is dead. Pass login_url in so the
  // group_welcome template can render an "open your app" button.
  await enqueueAutomation(supabase, "group-onboarding", {
    client_id: clientId,
    login_url: loginUrl,
  });

  // P0 fix: do NOT fire program-generate here. Checkout happens before
  // intake, so a synchronous call would generate an empty program and race
  // the real intake-quiz handler. The intake-quiz finish handler is the
  // sole entry point for the first program-generate.

  // Coach hears about every real paid signup (panel: only the demo
  // checkout emailed; Stripe signups were silent).
  (async () => {
    const { data: nc } = await supabase
      .from("clients")
      .select("name, preferred_name, email, coach_id")
      .eq("id", clientId)
      .maybeSingle();
    if (nc) {
      const who = nc.preferred_name ?? nc.name ?? nc.email ?? "A new client";
      await supabase.from("notifications").insert({
        coach_id: nc.coach_id ?? null,
        kind: "client_joined",
        title: `New client: ${who} (${tier})`,
        body: `${who} just paid for ${tier} through Stripe.`,
        link_path: "/cohort",
      }).then(() => {}, () => {});
      sendCoachEmail(
        supabase,
        nc.coach_id ?? null,
        `New client: ${who} (${tier})`,
        `${who} (${nc.email ?? "no email"}) just paid for the ${tier} tier through Stripe. Their intake and program flow kick off automatically.`,
        "new_members",
      ).catch(() => {});
    }
  })().catch(() => {});

  return json({ ok: true, client_id: clientId, tier, login_url: loginUrl }, 200);
}

async function onSubscriptionUpdated(supabase: any, sub: any) {
  const priceId = sub.items?.data?.[0]?.price?.id;
  const tier = priceId ? priceIdToTier(priceId) : null;
  if (!tier) return json({ ignored: true }, 200);

  await supabase.from("clients")
    .update({ tier, stripe_price_id: priceId })
    .eq("stripe_subscription_id", sub.id);
  return json({ ok: true, tier }, 200);
}

async function onSubscriptionDeleted(supabase: any, sub: any) {
  // Look the client up first so the coach can be told WHO churned.
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, email, tier, coach_id")
    .eq("stripe_subscription_id", sub.id)
    .maybeSingle();
  await supabase.from("clients")
    .update({ tier: "free", assigned_coach_id: null, status: "cancelled", tier_changed_at: new Date().toISOString() })
    .eq("stripe_subscription_id", sub.id);
  // Churn is no longer silent: bell notification + coach email.
  if (client) {
    const who = client.preferred_name ?? client.name ?? client.email ?? "A client";
    await supabase.from("notifications").insert({
      coach_id: client.coach_id ?? null,
      kind: "client_cancelled",
      title: `${who} cancelled`,
      body: `${who} (${client.email ?? "no email"}) cancelled their ${client.tier} membership. They keep free community access.`,
      link_path: "/cohort",
    }).then(() => {}, () => {});
    sendCoachEmail(
      supabase,
      client.coach_id ?? null,
      `Cancelled: ${who}`,
      `${who} (${client.email ?? "no email"}) just cancelled their ${client.tier} membership. They keep free community access. If you want to try a save, reach out and re-invite them to checkout.`,
      "new_members",
    ).catch(() => {});
  }
  return json({ ok: true, tier: "free" }, 200);
}

async function enqueueAutomation(
  supabase: any,
  slug: string,
  ctx: { lead_id?: string; client_id?: string; login_url?: string | null },
) {
  const { data: automation } = await supabase
    .from("automations")
    .select("id, steps, is_active")
    .eq("slug", slug)
    .maybeSingle();
  if (!automation || !automation.is_active) return;
  const steps = automation.steps as Array<{ delay_h: number; channel: string; template_slug: string }>;
  const now = Date.now();
  const rows = steps.map((s, i) => ({
    automation_id: automation.id,
    lead_id: ctx.lead_id ?? null,
    client_id: ctx.client_id ?? null,
    step_index: i,
    scheduled_for: new Date(now + (s.delay_h ?? 0) * 3600_000).toISOString(),
    channel: s.channel,
    status: "pending" as const,
    // Pass login_url so the automation-runner can substitute {login_url}
    // in templates like group_welcome ("open your app" button).
    meta: { template_slug: s.template_slug, login_url: ctx.login_url ?? null },
  }));
  if (rows.length > 0) await supabase.from("automation_runs").insert(rows);
}

// --- Stripe signature verification (HMAC-SHA256, t=, v1=) ----------------------
async function verifyStripeSignature(rawBody: string, sigHeader: string, secret: string): Promise<boolean> {
  // sigHeader looks like: "t=1614000000,v1=abc...,v1=def..."
  const parts = sigHeader.split(",").reduce((acc: any, p) => {
    const [k, v] = p.split("=");
    if (!acc[k]) acc[k] = [];
    acc[k].push(v);
    return acc;
  }, {} as Record<string, string[]>);
  const t = parts.t?.[0];
  const v1s = parts.v1 ?? [];
  if (!t || v1s.length === 0) return false;

  // Replay-age window. Stripe's official libraries reject signed payloads whose
  // `t` timestamp is outside a default 300s tolerance, so a captured-but-valid
  // request can't be replayed indefinitely. This is the real defense-in-depth
  // gate before/without the stripe_events idempotency stamp, which only blocks
  // exact event.id re-delivery after the first success (and tolerates the table
  // being absent). Tolerance is configurable via STRIPE_WEBHOOK_TOLERANCE_SECONDS.
  const ts = parseInt(t, 10);
  if (!Number.isFinite(ts)) return false;
  const envTol = Number(Deno.env.get("STRIPE_WEBHOOK_TOLERANCE_SECONDS"));
  const toleranceSeconds = Number.isFinite(envTol) && envTol > 0 ? envTol : 300;
  if (Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${rawBody}`));
  const computed = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  // P1-D: constant-time compare against each candidate signature instead of
  // String.includes (timing-variable). Iterate all candidates without an
  // early exit so timing can't reveal whether or which one matched.
  let valid = false;
  for (const v of v1s) { if (timingSafeEqualHex(v, computed)) valid = true; }
  return valid;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
