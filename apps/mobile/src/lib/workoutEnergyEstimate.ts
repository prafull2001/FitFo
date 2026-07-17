import { estimateStrengthWorkoutCaloriesKcal } from "./appleHealthWorkout";
import type { ActiveExercisePreview } from "../types";
import { getCompletedWorkoutVolume } from "./fitfo";

export type GymEffectLevel = "light" | "moderate" | "strong";

export interface WorkoutEnergySummary {
  activeCaloriesKcal: number;
  afterburnCaloriesKcal: number;
  totalEffectKcal: number;
  gymEffectLevel: GymEffectLevel;
  gymEffectLabel: string;
  gymEffectDetail: string;
}

export function countCompletedSets(exercises: readonly ActiveExercisePreview[]): number {
  let total = 0;
  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      if (set.completed && !set.skipped) {
        total += 1;
      }
    }
  }
  return total;
}

/**
 * Estimate active calories during the session (MET + volume boost) and an
 * afterburn band for the post-workout "gym effect".
 */
export function buildWorkoutEnergySummary(input: {
  activeDurationSeconds: number;
  bodyWeightLbs?: number | null;
  exercises?: readonly ActiveExercisePreview[];
  /** Kcal actually measured by a device (Apple Watch); overrides the estimate. */
  measuredActiveCaloriesKcal?: number | null;
}): WorkoutEnergySummary | null {
  const measured = input.measuredActiveCaloriesKcal;
  let activeCaloriesKcal: number;
  if (measured != null && Number.isFinite(measured) && measured > 0) {
    activeCaloriesKcal = Math.max(1, Math.round(measured));
  } else {
    const baseActive = estimateStrengthWorkoutCaloriesKcal(
      input.activeDurationSeconds,
      input.bodyWeightLbs,
    );
    if (baseActive == null) {
      return null;
    }

    const volumeLbs = input.exercises ? getCompletedWorkoutVolume([...input.exercises]) : 0;
    const completedSets = input.exercises ? countCompletedSets(input.exercises) : 0;

    const volumeBoost =
      volumeLbs > 0 ? Math.min(0.28, volumeLbs / 45_000) : completedSets > 0 ? 0.04 : 0;
    activeCaloriesKcal = Math.max(1, Math.round(baseActive * (1 + volumeBoost)));
  }

  const intensityFactor =
    activeCaloriesKcal >= 420 ? 0.12 : activeCaloriesKcal >= 260 ? 0.1 : activeCaloriesKcal >= 140 ? 0.08 : 0.06;
  const afterburnCaloriesKcal = Math.max(
    1,
    Math.round(activeCaloriesKcal * intensityFactor),
  );
  const totalEffectKcal = activeCaloriesKcal + afterburnCaloriesKcal;

  const gymEffectLevel: GymEffectLevel =
    totalEffectKcal >= 460 ? "strong" : totalEffectKcal >= 290 ? "moderate" : "light";

  const gymEffectLabel =
    gymEffectLevel === "strong"
      ? "Strong gym effect"
      : gymEffectLevel === "moderate"
        ? "Moderate gym effect"
        : "Light metabolic boost";

  return {
    activeCaloriesKcal,
    afterburnCaloriesKcal,
    totalEffectKcal,
    gymEffectLevel,
    gymEffectLabel,
    gymEffectDetail: `~${afterburnCaloriesKcal} cal estimated over the next 12 hours`,
  };
}

export function energySummaryFromStoredCalories(
  calories: number | null | undefined,
): WorkoutEnergySummary | null {
  if (calories == null || !Number.isFinite(calories) || calories <= 0) {
    return null;
  }
  const activeCaloriesKcal = Math.round(calories);
  const intensityFactor =
    activeCaloriesKcal >= 420 ? 0.12 : activeCaloriesKcal >= 260 ? 0.1 : activeCaloriesKcal >= 140 ? 0.08 : 0.06;
  const afterburnCaloriesKcal = Math.max(1, Math.round(activeCaloriesKcal * intensityFactor));
  const totalEffectKcal = activeCaloriesKcal + afterburnCaloriesKcal;
  const gymEffectLevel: GymEffectLevel =
    totalEffectKcal >= 460 ? "strong" : totalEffectKcal >= 290 ? "moderate" : "light";

  return {
    activeCaloriesKcal,
    afterburnCaloriesKcal,
    totalEffectKcal,
    gymEffectLevel,
    gymEffectLabel:
      gymEffectLevel === "strong"
        ? "Strong gym effect"
        : gymEffectLevel === "moderate"
          ? "Moderate gym effect"
          : "Light metabolic boost",
    gymEffectDetail: `~${afterburnCaloriesKcal} cal estimated over the next 12 hours`,
  };
}

export function getSessionActiveDurationSeconds(
  session: {
    startedAt: number;
    workoutPausedAccumulatorMs?: number;
    workoutPausedAtWallMs?: number | null;
  },
  endedAtMs = Date.now(),
): number {
  const pausedMs =
    (session.workoutPausedAccumulatorMs ?? 0) +
    (session.workoutPausedAtWallMs != null
      ? Math.max(0, endedAtMs - session.workoutPausedAtWallMs)
      : 0);
  const elapsedSec = Math.max(0, Math.round((endedAtMs - session.startedAt) / 1000));
  return Math.max(0, elapsedSec - Math.round(pausedMs / 1000));
}
