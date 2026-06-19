// Edge function: exercise-search
//
// GET endpoint. Searches the exercise_library for matches by free-text name
// and optional muscle group. Surfaces both global library rows AND the
// authenticated coach's private rows in one merged result set.
//
// Query params:
//   q      , free-text name match (optional, ILIKE %q%)
//   muscle , single muscle group tag (optional, array contains)
//   limit  , max rows to return (optional, default 50, hard cap 100)
//
// Auth model:
//   The library is dual-scoped: is_global=true OR coach_id=<resolved coach>.
//   If a coach passcode is present we resolve that coach and union their
//   private rows in. If not, we return only globals, so a public client
//   surface (workout viewer, swap modal) can still search without leaking
//   another coach's private content.
//
// Coach scope chosen to keep the function usable from the client-side
// "swap exercise" UI (a logged-in client searching for a substitute does
// not need to see private coach rows; the coach is the one curating).
//
// Returns: { exercises: [{ id, name, muscle_groups, instructions, cues,
//                          alternatives, video_url, is_global, coach_id }] }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Rate limit by IP. This endpoint is read-only but a runaway typeahead
  // could still hammer it; 120 reqs/min/IP gives headroom for normal usage.
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `exercise-search:ip:${ip}`, max: 120, windowSec: 60 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const muscle = (url.searchParams.get("muscle") ?? "").trim().toLowerCase();
  // Hard cap so an upstream caller can't ask for 10k rows
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "50", 10);
  const limit = Math.min(Math.max(isNaN(limitRaw) ? 50 : limitRaw, 1), 100);

  // Resolve coach scope. The coach passcode is optional here, if absent we
  // restrict to globals (safe default for client-side swap UI). If present,
  // we union in that coach's private library.
  let coachId: string | null = null;
  const passcodeHandle = resolveCoachHandleFromPasscode(req);
  if (passcodeHandle) {
    const { data: coach } = await supabase
      .from("coaches")
      .select("id")
      .eq("handle", passcodeHandle)
      .maybeSingle();
    if (coach) coachId = coach.id;
  } else if (req.headers.get("x-coach-passcode")) {
    // Legacy shared-passcode path: fall back to whichever active coach we find
    const c = await activeCoach(supabase);
    if (c) coachId = c.id;
  }

  // Build the query. We do the OR scope filter first so the planner can use
  // the (coach_id) and (is_global) indexes effectively.
  let query = supabase
    .from("exercise_library")
    .select("id, name, muscle_groups, instructions, cues, alternatives, video_url, is_global, coach_id");

  if (coachId) {
    // Coach is logged in: globals + their own private rows
    query = query.or(`is_global.eq.true,coach_id.eq.${coachId}`);
  } else {
    // No coach context: globals only
    query = query.eq("is_global", true);
  }

  if (q) {
    // Case-insensitive substring on name. Postgres ILIKE handles the unicode
    // and accent for our exercise names well enough at this scale.
    query = query.ilike("name", `%${q}%`);
  }

  if (muscle) {
    // muscle_groups is text[]. cs filter = contains the given array.
    query = query.contains("muscle_groups", [muscle]);
  }

  // Order: name alpha. (Could swap to a popularity column later.)
  const { data, error } = await query.order("name").limit(limit);
  if (error) {
    console.error("exercise_search_query_error", error?.message ?? error);
    return json({ error: "search_failed" }, 500);
  }

  return json({ exercises: data ?? [], coach_scope: coachId ? "coach+global" : "global" }, 200);
});
