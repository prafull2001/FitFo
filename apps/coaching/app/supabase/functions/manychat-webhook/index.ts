// manychat-webhook, inbound from ManyChat after the IG-side setter conversation.
//
// ManyChat runs the light qualifier on Instagram (comment-to-DM, follow-to-DM,
// or direct DM). When the flow tags the subscriber with a heat tier
// ('warm'/'cold'/'lurker'), ManyChat posts here. We upsert a `leads` row keyed
// on manychat_subscriber_id so retries are idempotent, then return the
// landing-page URL with ?heat=tier so ManyChat can send the personalized link
// back inside the DM thread.
//
// Auth: shared secret in X-Manychat-Secret header, compared to env
// MANYCHAT_WEBHOOK_SECRET. ManyChat lets you attach a custom header to every
// outbound webhook call from the External Request settings.
//
// Expected POST body shape (from a ManyChat External Request action):
//   {
//     "subscriber_id":  "...",              // ManyChat's internal subscriber ID
//     "first_name":     "Sarah",
//     "last_name":      "K.",
//     "email":          "...",              // optional, only if captured in flow
//     "phone":          "...",              // optional
//     "instagram":      "@sarah.lifts",     // optional, may need extraction
//     "tier":           "warm",             // "warm" | "cold" | "lurker"
//     "tier_interest":  "group",            // optional, "group" or "free"
//     "consequence":    "Want to feel..."   // optional, deeper-why answer captured
//                                             on IG so we don't re-ask in app
//     "referral":       "ig_comment_post_id_..."  // for funnel attribution
//   }
//
// Response: JSON { ok, lead_id, redirect_url } so ManyChat can include the
// redirect_url in the next DM.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, clientIp } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

const APP_URL = Deno.env.get("APP_PUBLIC_URL") ?? "https://jncoaching.net";

const VALID_TIERS = new Set(["warm", "cold", "lurker"]);
// Solo Jacob pivot: only paid tier is Group Training, and Free Lobby is
// the only other option.
const VALID_INTERESTS = new Set(["group", "free"]);

Deno.serve(async (req) => {
  // R24b pattern: top-level try/catch so any unhandled exception returns JSON.
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    // Shared-secret auth.
    const expected = Deno.env.get("MANYCHAT_WEBHOOK_SECRET");
    if (!expected) {
      console.error("manychat-webhook: MANYCHAT_WEBHOOK_SECRET not set");
      return json({ error: "server_misconfigured" }, 500);
    }
    const got = req.headers.get("x-manychat-secret") ?? "";
    if (got !== expected) return json({ error: "unauthorized" }, 401);

    // Rate-limit even with valid secret in case the secret leaks.
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const rl = await rateLimit(supabase, [
      { key: `manychat-webhook:${clientIp(req)}`, max: 60, windowSec: 60 },
    ]);
    if (!rl.allowed) return json({ error: "rate_limited", bucket: rl.blockedBy }, 429);

    let body: any = {};
    try { body = await req.json(); } catch {
      return json({ error: "invalid_json" }, 400);
    }

    const subscriberId = String(body?.subscriber_id ?? "").trim();
    if (!subscriberId) return json({ error: "subscriber_id_required" }, 400);

    const tier = String(body?.tier ?? "cold").trim().toLowerCase();
    if (!VALID_TIERS.has(tier)) {
      return json({ error: "invalid_tier", got: tier, expected: [...VALID_TIERS] }, 400);
    }

    // Only 'group' and 'free' are valid in the solo Jacob world.
    const tierInterest = String(body?.tier_interest ?? "group").trim().toLowerCase();
    if (!VALID_INTERESTS.has(tierInterest)) {
      return json({ error: "invalid_tier_interest", got: tierInterest, expected: [...VALID_INTERESTS] }, 400);
    }

    // Normalize Instagram handle: strip leading @, accept profile URLs,
    // lowercase. R30l (Mike): IG handle is now required (parity with
    // lead-capture). ManyChat already has the subscriber's IG via Meta, so
    // the flow should pass instagram=@<their_username>. Reject if missing
    // or malformed so the flow can't silently lose the lead's contact rail.
    let igRaw = String(body?.instagram ?? "").trim();
    if (igRaw.startsWith("@")) igRaw = igRaw.slice(1);
    const igUrlMatch = igRaw.match(/instagram\.com\/([^/?#]+)/i);
    if (igUrlMatch) igRaw = igUrlMatch[1];
    const ig = igRaw.toLowerCase().replace(/\s+/g, "") || null;
    if (!ig) {
      return json({ error: "instagram_required", note: "ManyChat flow must pass instagram=@<handle>" }, 400);
    }
    if (!/^[a-z0-9._]{1,30}$/.test(ig)) {
      return json({ error: "invalid_instagram", got: ig }, 400);
    }

    const firstName = String(body?.first_name ?? "").trim();
    const lastName = String(body?.last_name ?? "").trim();
    const fullName = [firstName, lastName].filter(Boolean).join(" ") || null;

    const email = String(body?.email ?? "").trim().toLowerCase() || null;
    const phone = String(body?.phone ?? "").trim() || null;
    const consequence = String(body?.consequence ?? "").trim().slice(0, 1000) || null;
    const referral = String(body?.referral ?? "").trim().slice(0, 200) || null;

    // Solo Jacob: only one coach exists, no per-tier coach choice.
    let coachId: string | null = null;
    let bookingUrl: string | null = null;
    let coachName: string | null = null;
    {
      const { data: coach } = await supabase
        .from("coaches")
        .select("id, name")
        .eq("handle", "jacob")
        .maybeSingle();
      coachId = coach?.id ?? null;
      coachName = coach?.name ?? null;
      bookingUrl = Deno.env.get("STRIPE_GROUP_CHECKOUT_URL")
        ?? Deno.env.get("CAL_FALLBACK_JACOB_GROUP_CALL")
        ?? Deno.env.get("CAL_FALLBACK_SHARED")
        ?? "https://cal.com/jacob-coaching/group-call";
    }

    // Upsert on manychat_subscriber_id. The unique partial index makes this
    // safe under retry, same subscriber sends a second time, we update
    // the existing row instead of creating a duplicate.
    const nowIso = new Date().toISOString();

    // Look up existing first so we can preserve created_at + only update
    // mutable fields. We can't rely on Postgres ON CONFLICT for partial
    // unique indexes without spelling out the conflict target.
    // R30z2 (audit P1): also dedupe by IG handle / phone within 24h. The
    // "Alex stacking" bug, a lead who got captured via landing form +
    // then DM'd Jacob's IG would create two rows. Match by subscriber
    // first, then fall back to IG handle in last 24h.
    let { data: existing } = await supabase
      .from("leads")
      .select("id, status, qualification_tier")
      .eq("manychat_subscriber_id", subscriberId)
      .maybeSingle();
    if (!existing && ig) {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: igMatch } = await supabase
        .from("leads")
        .select("id, status, qualification_tier")
        .eq("instagram_handle", ig)
        .gte("created_at", cutoff)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (igMatch) existing = igMatch;
    }

    let leadId: string;
    if (existing) {
      // Update, never downgrade tier. If they were warm and come back cold,
      // they stay warm (sales-side decision: never write down progress).
      const tierRank = (t: string) => ({ warm: 3, cold: 2, lurker: 1 })[t] ?? 0;
      const nextTier = tierRank(tier) > tierRank(existing.qualification_tier ?? "")
        ? tier
        : existing.qualification_tier;

      const { error } = await supabase
        .from("leads")
        .update({
          name: fullName ?? undefined,
          email: email ?? undefined,
          phone: phone ?? undefined,
          instagram_handle: ig || undefined,
          tier_interest: tierInterest,
          qualification_tier: nextTier,
          consequence_quote: consequence ?? undefined,
          assigned_coach_id: coachId ?? undefined,
          coach_preference: coachId ?? undefined,
          referral_source: referral ?? undefined,
          last_contacted_at: nowIso,
        })
        .eq("id", existing.id);
      if (error) return json({ error: "db_update_failed", code: error.code ?? null, message: error.message ?? null }, 500);
      leadId = existing.id;
    } else {
      const insertRow: any = {
        source: "manychat",
        manychat_subscriber_id: subscriberId,
        qualification_tier: tier,
        // Status must be one of the leads_status_check values.
        // warm = qualified (ready for call), cold = new (still triaging),
        // lurker = cold (not actively engaged).
        status: tier === "warm" ? "qualified" : tier === "lurker" ? "cold" : "new",
        tier_interest: tierInterest,
        name: fullName,
        email,
        phone,
        instagram_handle: ig || null,
        consequence_quote: consequence,
        assigned_coach_id: coachId,
        coach_preference: coachId,
        referral_source: referral,
        last_contacted_at: nowIso,
      };
      const { data: created, error } = await supabase
        .from("leads")
        .insert(insertRow)
        .select("id")
        .single();
      if (error) return json({ error: "db_insert_failed", code: error.code ?? null, message: error.message ?? null }, 500);
      leadId = created.id;
    }

    // Audit trail.
    await logEvent(supabase, "manychat.lead", {
      lead_id: leadId,
      coach_id: coachId,
      props: {
        tier,
        tier_interest: tierInterest,
        has_consequence: !!consequence,
        routed_to: "jacob",
      },
    });

    // R30i (Jordan): the funnel_metrics view counts lead_events by kind. Without
    // a 'created' row here, ManyChat-sourced leads are invisible in the coach's
    // funnel cards even though they're the strategic majority of inbound. Only
    // insert on first-creation (not on idempotent retries), detect that by
    // checking if `existing` was null when we entered the upsert branch.
    if (!existing) {
      await supabase.from("lead_events").insert({
        lead_id: leadId,
        kind: "created",
        meta: { source: "manychat", tier, tier_interest: tierInterest, coach: "jacob" },
      });
    }

    // Build the redirect URL ManyChat will hand to the subscriber.
    // The SPA reads ?heat= on LandingPage and routes accordingly:
    //   warm   → skip qualifier, go straight to Cal.com book
    //   cold   → standard landing + qualifier
    //   lurker → land on the lead magnet guide
    const params = new URLSearchParams();
    if (tier === "lurker") {
      params.set("route", "guide");
      params.set("id", "start-stop");
    } else {
      params.set("route", "landing");
      // Solo Jacob: only 'group' and 'free' landings exist.
      params.set("tier", tierInterest);
      params.set("heat", tier);
      params.set("coach", "jacob");
      if (coachName)     params.set("coach_name", coachName);
      // Warm-bypass embeds the booking link directly.
      if (tier === "warm" && bookingUrl) params.set("book", bookingUrl);
      params.set("from", "manychat");
      params.set("lead", leadId);
    }
    const redirectUrl = `${APP_URL}/?${params.toString()}`;

    return json({ ok: true, lead_id: leadId, redirect_url: redirectUrl }, 200);
  } catch (e) {
    console.error("manychat-webhook crash", e);
    return json({
      error: "manychat_webhook_crash",
      message: String((e as any)?.message ?? e).slice(0, 500),
    }, 500);
  }
});
