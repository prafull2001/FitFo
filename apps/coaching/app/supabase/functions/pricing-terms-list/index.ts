// Edge function: pricing-terms-list
//
// Public read-only API. Returns the active pricing terms for a given tier
// plus the active launch perks (founders' rate lock, bring-a-friend, etc.).
//
// Query:    GET ?tier=group
// Returns:  { terms: [...], active_launch_perks: [...] }
//
// Used by:
//   - The SPA term selector on the checkout flow (after qualifier "ready to
//     join" outcome, the user picks Monthly / Quarterly / Semi / Annual)
//   - Anon landing pages that show "from $X/mo" copy once Friday's numbers
//     land
//
// Why this is a function and not direct PostgREST:
//   1. We need to join two tables (pricing_terms + launch_perks) with non-
//      trivial perk filtering (expires_at / max_redemptions / redemption_count).
//      Doing it server-side avoids the SPA having to know about the perk
//      eligibility logic.
//   2. Terms with discount_pct = null are "coming soon" placeholders, the
//      SPA hides them, but we still surface them here as a signal so the
//      coach UI can see them (filter happens in the SPA based on what the
//      caller asks for).
//
// Auth: public, anon read is allowed by RLS on these tables anyway, but
// we still rate-limit per IP to prevent scraping abuse.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  // GET-only. POST/PUT/DELETE etc don't make sense for a read API.
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Validate the tier query param. We accept only the two paid tiers because
  // free has no pricing terms (it's free). An empty/missing tier returns
  // 400 with a clear shape so the SPA dev sees the expected values.
  const url = new URL(req.url);
  const tier = (url.searchParams.get("tier") ?? "").trim().toLowerCase();
  if (!tier) return json({ error: "tier_required", expected: ["group"] }, 400);
  if (tier !== "group") {
    return json({ error: "tier_not_supported", got: tier, expected: ["group"] }, 400);
  }

  // Lightweight per-IP rate limit. Anyone on the landing page should hit
  // this once per visit; 60 per hour leaves room for legit usage + SPA
  // re-renders, but blocks scrapers polling the price list.
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `pricing-terms-list:ip:${ip}`, max: 60, windowSec: 3600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Fetch active terms for this tier, sorted by sort_order so the UI shows
  // them in the order the coach intends (Monthly → Annual top-to-bottom).
  const { data: terms, error: termsErr } = await supabase
    .from("pricing_terms")
    .select("id, term_key, tier, duration_months, discount_pct, free_months, rate_lock_eligible, perks, customer_label, sort_order, updated_at")
    .eq("tier", tier)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (termsErr) {
    console.error("pricing_terms_list.terms_query_failed", termsErr.message);
    return json({ error: "terms_query_failed" }, 500);
  }

  // Fetch active launch perks. Filter rules:
  //   - is_active = true
  //   - (expires_at is null OR expires_at > now())
  //   - (max_redemptions is null OR redemption_count < max_redemptions)
  // The cleanest path is one query plus a server-side filter; Supabase's
  // `.or()` syntax for the two compound conditions is brittle, so we do the
  // is_active + expires_at filter in the query and the redemption check in
  // JS. Volume is small (a handful of perks max) so this is cheap.
  const nowIso = new Date().toISOString();
  const { data: perksRaw, error: perksErr } = await supabase
    .from("launch_perks")
    .select("id, perk_key, label, description, is_active, expires_at, max_redemptions, redemption_count")
    .eq("is_active", true)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`);

  if (perksErr) {
    console.error("pricing_terms_list.perks_query_failed", perksErr.message);
    return json({ error: "perks_query_failed" }, 500);
  }

  // Apply the redemption-count filter in JS. A perk with max_redemptions=20
  // and redemption_count=20 is "sold out" and should NOT appear in the
  // active list.
  const active_launch_perks = (perksRaw ?? []).filter((p: any) => {
    if (p.max_redemptions === null || p.max_redemptions === undefined) return true;
    return (p.redemption_count ?? 0) < p.max_redemptions;
  }).map((p: any) => ({
    // Trim the response to fields the SPA actually needs to render.
    // Internal redemption_count stays out, callers shouldn't depend on
    // that number client-side (it changes via the perk-claim flow, not
    // this endpoint).
    id: p.id,
    perk_key: p.perk_key,
    label: p.label,
    description: p.description,
    expires_at: p.expires_at,
    seats_remaining: p.max_redemptions === null || p.max_redemptions === undefined
      ? null
      : Math.max(0, p.max_redemptions - (p.redemption_count ?? 0)),
  }));

  return json({
    terms: terms ?? [],
    active_launch_perks,
  }, 200);
});
