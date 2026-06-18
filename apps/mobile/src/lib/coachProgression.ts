import type { WorkoutContext, WorkoutExerciseContext, WorkoutLoggedSetContext } from "./chat";
import type { CoachSetRecommendationIntent } from "./coachSetRecommendationIntent";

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

export function recommendNextWorkingSet(input: {
  lastSet: ParsedWorkingSet;
  previousSet?: ParsedWorkingSet | null;
  targetReps?: number | null;
  exerciseName: string;
  nextSetNumber: number;
}): NextSetRecommendation {
  const { lastSet, targetReps, exerciseName, nextSetNumber } = input;
  const unit = lastSet.weightUnit;
  const increment = getWeightIncrement(exerciseName, unit);
  const rir = lastSet.rir ?? 2;
  const repCap = targetReps ?? lastSet.reps;

  let nextWeight = lastSet.weight;
  let nextReps = lastSet.reps;
  let rationale = "Repeat the same weight and reps.";

  if (rir <= 0) {
    nextReps = Math.max(1, lastSet.reps - 1);
    rationale = "Last set was to failure, keep weight and drop a rep.";
  } else if (rir === 1) {
    nextReps = lastSet.reps;
    rationale = "You were close to failure, repeat the same weight and reps.";
  } else if (rir >= 3 && lastSet.reps < repCap) {
    nextWeight = lastSet.weight;
    nextReps = Math.min(lastSet.reps + 1, repCap);
    rationale = "You had reps in reserve, add one rep at the same weight.";
  } else if (rir >= 3 && lastSet.reps >= repCap) {
    nextWeight = roundWorkingWeight(lastSet.weight + increment, unit);
    nextReps = lastSet.reps;
    rationale = "You had reps in reserve, add weight and keep reps the same.";
  } else if (nextSetNumber >= 3 && rir >= 2) {
    nextWeight = roundWorkingWeight(lastSet.weight + increment, unit);
    nextReps = lastSet.reps;
    rationale = "Later set with room left, add weight and hold reps steady.";
  } else {
    nextWeight = lastSet.weight;
    nextReps = lastSet.reps;
    rationale = "Solid working set, repeat the same weight and reps.";
  }

  if (nextWeight > lastSet.weight && nextReps > lastSet.reps) {
    nextReps = lastSet.reps;
    rationale = "Add weight only, keep reps the same as your last set.";
  }

  return {
    weight: nextWeight,
    reps: nextReps,
    weightUnit: unit,
    rationale,
  };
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

  const lastSet = completedSets.at(-1);
  if (!lastSet) {
    return null;
  }

  const previousSet = completedSets.length > 1 ? completedSets.at(-2) : null;
  const targetReps = parseTargetReps(workout.current_set_target_summary, focusExercise);
  const nextSetNumber = workout.current_set_number ?? 1;

  const recommendation = recommendNextWorkingSet({
    lastSet,
    previousSet,
    targetReps,
    exerciseName: workout.current_exercise_name ?? focusExercise?.name ?? "Exercise",
    nextSetNumber,
  });

  return formatCoachSetRecommendation(recommendation);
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
  const lastSet = completedSets.at(-1);
  if (!lastSet || !workout.has_pending_set_on_focus_exercise) {
    return null;
  }

  const recommendation = recommendNextWorkingSet({
    lastSet,
    previousSet: completedSets.length > 1 ? completedSets.at(-2) : null,
    targetReps: parseTargetReps(workout.current_set_target_summary, focusExercise),
    exerciseName: workout.current_exercise_name ?? focusExercise?.name ?? "Exercise",
    nextSetNumber: workout.current_set_number ?? 1,
  });

  return `${formatWeight(recommendation.weight, recommendation.weightUnit)} x ${recommendation.reps} reps`;
}
