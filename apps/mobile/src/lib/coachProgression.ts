import type { WorkoutContext, WorkoutExerciseContext, WorkoutLoggedSetContext } from "./chat";
import type { CoachSetRecommendationIntent } from "./coachSetRecommendationIntent";
import { inferSuggestedSetCategory, type SuggestedSetCategory } from "./suggestedNextSet";

export type ProgressionWeightUnit = "lb" | "kg";

export type ParsedWorkingSet = {
  weight: number;
  reps: number;
  rir: number | null;
  weightUnit: ProgressionWeightUnit;
};

export type NextSetRecommendation = {
  weight: number;
  reps: number;
  weightUnit: ProgressionWeightUnit;
  rationale: string;
};

const ISOLATION_PATTERN =
  /\b(curl|raise|fly|crossover|pushdown|kickback|extension|lateral|front raise|rear delt|skull crusher|tricep|bicep|hamstring curl|leg curl|leg extension|calf)\b/i;

type FatigueTrend = "fresh" | "slight" | "heavy";

function parsePositiveNumber(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseRir(value: string | null | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function getWeightIncrement(
  exerciseName: string,
  unit: ProgressionWeightUnit,
): number {
  const isolation = ISOLATION_PATTERN.test(exerciseName);
  if (unit === "kg") {
    return isolation ? 1.25 : 2.5;
  }
  return isolation ? 2.5 : 5;
}

export function roundWorkingWeight(
  weight: number,
  unit: ProgressionWeightUnit,
): number {
  const step = unit === "kg" ? 0.25 : 1;
  const rounded = Math.round(weight / step) * step;
  return Number(rounded.toFixed(unit === "kg" ? 2 : 0));
}

function classifyExercise(
  exerciseName: string,
  targetReps?: number | null,
): SuggestedSetCategory {
  return inferSuggestedSetCategory({
    exerciseName,
    targetReps,
  });
}

function isCompoundKind(kind: SuggestedSetCategory): boolean {
  return kind === "compound" || kind === "strength";
}

function dropLoad(
  weight: number,
  unit: ProgressionWeightUnit,
  increment: number,
  options?: { percent?: number; steps?: number },
): number {
  const percent = options?.percent ?? 0.05;
  const steps = options?.steps ?? 1;
  const byPercent = roundWorkingWeight(weight * (1 - percent), unit);
  const byIncrement = roundWorkingWeight(
    Math.max(increment, weight - increment * steps),
    unit,
  );
  return Math.min(byPercent, byIncrement);
}

function fatigueTrend(
  previousSet: ParsedWorkingSet | null | undefined,
  lastSet: ParsedWorkingSet,
): FatigueTrend {
  if (!previousSet) {
    return "fresh";
  }

  const repDrop = previousSet.reps - lastSet.reps;
  const prevRir = previousSet.rir ?? 2;
  const lastRir = lastSet.rir ?? 2;
  const rirDrop = prevRir - lastRir;

  if (repDrop >= 2 || (repDrop >= 1 && lastRir <= 1) || (rirDrop >= 2 && lastRir <= 1)) {
    return "heavy";
  }
  if (repDrop >= 1 || rirDrop >= 1) {
    return "slight";
  }
  return "fresh";
}

function clampReps(reps: number, floor = 1): number {
  return Math.max(floor, Math.round(reps));
}

function finalizeRecommendation(
  lastSet: ParsedWorkingSet,
  nextWeight: number,
  nextReps: number,
  rationale: string,
): NextSetRecommendation {
  let weight = nextWeight;
  let reps = clampReps(nextReps);
  let note = rationale;

  if (weight > lastSet.weight && reps > lastSet.reps) {
    reps = lastSet.reps;
    note = "Add load only, keep reps the same as your last set.";
  }

  return {
    weight,
    reps,
    weightUnit: lastSet.weightUnit,
    rationale: note,
  };
}

export function recommendNextWorkingSet(input: {
  lastSet: ParsedWorkingSet;
  previousSet?: ParsedWorkingSet | null;
  targetReps?: number | null;
  exerciseName: string;
  nextSetNumber: number;
  totalSets?: number | null;
}): NextSetRecommendation {
  const {
    lastSet,
    previousSet,
    targetReps,
    exerciseName,
    nextSetNumber,
    totalSets,
  } = input;
  const unit = lastSet.weightUnit;
  const increment = getWeightIncrement(exerciseName, unit);
  const kind = classifyExercise(exerciseName, targetReps ?? lastSet.reps);
  const compound = isCompoundKind(kind);
  const rir = lastSet.rir ?? 2;
  const repCap = targetReps ?? lastSet.reps;
  const belowTarget = lastSet.reps < repCap;
  const atTarget = lastSet.reps >= repCap;
  const trend = fatigueTrend(previousSet, lastSet);
  const lateInExercise =
    nextSetNumber >= 3 || (totalSets != null && nextSetNumber >= totalSets);
  const finalSet =
    totalSets != null && nextSetNumber >= totalSets;

  // ── Failure / near failure ─────────────────────────────────────────────
  if (rir <= 0) {
    if (compound && (lateInExercise || trend === "heavy")) {
      return finalizeRecommendation(
        lastSet,
        dropLoad(lastSet.weight, unit, increment, {
          percent: kind === "strength" ? 0.07 : 0.05,
          steps: 2,
        }),
        lastSet.reps,
        trend === "heavy"
          ? "You hit failure after reps already dropped, trim load and match your last rep count."
          : "Backoff set: drop load ~5% so you can finish the exercise clean.",
      );
    }
    if (kind === "strength" && lastSet.reps <= 5) {
      return finalizeRecommendation(
        lastSet,
        dropLoad(lastSet.weight, unit, increment, { percent: 0.05 }),
        lastSet.reps,
        "Heavy low-rep miss, take ~5% off and run the same reps.",
      );
    }
    if (kind === "isolation" && lastSet.reps >= 10) {
      return finalizeRecommendation(
        lastSet,
        lastSet.weight,
        lastSet.reps - 2,
        "Isolation grind to failure, hold weight and drop 2 reps.",
      );
    }
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      lastSet.reps - 1,
      "You hit failure, keep weight and shave one rep.",
    );
  }

  if (rir === 1) {
    if (trend !== "fresh" || lateInExercise) {
      return finalizeRecommendation(
        lastSet,
        dropLoad(lastSet.weight, unit, increment, { steps: 1 }),
        lastSet.reps,
        "You were close to failure and fatigue is building, trim load slightly and hold reps.",
      );
    }
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      lastSet.reps,
      "Close to failure but still sharp, run the same load once more.",
    );
  }

  // ── High RIR: push progress ──────────────────────────────────────────
  if (rir >= 3 && belowTarget) {
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      Math.min(lastSet.reps + 1, repCap),
      "Plenty left in the tank and below target, add one rep at the same weight.",
    );
  }

  if (rir >= 3 && atTarget) {
    return finalizeRecommendation(
      lastSet,
      roundWorkingWeight(lastSet.weight + increment, unit),
      lastSet.reps,
      "You hit target with room to spare, bump weight and keep reps.",
    );
  }

  // ── RIR 2: context-dependent (not always repeat) ─────────────────────
  if (trend === "heavy") {
    return finalizeRecommendation(
      lastSet,
      dropLoad(lastSet.weight, unit, increment, { steps: 1 }),
      lastSet.reps,
      "Reps or RIR slipped from your last set, small load trim to stay quality.",
    );
  }

  if (belowTarget) {
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      Math.min(lastSet.reps + 1, repCap),
      "Still building toward target reps, add one rep before touching weight.",
    );
  }

  if (
    compound &&
    lateInExercise &&
    previousSet &&
    (previousSet.rir ?? 0) >= 3 &&
    previousSet.reps <= lastSet.reps
  ) {
    return finalizeRecommendation(
      lastSet,
      roundWorkingWeight(lastSet.weight + increment, unit),
      lastSet.reps,
      "First sets were easy and you held form, try a small jump on this later set.",
    );
  }

  if (
    trend === "slight" &&
    lateInExercise &&
    compound &&
    previousSet &&
    previousSet.reps > lastSet.reps
  ) {
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      Math.max(1, lastSet.reps - 1),
      "Fatigue is creeping in, hold weight and aim for one fewer rep.",
    );
  }

  if (finalSet && rir >= 2) {
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      lastSet.reps,
      "Last set of the lift, match what you just hit and finish strong.",
    );
  }

  if (nextSetNumber <= 2 && trend === "fresh") {
    return finalizeRecommendation(
      lastSet,
      lastSet.weight,
      lastSet.reps,
      "Good opener, repeat the same load to groove the pattern.",
    );
  }

  return finalizeRecommendation(
    lastSet,
    lastSet.weight,
    lastSet.reps,
    "Solid set with ~2 RIR left, repeat and focus on the same quality.",
  );
}

export function formatWeight(
  weight: number,
  unit: ProgressionWeightUnit,
): string {
  const rounded =
    unit === "kg"
      ? Number(weight.toFixed(2)).toString()
      : String(Math.round(weight));
  return `${rounded} ${unit}`;
}

export function formatCoachSetRecommendation(
  recommendation: NextSetRecommendation,
): string {
  const weightLabel = formatWeight(
    recommendation.weight,
    recommendation.weightUnit,
  );
  return `**${weightLabel}** for **${recommendation.reps} reps**. ${recommendation.rationale}`;
}

function progressionInputFromWorkout(
  workout: Pick<
    WorkoutContext,
    | "current_exercise_index"
    | "current_exercise_name"
    | "current_set_number"
    | "current_set_target_summary"
    | "exercises"
  >,
  focusExercise: WorkoutExerciseContext | null,
  completedSets: ParsedWorkingSet[],
) {
  const lastSet = completedSets.at(-1);
  if (!lastSet) {
    return null;
  }

  return {
    lastSet,
    previousSet: completedSets.length > 1 ? completedSets.at(-2) : null,
    targetReps: parseTargetReps(workout.current_set_target_summary, focusExercise),
    exerciseName: workout.current_exercise_name ?? focusExercise?.name ?? "Exercise",
    nextSetNumber: workout.current_set_number ?? 1,
    totalSets: focusExercise?.sets ?? null,
  };
}

export function buildDeterministicSetRecommendation(
  workout: WorkoutContext,
  intent: CoachSetRecommendationIntent,
): string | null {
  if (intent.kind === "none") {
    return null;
  }

  const focusExercise = getFocusExercise(workout);
  const fallbackUnit: ProgressionWeightUnit = "lb";
  const completedSets = getCompletedSetsForExercise(focusExercise, fallbackUnit);

  if (intent.kind === "exercise_transition") {
    const targetReps = parseTargetReps(workout.current_set_target_summary, focusExercise);
    if (!targetReps) {
      return `Start **${intent.nextExercise}** with a weight you can hit for the prescribed reps with about **2 RIR**.`;
    }
    return `Start **${intent.nextExercise}** at **${targetReps} reps** with a weight that leaves about **2 RIR** after ${intent.completedExercise}.`;
  }

  const input = progressionInputFromWorkout(workout, focusExercise, completedSets);
  if (!input) {
    return null;
  }

  return formatCoachSetRecommendation(recommendNextWorkingSet(input));
}

export function buildSuggestedNextSetSummary(
  workout: Pick<
    WorkoutContext,
    | "current_exercise_index"
    | "current_exercise_name"
    | "current_set_number"
    | "current_set_target_summary"
    | "has_pending_set_on_focus_exercise"
    | "exercises"
  >,
): string | null {
  const focusExercise = getFocusExercise(workout);
  const completedSets = getCompletedSetsForExercise(focusExercise, "lb");
  if (!workout.has_pending_set_on_focus_exercise) {
    return null;
  }

  const input = progressionInputFromWorkout(workout, focusExercise, completedSets);
  if (!input) {
    return null;
  }

  const recommendation = recommendNextWorkingSet(input);
  return `${formatWeight(recommendation.weight, recommendation.weightUnit)} x ${recommendation.reps} reps`;
}

function toParsedWorkingSet(
  set: WorkoutLoggedSetContext,
  fallbackUnit: ProgressionWeightUnit,
): ParsedWorkingSet | null {
  const weight = parsePositiveNumber(set.weight);
  const reps = parsePositiveNumber(set.reps);
  if (weight == null || reps == null) {
    return null;
  }

  return {
    weight,
    reps: Math.round(reps),
    rir: parseRir(set.rir),
    weightUnit: set.weight_unit ?? fallbackUnit,
  };
}

function getFocusExercise(
  workout: Pick<WorkoutContext, "current_exercise_index" | "exercises">,
): WorkoutExerciseContext | null {
  if (!workout.current_exercise_index || !workout.exercises?.length) {
    return null;
  }
  return workout.exercises[workout.current_exercise_index - 1] ?? null;
}

function getCompletedSetsForExercise(
  exercise: WorkoutExerciseContext | null,
  fallbackUnit: ProgressionWeightUnit,
): ParsedWorkingSet[] {
  if (!exercise?.logged_sets?.length) {
    return [];
  }

  return exercise.logged_sets
    .filter((set) => set.completed && !set.skipped)
    .map((set) => toParsedWorkingSet(set, fallbackUnit))
    .filter((set): set is ParsedWorkingSet => set != null);
}

function parseTargetReps(
  targetSummary: string | null | undefined,
  exercise: WorkoutExerciseContext | null,
): number | null {
  const fromExercise = exercise?.reps;
  if (typeof fromExercise === "number" && fromExercise > 0) {
    return Math.round(fromExercise);
  }

  const match = targetSummary?.match(/(\d+)\s+reps/i);
  if (!match) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
