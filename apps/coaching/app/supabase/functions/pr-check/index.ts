// Edge function: pr-check
//
// Tranche F (retention surfaces). Called by the workout-set saver after every
// set log. Computes the estimated 1RM via Epley and checks whether it beats
// the client's prior best on this exercise. If yes, mints an achievement
// row and (when the client has opted in) posts to cohort_wins.
//
// Body: { client_id, exercise_name, weight_lbs, reps }
// Returns: {
//   is_pr: boolean,
//   est_1rm: number,
//   prior_1rm: number | null,
//   delta: number,
//   achievement: { key } | null,
//   cohort_win_id: uuid | null,
// }
//
// Auth: service-role only, same reasoning as streak-tick. PRs feed the
// public cohort feed and grant badges; clients should not be able to fake
// them by posting fabricated weights to this endpoint directly. The SPA
// hits its log endpoint, which on the server side calls pr-check with the
// service role.
//
// Epley formula: 1RM = weight * (1 + reps/30).
//   reps=1   -> 1RM = weight
//   reps=5   -> 1RM = weight * 1.167
//   reps=10  -> 1RM = weight * 1.333
//
// Tie-breaking: we require a 0.5 lb margin over the prior 1RM. Otherwise
// noisy reload-from-the-rack situations where a client re-logs the same
// set after correcting a typo would all fire as a new PR.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

function requireServiceRole(req: Request): Response | null {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const provCron = req.headers.get("x-cron-secret") ?? "";
  if (sr && bearer && bearer === sr) return null;
  if (cronSecret && provCron && provCron === cronSecret) return null;
  return json({ error: "unauthorized_service" }, 401);
}

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

// Epley estimated 1RM. Returns a 1-decimal-rounded number for stable
// comparisons (avoids float drift triggering bogus PRs).
function epley1RM(weightLbs: number, reps: number): number {
  if (!isFinite(weightLbs) || !isFinite(reps)) return 0;
  if (weightLbs <= 0 || reps <= 0) return 0;
  // Cap reps at 12, beyond that Epley overestimates badly and we don't want
  // a 1x100 set inflated into a fake PR via 15x100 endurance work.
  const r = Math.min(reps, 12);
  return Math.round(weightLbs * (1 + r / 30) * 10) / 10;
}

// Normalize the exercise name so "Bench Press" and "bench press" match the
// same exercise history. This mirrors how the cohort PR view groups rows.
function normExercise(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const authResp = requireServiceRole(req);
  if (authResp) return authResp;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  const clientId = String(body.client_id ?? "").trim();
  const exercise = String(body.exercise_name ?? "").trim();
  const weight = Number(body.weight_lbs);
  const reps = Number(body.reps);

  if (!isUuid(clientId)) return json({ error: "client_id_required" }, 400);
  if (!exercise) return json({ error: "exercise_name_required" }, 400);
  // Bodyweight-only or rep-only sets are not PR-checkable. Return a clean
  // no-op so callers can blindly invoke us after every set save.
  if (!isFinite(weight) || weight <= 0 || !isFinite(reps) || reps <= 0) {
    return json({
      is_pr: false,
      est_1rm: 0,
      prior_1rm: null,
      delta: 0,
      achievement: null,
      cohort_win_id: null,
      reason: "no_load",
    }, 200);
  }

  const exerciseNorm = normExercise(exercise);
  const est1RM = epley1RM(weight, reps);

  // Pull every prior loaded set on this exercise for this client. We compute
  // Epley on the server because the underlying workout_logs table stores
  // raw weight+reps, not 1RM. We exclude the just-saved set itself by
  // ignoring rows newer than 1 second ago (cheap dedupe, the caller has
  // already inserted via workout-set).
  const oneSecAgo = new Date(Date.now() - 1000).toISOString();
  const { data: priors, error: readErr } = await supabase
    .from("workout_logs")
    .select("exercise_name, weight_lbs, reps, created_at")
    .eq("client_id", clientId)
    .eq("completed", true)
    .gt("weight_lbs", 0)
    .gt("reps", 0)
    .lt("created_at", oneSecAgo);
  if (readErr) {
    console.error("pr_check_read_failed", readErr.message);
    return json({ error: "read_failed" }, 500);
  }

  // Compute prior max 1RM filtering by normalized exercise name. Doing this
  // in JS rather than SQL keeps the query plain, the table indexes don't
  // support case-insensitive matching out of the box.
  let prior1RM: number | null = null;
  for (const row of priors ?? []) {
    if (normExercise(row.exercise_name ?? "") !== exerciseNorm) continue;
    const rm = epley1RM(Number(row.weight_lbs), Number(row.reps));
    if (prior1RM == null || rm > prior1RM) prior1RM = rm;
  }

  // PR if there's no prior or we beat it by more than the 0.5 lb buffer.
  const PR_BUFFER = 0.5;
  const isPR = prior1RM == null || est1RM > prior1RM + PR_BUFFER;
  const delta = prior1RM == null ? est1RM : Math.round((est1RM - prior1RM) * 10) / 10;

  if (!isPR) {
    return json({
      is_pr: false,
      est_1rm: est1RM,
      prior_1rm: prior1RM,
      delta,
      achievement: null,
      cohort_win_id: null,
    }, 200);
  }

  // We have a PR. Two badges:
  //   - 'first_pr' , only granted once, ever, the first time the client PRs.
  //   - 'new_pr'   , granted every subsequent PR (unique by client+key so
  //     we DO NOT re-insert; the badge is "you have at least one PR"). We
  //     still post each new PR to cohort_wins separately.
  // We always attempt 'first_pr' first; if it already exists we move on.
  let awardedKey: "first_pr" | "new_pr" | null = null;
  let achievementId: string | null = null;

  const meta = {
    exercise_name: exercise,
    weight_lbs: weight,
    reps,
    est_1rm: est1RM,
    prior_1rm: prior1RM,
  };

  const { data: priorFirst } = await supabase
    .from("achievements")
    .select("id")
    .eq("client_id", clientId)
    .eq("achievement_key", "first_pr")
    .maybeSingle();

  if (!priorFirst) {
    const { data: ins, error } = await supabase
      .from("achievements")
      .insert({ client_id: clientId, achievement_key: "first_pr", meta })
      .select("id")
      .single();
    if (!error && ins) {
      awardedKey = "first_pr";
      achievementId = ins.id;
    } else if (error && String(error.code) !== "23505") {
      console.error("pr_check_first_pr_insert_failed", error.message);
    }
  }

  // If first_pr already existed, this PR still counts, bump/ensure 'new_pr'.
  // The unique constraint means new_pr lives once per client. We use the
  // existing row's id so subsequent cohort_wins can link to it.
  if (!awardedKey) {
    const { data: priorAny } = await supabase
      .from("achievements")
      .select("id")
      .eq("client_id", clientId)
      .eq("achievement_key", "new_pr")
      .maybeSingle();
    if (priorAny) {
      // Update meta to reflect the latest PR (handy for "best ever" displays).
      await supabase
        .from("achievements")
        .update({ meta, earned_at: new Date().toISOString() })
        .eq("id", priorAny.id);
      achievementId = priorAny.id;
      awardedKey = "new_pr";
    } else {
      const { data: ins, error } = await supabase
        .from("achievements")
        .insert({ client_id: clientId, achievement_key: "new_pr", meta })
        .select("id")
        .single();
      if (!error && ins) {
        achievementId = ins.id;
        awardedKey = "new_pr";
      } else if (error && String(error.code) !== "23505") {
        console.error("pr_check_new_pr_insert_failed", error.message);
      }
    }
  }

  // Cohort wins, only if the client has opted in. Read share_cohort_wins
  // + coach_id + preferred_name in one shot.
  let cohortWinId: string | null = null;
  const { data: client } = await supabase
    .from("clients")
    .select("share_cohort_wins, coach_id, preferred_name, name")
    .eq("id", clientId)
    .maybeSingle();

  if (client?.share_cohort_wins) {
    const displayName = (client.preferred_name ?? client.name ?? "An athlete").toString().trim();
    // Title is human readable so the cohort feed is scannable without
    // joining anything. Detail carries the raw numbers.
    const title = `${displayName} hit a PR on ${exercise}`;
    const detail = `${weight} lbs x ${reps} (est. 1RM ${est1RM} lbs)`;

    const { data: win, error: winErr } = await supabase
      .from("cohort_wins")
      .insert({
        client_id: clientId,
        coach_id: client.coach_id ?? null,
        win_kind: "pr",
        title,
        detail,
        achievement_id: achievementId,
      })
      .select("id")
      .single();
    if (!winErr && win) {
      cohortWinId = win.id;
      // Flag the achievement as shared so the client UI can mark it visibly.
      if (achievementId) {
        await supabase
          .from("achievements")
          .update({ shared_to_cohort: true })
          .eq("id", achievementId);
      }
    } else if (winErr) {
      console.error("pr_check_cohort_win_insert_failed", winErr.message);
    }
  }

  await logEvent(supabase, "pr.detected", {
    client_id: clientId,
    props: {
      exercise_name: exercise,
      weight_lbs: weight,
      reps,
      est_1rm: est1RM,
      prior_1rm: prior1RM,
      delta,
      achievement_key: awardedKey,
      cohort_shared: !!cohortWinId,
    },
  });

  return json({
    is_pr: true,
    est_1rm: est1RM,
    prior_1rm: prior1RM,
    delta,
    achievement: awardedKey ? { key: awardedKey, id: achievementId } : null,
    cohort_win_id: cohortWinId,
  }, 200);
});
