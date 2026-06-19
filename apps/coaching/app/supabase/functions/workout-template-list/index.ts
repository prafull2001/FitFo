// Edge function: workout-template-list
//
// GET endpoint. Returns single-session workout templates that the program
// editor can drop into a day. Globals are visible to everyone; if a coach
// passcode is present we also union in that coach's private templates.
//
// Query params:
//   category - optional filter (push | pull | legs | upper | lower |
//              full_body | conjugate | metcon | accessory | hypertrophy |
//              strength | mobility)
//   limit    - max rows returned (default 100, hard cap 200)
//
// Auth:
//   No passcode required for globals-only access (the public swap UI can
//   peek). If x-coach-passcode is present we resolve the coach and union in
//   their private rows.
//
// Order: by category ASC, then created_at DESC so newly-added templates
// land at the top of their category bucket.
//
// Returns: { templates: [{ id, name, category, est_duration_min,
//                          exercises, tags, is_global, coach_id, notes,
//                          created_at }] }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

const ALLOWED_CATEGORIES = new Set([
  "push","pull","legs","upper","lower","full_body","conjugate","metcon",
  "accessory","hypertrophy","strength","mobility",
]);

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Light rate limit so an open-typeahead doesn't hammer the function.
    const ip = clientIp(req);
    const rl = await rateLimit(supabase, [
      { key: `workout-template-list:ip:${ip}`, max: 120, windowSec: 60 },
    ]);
    if (!rl.allowed) return tooManyRequests(rl.blockedBy);

    const url = new URL(req.url);
    const categoryRaw = (url.searchParams.get("category") ?? "").trim().toLowerCase();
    const category = categoryRaw && ALLOWED_CATEGORIES.has(categoryRaw) ? categoryRaw : null;
    const limitRaw = parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Math.min(Math.max(isNaN(limitRaw) ? 100 : limitRaw, 1), 200);

    // Resolve optional coach scope. Globals are always visible; private rows
    // require a valid passcode.
    let coachId: string | null = null;
    const passcodeHandle = resolveCoachHandleFromPasscode(req);
    if (passcodeHandle) {
      const { data: coach } = await supabase
        .from("coaches")
        .select("id")
        .eq("handle", passcodeHandle)
        .eq("active", true)
        .maybeSingle();
      if (coach) coachId = coach.id;
    } else if (req.headers.get("x-coach-passcode")) {
      // Legacy shared-passcode path: fall back to whichever active coach we find.
      const c = await activeCoach(supabase);
      if (c) coachId = c.id;
    }

    let query = supabase
      .from("workout_templates")
      .select("id, name, category, est_duration_min, exercises, tags, is_global, coach_id, notes, created_at");

    if (coachId) {
      query = query.or(`is_global.eq.true,coach_id.eq.${coachId}`);
    } else {
      query = query.eq("is_global", true);
    }

    if (category) {
      query = query.eq("category", category);
    }

    query = query
      .order("category", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(limit);

    const { data, error } = await query;
    if (error) return json({ error: "fetch_failed", detail: error.message }, 500);

    return json({ templates: data ?? [] }, 200);
  } catch (e) {
    console.error("workout-template-list handler crash", e);
    return json({ error: "handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});
