// Edge function: exercise-swap-suggest
//
// GET endpoint. Given an exercise name, suggests substitutes for the 1-tap
// swap UI inside a workout view. Two-tier ranking:
//
//   Tier 1 ("curated"):  exercises named in the source row's alternatives[]
//                        array. These are hand-picked by the seed/coach.
//   Tier 2 ("related"):  any other global/coach exercises that share >=2
//                        muscle groups with the source row.
//
// Tier-1 always appears first, deduped, capped to a sane number so the swap
// modal stays scannable. Tier-2 fills the rest.
//
// Query params:
//   exercise_name , required, exact name of the source exercise
//
// Auth model:
//   Same dual-scope as exercise-search: include globals + the resolved
//   coach's private rows (when a coach passcode is present). Default is
//   globals-only so the client-side swap modal works without coach auth.
//
// Returns: {
//   source: { id, name, muscle_groups, alternatives },
//   suggestions: [
//     { name, muscle_groups, instructions, cues, source: "curated" | "related",
//       shared_muscles?: string[], id, is_global }
//   ]
// }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

const MAX_SUGGESTIONS = 12;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Read-only but loop-prone, same 120/min/IP cap as exercise-search
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `exercise-swap-suggest:ip:${ip}`, max: 120, windowSec: 60 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  const url = new URL(req.url);
  const exerciseName = (url.searchParams.get("exercise_name") ?? "").trim();
  if (!exerciseName) return json({ error: "exercise_name_required" }, 400);

  // Resolve coach scope identical to exercise-search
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
    const c = await activeCoach(supabase);
    if (c) coachId = c.id;
  }

  // Find the source row. Case-insensitive exact match on name. Prefer global
  // row if both exist (so a coach private row with same name doesn't shadow
  // the canonical global metadata).
  // ilike with no wildcards = case-insensitive exact match.
  let sourceQuery = supabase
    .from("exercise_library")
    .select("id, name, muscle_groups, alternatives, is_global, coach_id")
    .ilike("name", exerciseName);
  if (coachId) {
    sourceQuery = sourceQuery.or(`is_global.eq.true,coach_id.eq.${coachId}`);
  } else {
    sourceQuery = sourceQuery.eq("is_global", true);
  }
  const { data: sourceRows, error: sourceErr } = await sourceQuery.limit(5);
  if (sourceErr) {
    console.error("swap_suggest_source_err", sourceErr?.message ?? sourceErr);
    return json({ error: "swap_failed" }, 500);
  }
  if (!sourceRows || sourceRows.length === 0) {
    return json({ error: "exercise_not_found", exercise_name: exerciseName }, 404);
  }
  // Prefer global if multiple rows came back
  const source = sourceRows.find((r) => r.is_global) ?? sourceRows[0];
  const sourceMuscles: string[] = Array.isArray(source.muscle_groups) ? source.muscle_groups : [];
  const sourceAlts: string[] = Array.isArray(source.alternatives) ? source.alternatives : [];
  const sourceNameLower = source.name.toLowerCase();

  // -------------------------------------------------------------------------
  // Tier 1: pull exercises whose name matches anything in alternatives[]
  // -------------------------------------------------------------------------
  // Postgres .in() is case-sensitive; the seed uses canonical capitalisation
  // for these references so an exact .in() match is correct.
  let curated: any[] = [];
  if (sourceAlts.length > 0) {
    let altQuery = supabase
      .from("exercise_library")
      .select("id, name, muscle_groups, instructions, cues, alternatives, video_url, is_global, coach_id")
      .in("name", sourceAlts);
    if (coachId) {
      altQuery = altQuery.or(`is_global.eq.true,coach_id.eq.${coachId}`);
    } else {
      altQuery = altQuery.eq("is_global", true);
    }
    const { data, error } = await altQuery;
    if (error) console.error("swap_suggest_curated_err", error.message);
    curated = (data ?? []).map((r) => ({ ...r, source: "curated" as const }));
  }

  // -------------------------------------------------------------------------
  // Tier 2: same-muscle matches. Pull any row with overlap, then filter to
  // >=2 shared muscle groups in JS (cheaper than a SQL array intersect when
  // the candidate set is small).
  // -------------------------------------------------------------------------
  let related: any[] = [];
  if (sourceMuscles.length >= 2) {
    let relQuery = supabase
      .from("exercise_library")
      .select("id, name, muscle_groups, instructions, cues, alternatives, video_url, is_global, coach_id")
      // overlap operator: rows whose muscle_groups array shares any element
      .overlaps("muscle_groups", sourceMuscles);
    if (coachId) {
      relQuery = relQuery.or(`is_global.eq.true,coach_id.eq.${coachId}`);
    } else {
      relQuery = relQuery.eq("is_global", true);
    }
    const { data, error } = await relQuery.limit(80);
    if (error) console.error("swap_suggest_related_err", error.message);
    const srcSet = new Set(sourceMuscles.map((m) => m.toLowerCase()));
    related = (data ?? [])
      .filter((r) => r.name.toLowerCase() !== sourceNameLower)  // drop the source itself
      .map((r) => {
        const muscles: string[] = Array.isArray(r.muscle_groups) ? r.muscle_groups : [];
        const shared = muscles.filter((m) => srcSet.has(m.toLowerCase()));
        return { ...r, source: "related" as const, shared_muscles: shared };
      })
      .filter((r) => r.shared_muscles.length >= 2);
  }

  // -------------------------------------------------------------------------
  // Merge: curated first (in the order they appear in alternatives[]),
  // then related sorted by shared-muscle count desc, then name asc.
  // Dedup by id so a row in alternatives doesn't repeat in related.
  // -------------------------------------------------------------------------
  const seen = new Set<string>();
  const out: any[] = [];

  // Preserve curated order via the source.alternatives[] sequence
  const curatedByName = new Map<string, any>();
  for (const c of curated) curatedByName.set(c.name, c);
  for (const altName of sourceAlts) {
    const row = curatedByName.get(altName);
    if (row && !seen.has(row.id)) {
      seen.add(row.id);
      out.push(row);
    }
  }
  // Also include any curated row we got back that wasn't in the sequence
  // (shouldn't happen, but safe)
  for (const c of curated) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }

  related.sort((a, b) => {
    if (b.shared_muscles.length !== a.shared_muscles.length) {
      return b.shared_muscles.length - a.shared_muscles.length;
    }
    return a.name.localeCompare(b.name);
  });

  for (const r of related) {
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  }

  return json({
    source: {
      id: source.id,
      name: source.name,
      muscle_groups: sourceMuscles,
      alternatives: sourceAlts,
    },
    suggestions: out.slice(0, MAX_SUGGESTIONS),
  }, 200);
});
