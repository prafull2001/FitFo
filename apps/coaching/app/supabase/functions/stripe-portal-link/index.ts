// Edge function: stripe-portal-link
//
// Client-authenticated endpoint. Returns a one-time URL the client can use
// to reach the Stripe-hosted billing portal (update card, view invoices,
// cancel/resume subscription).
//
// Body:    { client_token } OR header X-Client-Token: <token>
// Returns:
//   { url: "https://billing.stripe.com/p/session/..." }                , happy path
//   { needs_setup: true, message: "..." }                              , client has no stripe_customer_id yet
//   { not_configured: true, message: "Billing not yet configured." }   , STRIPE_SECRET_KEY env unset
//
// Why this exists:
//   The SPA renders a "Manage billing" button on /settings/billing. The
//   button POSTs here, gets back a Stripe portal URL, and window.locations
//   the user over. Stripe handles every billing UI from there (saved cards,
//   tax IDs, invoices, cancel/pause, etc.) which is way more billing UI
//   than we want to own.
//
// Why graceful STRIPE_SECRET_KEY handling:
//   Per Tranche H, billing infra ships before Friday's Stripe wiring. We
//   need this endpoint live so the SPA can render the button now and the
//   button can give an honest message ("not configured yet") until the
//   secret lands. Returning a 200 with { not_configured: true } is friendlier
//   than a 500 because the SPA can render copy without alarming the user.
//
// Auth: requireClient, same signed-token pattern as me-client.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const STRIPE_API = "https://api.stripe.com/v1";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Normalize body up front. Null/array JSON bodies bypass try/catch and
  // crash later code that touches body.x, same guard the other public
  // functions use (lead-capture R30i).
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // requireClient checks the X-Client-Token header AND ?client_token= AND
  // (since R30) accepts body.client_token shape via the header fallback the
  // SPA already wires. We keep both paths working.
  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Pull the client row. We only need id, email (for portal personalization),
  // and stripe_customer_id. The column already exists from initial_schema,
  // and Tranche H reasserts it via ALTER TABLE IF NOT EXISTS for safety.
  const { data: client, error: clientErr } = await supabase
    .from("clients")
    .select("id, email, stripe_customer_id")
    .eq("id", clientId)
    .maybeSingle();

  if (clientErr) {
    console.error("stripe_portal_link.client_lookup_failed", clientErr.message);
    return json({ error: "lookup_failed" }, 500);
  }
  if (!client) {
    // Shouldn't happen, the token verified, the row should exist. Treat as
    // a stale-token signal so the SPA can ask them to sign in again.
    return json({ error: "client_not_found" }, 404);
  }

  // No Stripe customer yet, the client has not checked out, or the
  // checkout flow predates the stripe_customer_id capture. Return a
  // structured "needs_setup" so the SPA can render "You don't have a
  // billing account yet, start a subscription first" instead of trying
  // to open a portal that doesn't exist.
  if (!client.stripe_customer_id) {
    return json({
      needs_setup: true,
      message: "You don't have a billing account yet. Once you start a subscription, the Manage billing button will open the Stripe portal.",
    }, 200);
  }

  // STRIPE_SECRET_KEY may be unset until Friday's wiring. We do NOT 500 here.
  // Instead we return a friendly { not_configured: true } so the SPA can
  // render copy without a scary error toast. The SPA already knows to
  // interpret this shape (see Tranche H SPA notes).
  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (!stripeKey) {
    return json({
      not_configured: true,
      message: "Billing portal not yet configured. Check back soon.",
    }, 200);
  }

  // APP_URL is the return_url Stripe redirects to after the portal session.
  // Fall back to a sensible default if the env isn't set, so we never hand
  // Stripe an empty return_url (which would 400 the create-session call).
  const appUrl = (Deno.env.get("APP_URL") ?? "https://app.fitness-coaching-app.com").replace(/\/+$/, "");
  const returnUrl = `${appUrl}/settings/billing`;

  // Stripe billing portal session creation. Form-encoded per Stripe convention.
  // We deliberately do NOT pass a configuration= parameter, Stripe uses the
  // account's default portal config, which the coach will set up in the
  // Stripe dashboard. If they want custom branding / features per session
  // later, swap in a configuration id.
  const sessionBody = new URLSearchParams({
    customer: client.stripe_customer_id,
    return_url: returnUrl,
  });

  let sessionRes: Response;
  try {
    sessionRes = await fetch(`${STRIPE_API}/billing_portal/sessions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: sessionBody,
    });
  } catch (err: any) {
    // Network-level Stripe call failed, don't expose the raw error to the
    // client. Log + return a generic "try again".
    console.error("stripe_portal_link.network_error", err?.message ?? err);
    return json({ error: "stripe_unreachable", message: "Couldn't reach the billing portal right now. Try again in a minute." }, 502);
  }

  if (!sessionRes.ok) {
    // Stripe returned a 4xx/5xx. The most common case is an invalid
    // stripe_customer_id (e.g. customer was deleted in Stripe dashboard).
    // Surface a friendly message + log the upstream detail.
    const detail = await sessionRes.text().catch(() => "");
    console.error("stripe_portal_link.stripe_error", sessionRes.status, detail.slice(0, 300));
    return json({
      error: "stripe_portal_failed",
      stripe_status: sessionRes.status,
      message: "Couldn't open the billing portal. Reach out to your coach if this keeps happening.",
    }, 502);
  }

  const session = await sessionRes.json();

  // Fire-and-forget instrumentation. Don't await so a slow events table
  // can't slow the portal open.
  logEvent(supabase, "billing.portal_link_created", {
    client_id: clientId,
    props: { has_customer: true, return_url: returnUrl },
  }).catch((e) => console.error("event_log_failed", e?.message));

  return json({ url: session.url }, 200);
});
