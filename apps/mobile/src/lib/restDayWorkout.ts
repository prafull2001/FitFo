import type { CompletedWorkoutRecord } from "../types";

const NON_WORKOUT_TYPES = new Set(["rest_day", "admin_streak_restore", "streak_freeze"]);
const NON_WORKOUT_TAGS = new Set(["rest_day", "admin_streak_restore", "streak_freeze"]);

export function isRestDayWorkout(workout: CompletedWorkoutRecord): boolean {
  if ((workout.tags ?? []).includes("rest_day")) return true;
  return workout.workout_plan?.workout_type === "rest_day";
}

export function isRealCompletedWorkout(workout: CompletedWorkoutRecord): boolean {
  const tags = workout.tags ?? [];
  if (tags.some((t) => NON_WORKOUT_TAGS.has(t))) return false;
  const wtype = workout.workout_plan?.workout_type;
  if (wtype && NON_WORKOUT_TYPES.has(wtype)) return false;
  return true;
}

export function shouldShowLogRestDayButton(args: {
  isViewingToday: boolean;
  /** Kept for callers; no longer required (rest day can start or continue a streak). */
  streakDays?: number;
  hasCompletedToday: boolean;
  hasActiveWorkout: boolean;
}): boolean {
  return (
    args.isViewingToday &&
    !args.hasCompletedToday &&
    !args.hasActiveWorkout
  );
}
