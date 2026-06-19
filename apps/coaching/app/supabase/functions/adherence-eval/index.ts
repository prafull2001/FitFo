// Edge function: adherence-eval
//
// Runs nightly. For every client cycle whose end_date == today and which has
// not yet been evaluated, applies the free-month rule from program-brief.md § 4.
//
// Outputs:
//   - updates client_cycles.earned_free_month + reason + evaluated_at
//   - writes a row to adherence_evaluations (audit log)
//   - if earned, writes a credit row that the billing layer subscribes to
//
// Schedule via Supabase cron OR external scheduler:
//   0 30 * * * curl -X POST https://<project-ref>.supabase.co/functions/v1/adherence-eval

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCronAuth } from "../_shared/security.js";
import { mapPool } from "../_shared/batch.js";

// --- Free-month rule -------------------------------------------------------
// Mirrors program-brief.md § 4, keep this function in sync with the prose
// rule. Change the rule via `free-month-rule` skill; do not hand-edit.
//
// Default rule:
//   adherent = days_checked_in >= 25
//           && workout_adherence_pct >= 80
//           && review_submitted
//
// Override per coach via env var ADHERENCE_RULE_JSON if needed (rare).

interface Cycle {
  cycle_id: string;
  client_id: string;
  cycle_number: number;
  days_checked_in: number;
  workout_adherence_pct: number;
  review_submitted: boolean;
  programmed_workouts: number;
  end_date: string;
  is_founder: boolean;
}

interface EvaluationResult {
  earned: boolean;
  reason: string;
}

const DEFAULT_RULE = {
  min_checkins: 25,
  min_workout_pct: 80,
  require_review: true,
};

function loadRule() {
  const override = Deno.env.get("ADHERENCE_RULE_JSON");
  if (!override) return DEFAULT_RULE;
  try {
    return { ...DEFAULT_RULE, ...JSON.parse(override) };
  } catch {
    return DEFAULT_RULE;
  }
}

function evaluate(cycle: Cycle, rule = loadRule()): EvaluationResult {
  const checkinsOk = cycle.days_checked_in >= rule.min_checkins;
  const workoutsOk = cycle.workout_adherence_pct >= rule.min_workout_pct;
  const reviewOk = rule.require_review ? cycle.review_submitted : true;

  const earned = checkinsOk && workoutsOk && reviewOk;

  if (earned) return { earned, reason: "earned" };

  const failures: string[] = [];
  if (!checkinsOk) failures.push(`check-ins ${cycle.days_checked_in}/${rule.min_checkins}`);
  if (!workoutsOk) failures.push(`workouts ${cycle.workout_adherence_pct}%/${rule.min_workout_pct}%`);
  if (!reviewOk) failures.push("review not submitted");
  return { earned: false, reason: failures.join("; ") };
}

// --- Handler ---------------------------------------------------------------

Deno.serve(async (req) => {
  // Cron-only, reject anyone without the shared secret.
  const authError = requireCronAuth(req);
  if (authError) return authError;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const today = new Date().toISOString().slice(0, 10);

  // Pull every cycle ending today AND every overdue unevaluated cycle.
  const { data: cycles, error } = await supabase
    .from("client_adherence")
    .select(`
      cycle_id, client_id, cycle_number, days_checked_in,
      workout_adherence_pct, review_submitted, programmed_workouts,
      end_date, earned_free_month
    `)
    .lte("end_date", today)
    .is("earned_free_month", null);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  // Also pull founder flag per client
  const clientIds = [...new Set((cycles ?? []).map((c) => c.client_id))];
  const { data: clientRows } = await supabase
    .from("clients")
    .select("id, is_founder")
    .in("id", clientIds.length ? clientIds : ["00000000-0000-0000-0000-000000000000"]);
  const founderMap = new Map((clientRows ?? []).map((r) => [r.id, r.is_founder]));

  const results: any[] = [];
  const rule = loadRule();
  const ruleVersion = JSON.stringify(rule);

  // Bounded concurrency: each cycle does ~6 sequential round-trips; a serial
  // loop over a backlog of overdue cycles would run long. Cap in-flight at 6.
  await mapPool(cycles ?? [], 6, async (c: any) => {
    const cycle: Cycle = {
      ...c,
      is_founder: !!founderMap.get(c.client_id),
    };

    // Founders earn cycle 1 free if they hit adherence (retroactive rule).
    // For cycle 1 of a founder, evaluate and apply as credit for cycle 2.
    const isFounderCycle1 = cycle.is_founder && cycle.cycle_number === 1;

    const result = evaluate(cycle, rule);

    // 1. Update the cycle row
    await supabase
      .from("client_cycles")
      .update({
        earned_free_month: result.earned,
        earned_free_month_reason: result.reason,
        evaluated_at: new Date().toISOString(),
      })
      .eq("id", cycle.cycle_id);

    // 2. Write audit log
    await supabase.from("adherence_evaluations").insert({
      cycle_id: cycle.cycle_id,
      days_checked_in: cycle.days_checked_in,
      workout_adherence_pct: cycle.workout_adherence_pct,
      review_submitted: cycle.review_submitted,
      earned_free_month: result.earned,
      reason: result.reason,
      rule_version: ruleVersion,
    });

    // Pull client (for billing + status + status-driven cycle continuation)
    const { data: clientRow } = await supabase
      .from("clients")
      .select("coach_id, is_founder, status")
      .eq("id", cycle.client_id)
      .single();
    const coachId = clientRow?.coach_id;
    const { data: coachRow } = coachId
      ? await supabase
          .from("coaches")
          .select("founder_price_cents, steady_price_cents")
          .eq("id", coachId)
          .single()
      : { data: null };
    const priceCents = cycle.is_founder
      ? (coachRow?.founder_price_cents ?? 6700)
      : (coachRow?.steady_price_cents ?? 9700);

    const nextCycleStart = new Date(cycle.end_date);
    nextCycleStart.setUTCDate(nextCycleStart.getUTCDate() + 1);
    const nextCycleEnd = new Date(nextCycleStart);
    nextCycleEnd.setUTCDate(nextCycleEnd.getUTCDate() + 29); // 30-day cycle

    // 3. Issue credit if earned (idempotent via unique (cycle_id, credit_type))
    if (result.earned) {
      await supabase.from("credits").upsert(
        {
          client_id: cycle.client_id,
          cycle_id: cycle.cycle_id,
          credit_type: "free_month",
          amount_cents: priceCents,
          valid_for_cycle_starting: nextCycleStart.toISOString().slice(0, 10),
          issued_reason: isFounderCycle1
            ? "earned_via_adherence_founder_retroactive"
            : "earned_via_adherence",
        },
        { onConflict: "cycle_id,credit_type" }
      );
    }

    // 4. Create the next cycle if the client is still active and we don't
    //    already have one. Idempotent via unique (client_id, cycle_number).
    let nextCycleCreated = false;
    if (clientRow?.status === "active") {
      const { data: existingNext } = await supabase
        .from("client_cycles")
        .select("id")
        .eq("client_id", cycle.client_id)
        .eq("cycle_number", cycle.cycle_number + 1)
        .maybeSingle();

      if (!existingNext) {
        // Carry the active program forward so the new cycle is never program-less
        // (a null program_id strands the client on "your program is being prepared"
        // and an empty calendar). Prefer the ending cycle's program; fall back to
        // the client's current active program.
        const { data: endingCycle } = await supabase
          .from("client_cycles").select("program_id").eq("id", cycle.cycle_id).maybeSingle();
        let carryProgramId: string | null = endingCycle?.program_id ?? null;
        if (!carryProgramId) {
          const { data: activeProg } = await supabase
            .from("programs").select("id")
            .eq("client_id", cycle.client_id).eq("is_template", false).eq("status", "active")
            .order("assigned_at", { ascending: false }).limit(1).maybeSingle();
          carryProgramId = activeProg?.id ?? null;
        }
        const { error: nextErr } = await supabase
          .from("client_cycles")
          .insert({
            client_id: cycle.client_id,
            cycle_number: cycle.cycle_number + 1,
            start_date: nextCycleStart.toISOString().slice(0, 10),
            end_date: nextCycleEnd.toISOString().slice(0, 10),
            programmed_workouts: cycle.programmed_workouts, // carry forward; design-program may evolve later
            program_id: carryProgramId,
            program_brief_version: ruleVersion,
          });
        if (!nextErr) nextCycleCreated = true;
      }
    }

    results.push({
      cycle_id: cycle.cycle_id,
      client_id: cycle.client_id,
      earned: result.earned,
      reason: result.reason,
      next_cycle_created: nextCycleCreated,
    });
  });

  return new Response(
    JSON.stringify({ evaluated: results.length, results }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
});
