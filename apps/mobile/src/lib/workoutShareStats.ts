import {
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
  normalizeExerciseKeyForLiftHistory,
} from "./fitfo";
import { formatClock } from "../components/workout/workoutUtils";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

export interface SessionTopLift {
  exerciseName: string;
  weightLbs: number;
  reps: number;
  label: string;
}

export interface WorkoutShareStats {
  title: string;
  durationLabel: string;
  volumeLabel: string | null;
  setsLabel: string;
  topLift: SessionTopLift | null;
  hasPersonalRecord: boolean;
  prCount: number;
  caloriesLabel: string | null;
}

export type StickerStatKey = "volume" | "duration" | "sets" | "prs" | "calories";

export interface StickerStatOption {
  key: StickerStatKey;
  value: string;
  label: string;
  available: boolean;
}

function parseLoggedNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function toWeightLbs(weight: number, unit: "lb" | "kg" | null | undefined): number {
  return unit === "kg" ? weight * 2.20462 : weight;
}

export function getSessionTopLift(
  exercises: ActiveExercisePreview[],
): SessionTopLift | null {
  let best: SessionTopLift | null = null;

  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      if (!set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const reps = parseLoggedNumber(set.loggedReps);
      if (weight == null || reps == null || weight <= 0 || reps <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      if (!best || weightLbs > best.weightLbs) {
        const unit = set.weightUnit ?? "lb";
        const displayWeight =
          unit === "kg" ? Math.round(weight * 10) / 10 : Math.round(weight);
        best = {
          exerciseName: exercise.name,
          weightLbs,
          reps: Math.round(reps),
          label: `${displayWeight} ${unit} × ${Math.round(reps)}`,
        };
      }
    }
  }

  return best;
}

export function sessionHasNewPersonalRecord(
  exercises: ActiveExercisePreview[],
  snapshots: readonly LiftLatestSetSnapshot[],
): boolean {
  return sessionPersonalRecordCount(exercises, snapshots) > 0;
}

export function sessionPersonalRecordCount(
  exercises: ActiveExercisePreview[],
  snapshots: readonly LiftLatestSetSnapshot[],
): number {
  const lookup = new Map<string, LiftLatestSetSnapshot>();
  for (const row of snapshots) {
    lookup.set(`${row.exercise_key}:${row.set_position}`, row);
  }

  let count = 0;
  for (const exercise of exercises) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    let exerciseHasPR = false;
    for (let setIndex = 0; setIndex < exercise.sets.length; setIndex += 1) {
      const set = exercise.sets[setIndex];
      if (!set || !set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      if (weight == null || weight <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      const snapshot = lookup.get(`${exerciseKey}:${setIndex + 1}`);
      const previousRecord = snapshot?.personal_record_weight_lbs ?? 0;
      if (weightLbs > previousRecord) {
        exerciseHasPR = true;
        break;
      }
    }

    if (exerciseHasPR) {
      count += 1;
    }
  }

  return count;
}

export function getStickerStatOptions(stats: WorkoutShareStats): StickerStatOption[] {
  return [
    {
      key: "volume",
      value: stats.volumeLabel ?? "",
      label: "volume lifted",
      available: stats.volumeLabel != null,
    },
    {
      key: "duration",
      value: stats.durationLabel,
      label: "duration",
      available: true,
    },
    {
      key: "calories",
      value: stats.caloriesLabel ?? "",
      label: "calories",
      available: stats.caloriesLabel != null,
    },
    {
      key: "prs",
      value: stats.prCount > 0
        ? `${stats.prCount} PR${stats.prCount !== 1 ? "s" : ""}`
        : "",
      label: "PRs hit",
      available: stats.prCount > 0,
    },
    {
      key: "sets",
      value: stats.setsLabel,
      label: "sets completed",
      available: true,
    },
  ];
}

export function getDefaultStickerStatKey(stats: WorkoutShareStats): StickerStatKey {
  if (stats.volumeLabel) return "volume";
  if (stats.prCount > 0) return "prs";
  return "sets";
}

export function getStickerStatDisplay(
  stats: WorkoutShareStats,
  key: StickerStatKey,
): { value: string; label: string } {
  const option = getStickerStatOptions(stats).find((o) => o.key === key);
  if (option?.available) {
    return { value: option.value, label: option.label };
  }
  return { value: stats.setsLabel, label: "sets completed" };
}

export function buildWorkoutShareStats(
  workout: CompletedWorkoutRecord,
  durationSec: number,
  snapshots: readonly LiftLatestSetSnapshot[] = [],
): WorkoutShareStats {
  const volume = getCompletedWorkoutVolume(workout.exercises);
  const setCount = getCompletedWorkoutSetCount(workout.exercises);
  const topLift = getSessionTopLift(workout.exercises);
  const prCount = sessionPersonalRecordCount(workout.exercises, snapshots);

  return {
    title: workout.title?.trim() || "Workout complete",
    durationLabel: formatClock(durationSec),
    volumeLabel:
      volume > 0 ? `${Math.round(volume).toLocaleString()} lb` : null,
    setsLabel: `${setCount} ${setCount === 1 ? "set" : "sets"}`,
    topLift,
    hasPersonalRecord: prCount > 0,
    prCount,
    caloriesLabel:
      workout.calories != null && workout.calories > 0
        ? `${Math.round(workout.calories)} cal`
        : null,
  };
}
