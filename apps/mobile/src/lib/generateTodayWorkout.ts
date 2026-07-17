import type { CompletedWorkoutRecord, WorkoutExercise } from "../types";
import { formatExerciseDurationSeconds } from "./fitfo";
import {
  createQuickStartRoutinePreview,
  QUICK_START_WORKOUT_FOCUSES,
  type GeneratedQuickStartWorkout,
  type QuickStartWorkoutType,
} from "./quickStart/workoutGenerator";
import {
  getRecommendedNextSplitKind,
  getWorkoutSplitKind,
  splitKindLabel,
  type WorkoutSplitKind,
} from "./workoutSessionRecommendation";

/** Backward-compatible name for the Quick Start focus type. */
export type TodayWorkoutFocusId = QuickStartWorkoutType;

export const TODAY_WORKOUT_FOCUSES = QUICK_START_WORKOUT_FOCUSES;

export function formatTodayWorkoutSetLabel(exercise: WorkoutExercise): string {
  if (exercise.sets != null && exercise.reps != null) {
    return `${exercise.sets} x ${exercise.reps}`;
  }
  if (exercise.sets != null && exercise.duration_sec != null) {
    return `${exercise.sets} x ${formatExerciseDurationSeconds(exercise.duration_sec)}`;
  }
  if (exercise.sets != null) {
    return `${exercise.sets} sets`;
  }
  return "";
}

export function createTodayWorkoutRoutinePreview(
  workout: GeneratedQuickStartWorkout,
) {
  return createQuickStartRoutinePreview(workout);
}

const SPLIT_TO_TODAY_FOCUS: Record<WorkoutSplitKind, TodayWorkoutFocusId> = {
  push: "push",
  pull: "pull",
  legs: "legs",
  upper: "upper",
  lower: "lower",
  "full body": "full_body",
};

const DEFAULT_TODAY_FOCUS: TodayWorkoutFocusId = "push";

function splitKindToTodayFocus(kind: WorkoutSplitKind): TodayWorkoutFocusId {
  return SPLIT_TO_TODAY_FOCUS[kind];
}

export function recommendTodayWorkoutFocus(
  completedWorkouts: readonly Pick<
    CompletedWorkoutRecord,
    "title" | "workout_plan" | "completed_at"
  >[],
): TodayWorkoutFocusId {
  const sorted = [...completedWorkouts].sort(
    (a, b) =>
      new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime(),
  );
  const last = sorted[0];
  if (!last) {
    return DEFAULT_TODAY_FOCUS;
  }

  const lastKind = getWorkoutSplitKind(last);
  const nextKind = getRecommendedNextSplitKind(lastKind);
  const pick = nextKind ?? lastKind;
  return pick ? splitKindToTodayFocus(pick) : DEFAULT_TODAY_FOCUS;
}

export function recommendTodayWorkoutFocusHint(
  completedWorkouts: readonly Pick<
    CompletedWorkoutRecord,
    "title" | "workout_plan" | "completed_at"
  >[],
  focus: TodayWorkoutFocusId,
): string | null {
  const sorted = [...completedWorkouts].sort(
    (a, b) =>
      new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime(),
  );
  const last = sorted[0];
  if (!last) {
    return null;
  }

  const lastKind = getWorkoutSplitKind(last);
  const nextKind = getRecommendedNextSplitKind(lastKind);
  if (!nextKind || splitKindToTodayFocus(nextKind) !== focus) {
    return null;
  }

  const currentLabel = lastKind ? splitKindLabel(lastKind) : null;
  return currentLabel
    ? `You just did ${currentLabel}. ${splitKindLabel(nextKind)} is up next.`
    : `${splitKindLabel(nextKind)} is a smart follow-up.`;
}
