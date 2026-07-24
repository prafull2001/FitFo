import {
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
  normalizeExerciseKeyForLiftHistory,
  formatExerciseDurationSeconds,
  isTimedWorkoutSet,
} from "./fitfo";
import { cardioShareDistanceLabel } from "./cardio/cardioCompletedWorkout";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

export interface SessionTopLift {
  id: string;
  exerciseName: string;
  weightLbs: number;
  reps: number;
  label: string;
}

export interface SessionHighlightSet {
  id: string;
  exerciseName: string;
  valueLabel: string;
  isPersonalRecord: boolean;
  weightLbs: number;
  reps: number;
}

export interface WorkoutShareStats {
  title: string;
  durationLabel: string;
  volumeLabel: string | null;
  setsLabel: string;
  topLift: SessionTopLift | null;
  highlightSets: SessionHighlightSet[];
  hasPersonalRecord: boolean;
  prCount: number;
  caloriesLabel: string | null;
  avgHeartRateLabel?: string | null;
}

function parseLoggedNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function toWeightLbs(weight: number, unit: "lb" | "kg" | null | undefined): number {
  return unit === "kg" ? weight * 2.20462 : weight;
}

function formatLoggedWeight(weight: number, unit: "lb" | "kg" | null | undefined): string {
  const safeUnit = unit ?? "lb";
  const displayWeight =
    safeUnit === "kg" ? Math.round(weight * 10) / 10 : Math.round(weight);
  return `${displayWeight} ${safeUnit}`;
}

function formatCompactDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}min` : `${hours}h`;
  }
  return `${Math.max(1, minutes)}min`;
}

function buildSnapshotLookup(
  snapshots: readonly LiftLatestSetSnapshot[],
): Map<string, LiftLatestSetSnapshot> {
  const lookup = new Map<string, LiftLatestSetSnapshot>();
  for (const row of snapshots) {
    lookup.set(`${row.exercise_key}:${row.set_position}`, row);
  }
  return lookup;
}

function setBeatsPreviousRecord(
  weightLbs: number,
  exerciseKey: string,
  setPosition: number,
  lookup: Map<string, LiftLatestSetSnapshot>,
): boolean {
  const snapshot = lookup.get(`${exerciseKey}:${setPosition}`);
  const previousRecord = snapshot?.personal_record_weight_lbs ?? 0;
  return weightLbs > previousRecord;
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
        best = {
          id: `${exercise.id}:${set.id}`,
          exerciseName: exercise.name,
          weightLbs,
          reps: Math.round(reps),
          label: `${formatLoggedWeight(weight, set.weightUnit)} × ${Math.round(reps)}`,
        };
      }
    }
  }

  return best;
}

export function getSessionHighlightSets(
  exercises: ActiveExercisePreview[],
  snapshots: readonly LiftLatestSetSnapshot[] = [],
): SessionHighlightSet[] {
  const lookup = buildSnapshotLookup(snapshots);
  const highlights: SessionHighlightSet[] = [];

  for (const exercise of exercises) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    let bestForExercise:
      | (SessionHighlightSet & { score: number })
      | null = null;

    for (let setIndex = 0; setIndex < exercise.sets.length; setIndex += 1) {
      const set = exercise.sets[setIndex];
      if (!set || !set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const loggedReps = parseLoggedNumber(set.loggedReps);
      const isTimed = isTimedWorkoutSet(set);

      if (isTimed) {
        const seconds = loggedReps ?? set.targetDurationSec ?? 0;
        if (seconds <= 0) {
          continue;
        }
        const valueLabel = formatExerciseDurationSeconds(seconds);
        const candidate = {
          id: `${exercise.id}:${set.id}`,
          exerciseName: exercise.name,
          valueLabel,
          isPersonalRecord: false,
          weightLbs: 0,
          reps: Math.round(seconds),
          score: Math.round(seconds),
        };
        if (!bestForExercise || candidate.score > bestForExercise.score) {
          bestForExercise = candidate;
        }
        continue;
      }

      const reps = loggedReps ?? set.targetReps ?? 0;
      const hasWeight = weight != null && weight > 0;
      const hasReps = reps > 0;

      const weightLbs = hasWeight ? toWeightLbs(weight as number, set.weightUnit) : 0;
      const roundedReps = Math.round(reps);
      const isPersonalRecord = exerciseKey
        ? hasWeight && setBeatsPreviousRecord(weightLbs, exerciseKey, setIndex + 1, lookup)
        : false;
      const valueLabel = hasWeight && hasReps
        ? `${formatLoggedWeight(weight as number, set.weightUnit)} × ${roundedReps}`
        : hasReps
          ? `${roundedReps} reps`
          : set.label?.trim() || `Set ${setIndex + 1}`;
      const displayValue = hasWeight || hasReps
        ? valueLabel
        : set.label?.trim() || `Set ${setIndex + 1}`;
      const candidate = {
        id: `${exercise.id}:${set.id}`,
        exerciseName: exercise.name,
        valueLabel: `${displayValue}${
          isPersonalRecord ? " · PR" : ""
        }`,
        isPersonalRecord,
        weightLbs,
        reps: roundedReps,
        score: weightLbs * 1000 + roundedReps,
      };

      if (!bestForExercise || candidate.score > bestForExercise.score) {
        bestForExercise = candidate;
      }
    }

    if (bestForExercise) {
      const { score: _score, ...highlight } = bestForExercise;
      highlights.push(highlight);
    }
  }

  return highlights.slice(0, 6);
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
  const lookup = buildSnapshotLookup(snapshots);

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
      if (setBeatsPreviousRecord(weightLbs, exerciseKey, setIndex + 1, lookup)) {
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

function buildPriorMaxWeightByExercise(
  priorWorkouts: readonly CompletedWorkoutRecord[],
): Map<string, number> {
  const maxWeightByExercise = new Map<string, number>();

  for (const workout of priorWorkouts) {
    for (const exercise of workout.exercises ?? []) {
      const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
      if (!exerciseKey) {
        continue;
      }

      for (const set of exercise.sets ?? []) {
        if (!set.completed || set.skipped) {
          continue;
        }

        const weight = parseLoggedNumber(set.loggedWeight);
        if (weight == null || weight <= 0) {
          continue;
        }

        const weightLbs = toWeightLbs(weight, set.weightUnit);
        maxWeightByExercise.set(
          exerciseKey,
          Math.max(maxWeightByExercise.get(exerciseKey) ?? 0, weightLbs),
        );
      }
    }
  }

  return maxWeightByExercise;
}

/** Count weight PRs using only workouts completed before the session being viewed. */
export function sessionPersonalRecordCountFromPriorWorkouts(
  exercises: ActiveExercisePreview[],
  priorWorkouts: readonly CompletedWorkoutRecord[],
): number {
  const priorMaxWeightByExercise = buildPriorMaxWeightByExercise(priorWorkouts);
  let count = 0;

  for (const exercise of exercises) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    let exerciseHasPR = false;
    for (const set of exercise.sets) {
      if (!set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      if (weight == null || weight <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      const priorMax = priorMaxWeightByExercise.get(exerciseKey) ?? 0;
      if (weightLbs > priorMax) {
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

export function buildWorkoutShareStats(
  workout: CompletedWorkoutRecord,
  durationSec: number,
  snapshots: readonly LiftLatestSetSnapshot[] = [],
): WorkoutShareStats {
  const volume = getCompletedWorkoutVolume(workout.exercises);
  const setCount = getCompletedWorkoutSetCount(workout.exercises);
  const topLift = getSessionTopLift(workout.exercises);
  const highlightSets = getSessionHighlightSets(workout.exercises, snapshots);
  const prCount = sessionPersonalRecordCount(workout.exercises, snapshots);
  const cardioDistance = cardioShareDistanceLabel(workout);

  return {
    title: workout.title?.trim() || "Workout complete",
    durationLabel: formatCompactDuration(durationSec),
    volumeLabel:
      volume > 0
        ? `${volume.toLocaleString(undefined, { maximumFractionDigits: 1 })} lbs`
        : cardioDistance,
    setsLabel: `${setCount} ${setCount === 1 ? "set" : "sets"}`,
    topLift,
    highlightSets,
    hasPersonalRecord: prCount > 0,
    prCount,
    caloriesLabel:
      workout.calories != null && workout.calories > 0
        ? `${Math.round(workout.calories)} cal`
        : null,
  };
}
