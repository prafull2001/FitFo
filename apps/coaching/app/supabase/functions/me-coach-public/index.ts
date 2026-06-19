// Edge function: me-coach-public
//
// Public endpoint, NO auth. Returns the first active non-demo coach's public
// shop-front fields so the anon SPA can resolve the live Stripe Payment Link
// without a developer redeploy. The data exposed here is intentionally
// public: brand name + the Stripe URL (which is designed to be shared) +
// the ManyChat DM link. Nothing private.
//
// Body: none. GET or POST both fine.
// Returns: { brand_name, stripe_group_checkout_url, manychat_link, ig_handle, coach_id, stripe_group_url }
//   brand_name defaults to "Coach Lab" placeholder if unset on the coaches row.
//          (any field may be null when unset)
//
// Used by:
//   - AnonHome (landing) to wire GroupCheckoutButton straight to Stripe when
//     the coach has pasted a live URL in their SettingsPanel
//   - StartCheckoutModal fallback decision (if a URL is set we never need to
//     show the founding-cohort modal at all)
//
// Why public: the Stripe Payment Link URL is shared by definition (any
// customer who clicks Buy gets it in their address bar). Brand and IG are
// already on the landing page. Nothing here that isn't public already.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    // Solo Jacob pivot: only the Group Training Stripe URL exists. brand_name
    // stays (it's how a future licensee customizes their instance; for v1 it
    // returns "Coach Lab" by default).
    const coachSelect = [
      "id", "brand_name", "name", "handle",
      "stripe_group_checkout_url", "manychat_link",
      "stripe_group_url",
      // Per-tier Payment Links so the public pricing page + comparison matrix
      // route each tier to its own Stripe checkout.
      "stripe_app_url", "stripe_app_calls_url", "stripe_solo_url", "stripe_solo_calls_url",
    ].join(", ");

    // Fresh-DB resilience: the per-tier Payment Link columns above are optional
    // and may not exist yet on a brand-new tenant DB. Prod has them and must keep
    // returning them, so we always try coachSelect first. If (and only if) that
    // errors, we retry with the guaranteed core columns so a fresh tenant still
    // gets a working group-checkout response instead of an all-null one. The
    // missing optional URL fields then default to null downstream.
    const coreSelect = [
      "id", "brand_name", "name", "handle",
      "stripe_group_checkout_url", "manychat_link",
      "stripe_group_url",
    ].join(", ");

    // Run a coaches lookup with the full select; on error, retry the same query
    // with only the core columns. Returns { data, error } in supabase shape.
    async function selectCoachResilient(
      apply: (q: any) => any,
    ): Promise<{ data: any; error: any }> {
      const full = await apply(supabase.from("coaches").select(coachSelect));
      if (!full.error) return full;
      console.warn("me-coach-public.full_select_failed_retry_core", full.error.message);
      return await apply(supabase.from("coaches").select(coreSelect));
    }

    let data: any = null;

    // R3 (Priya P0): SPA-provided coach handle takes precedence so multi-tenant
    // routing works regardless of how the Edge function is reached. In Supabase
    // Edge topology functions receive the *.supabase.co host, NOT a coach
    // subdomain, so the host-header branch below is effectively dead until a
    // custom-domain proxy is wired up. Header / query-param resolution is the
    // real path today.
    const xCoachHandle = req.headers.get("x-coach-handle");
    const reqUrl = new URL(req.url);
    const queryCoach = reqUrl.searchParams.get("coach");
    const explicitHandle = (xCoachHandle || queryCoach || "").trim().toLowerCase();
    if (explicitHandle && /^[a-z0-9_-]{1,40}$/.test(explicitHandle)) {
      const { data: byExplicit, error: explicitErr } = await selectCoachResilient((q) =>
        q
          .eq("handle", explicitHandle)
          .eq("active", true)
          .maybeSingle(),
      );
      if (explicitErr) {
        console.warn("me-coach-public.explicit_lookup_failed", explicitErr.message);
      } else if (byExplicit) {
        data = byExplicit;
      }
    }

    // R2 (Priya P0): host-header tenant routing. Kept for the future custom-
    // domain proxy case (lauren.coach.app etc) but inert under the current
    // *.supabase.co topology. Parse the subdomain off the Host header and try
    // a handle lookup; fall back to first-active behavior so single-tenant
    // deploys still work.
    const host = req.headers.get("host") ?? "";
    const subdomain = host.split(":")[0].split(".")[0];
    const HOST_EXCLUSIONS = new Set(["www", "dist-phi-two-24", "bafzuretzbspcxcbkobt"]);
    const isSupabaseHost = /\.supabase\.co$/i.test(host);
    if (!data && subdomain && !HOST_EXCLUSIONS.has(subdomain) && !isSupabaseHost) {
      const { data: byHandle, error: handleErr } = await selectCoachResilient((q) =>
        q
          .eq("handle", subdomain)
          .eq("active", true)
          .maybeSingle(),
      );
      if (handleErr) {
        console.warn("me-coach-public.handle_lookup_failed", handleErr.message);
      } else if (byHandle) {
        data = byHandle;
      }
    }

    if (!data) {
      const { data: rows, error } = await selectCoachResilient((q) =>
        q
          .eq("active", true)
          .neq("handle", "demo")
          .order("created_at", { ascending: true })
          .limit(1),
      );

      if (error) {
        console.warn("me-coach-public.select_failed", error.message);
        return json(emptyResponse(), 200);
      }
      data = (rows && rows.length > 0) ? rows[0] : null;
    }

    const baseResponse: any = {
      coach_id: data?.id ?? null,
      brand_name: data?.brand_name ?? data?.name ?? "Coach Lab",
      stripe_group_checkout_url: data?.stripe_group_checkout_url ?? null,
      manychat_link: data?.manychat_link ?? null,
      ig_handle: null,  // legacy field, not stored on coaches
      stripe_group_url: data?.stripe_group_url ?? data?.stripe_group_checkout_url ?? null,
      stripe_app_url: data?.stripe_app_url ?? null,
      stripe_app_calls_url: data?.stripe_app_calls_url ?? null,
      stripe_solo_url: data?.stripe_solo_url ?? null,
      stripe_solo_calls_url: data?.stripe_solo_calls_url ?? null,
      multi_tier_enabled: MULTI_TIER_ENABLED,
    };

    if (MULTI_TIER_ENABLED && data?.id) {
      try {
        const [{ data: configs }, { data: assignments }, { data: features }] = await Promise.all([
          supabase.from("tier_configs").select("*").eq("coach_id", data.id).eq("is_visible", true).order("display_order", { ascending: true }),
          supabase.from("tier_feature_assignments").select("tier_slug, feature_key, included").eq("coach_id", data.id).eq("included", true),
          supabase.from("tier_features").select("feature_key, customer_label, category, sort_order"),
        ]);
        baseResponse.tier_configs = configs ?? [];
        baseResponse.tier_feature_assignments = assignments ?? [];
        baseResponse.tier_features = features ?? [];
      } catch (e) {
        // If the tier_* tables haven't been migrated yet, fall back silently
        console.warn("me-coach-public.tier_query_failed", String(e));
      }
    }

    return json(baseResponse, 200);
  } catch (e) {
    console.error("me-coach-public.crash", (e as Error)?.message ?? e);
    return json(emptyResponse(), 200);
  }
});

function emptyResponse() {
  return {
    coach_id: null,
    brand_name: "Coach Lab",
    stripe_group_checkout_url: null,
    manychat_link: null,
    ig_handle: null,
    stripe_group_url: null,
    stripe_app_url: null,
    stripe_app_calls_url: null,
    stripe_solo_url: null,
    stripe_solo_calls_url: null,
    multi_tier_enabled: MULTI_TIER_ENABLED,
  };
}
