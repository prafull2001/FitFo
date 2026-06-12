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
  const lookup = new Map<string, LiftLatestSetSnapshot>();
  for (const row of snapshots) {
    lookup.set(`${row.exercise_key}:${row.set_position}`, row);
  }

  for (const exercise of exercises) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (let setIndex = 0; setIndex < exercise.sets.length; setIndex += 1) {
      const set = exercise.sets[setIndex];
      if (!set.completed || set.skipped) {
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
        return true;
      }
    }
  }

  return false;
}

export function buildWorkoutShareStats(
  workout: CompletedWorkoutRecord,
  durationSec: number,
  snapshots: readonly LiftLatestSetSnapshot[] = [],
): WorkoutShareStats {
  const volume = getCompletedWorkoutVolume(workout.exercises);
  const setCount = getCompletedWorkoutSetCount(workout.exercises);
  const topLift = getSessionTopLift(workout.exercises);

  return {
    title: workout.title?.trim() || "Workout complete",
    durationLabel: formatClock(durationSec),
    volumeLabel:
      volume > 0 ? `${Math.round(volume).toLocaleString()} lb` : null,
    setsLabel: `${setCount} ${setCount === 1 ? "set" : "sets"}`,
    topLift,
    hasPersonalRecord: sessionHasNewPersonalRecord(workout.exercises, snapshots),
  };
}
