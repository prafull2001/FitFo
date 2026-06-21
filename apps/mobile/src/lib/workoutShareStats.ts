import {
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
  normalizeExerciseKeyForLiftHistory,
} from "./fitfo";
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

export type ShareMetricKey = "volume" | "duration" | "calories" | "prs" | "sets" | "bpm";
export type UnlockedShareMetricKey = Exclude<ShareMetricKey, "bpm">;
export type StickerStatKey = UnlockedShareMetricKey;

export interface StickerStatOption {
  key: StickerStatKey;
  value: string;
  label: string;
  available: boolean;
}

export interface ShareMetricOption {
  key: ShareMetricKey;
  value: string;
  label: string;
  pickerLabel: string;
  available: boolean;
  locked?: boolean;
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
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${Math.max(1, minutes)}m`;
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
      const reps = parseLoggedNumber(set.loggedReps);
      if (weight == null || reps == null || weight <= 0 || reps <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      const roundedReps = Math.round(reps);
      const isPersonalRecord = exerciseKey
        ? setBeatsPreviousRecord(weightLbs, exerciseKey, setIndex + 1, lookup)
        : false;
      const candidate = {
        id: `${exercise.id}:${set.id}`,
        exerciseName: exercise.name,
        valueLabel: `${formatLoggedWeight(weight, set.weightUnit)} × ${roundedReps}${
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

export function getWorkoutShareMetricOptions(stats: WorkoutShareStats): ShareMetricOption[] {
  return [
    {
      key: "volume",
      value: stats.volumeLabel ?? "0 lb",
      label: "volume lifted",
      pickerLabel: "Volume lifted",
      available: stats.volumeLabel != null,
    },
    {
      key: "duration",
      value: stats.durationLabel,
      label: "duration",
      pickerLabel: "Duration",
      available: true,
    },
    {
      key: "calories",
      value: stats.caloriesLabel ?? "0 cal",
      label: "calories",
      pickerLabel: "Calories",
      available: stats.caloriesLabel != null,
    },
    {
      key: "prs",
      value:
        stats.prCount > 0
          ? `${stats.prCount} PR${stats.prCount !== 1 ? "s" : ""}`
          : "0 PRs",
      label: "PRs hit",
      pickerLabel: "PRs hit",
      available: stats.prCount > 0,
    },
    {
      key: "sets",
      value: stats.setsLabel,
      label: "sets completed",
      pickerLabel: "Sets completed",
      available: true,
    },
    {
      key: "bpm",
      value: stats.avgHeartRateLabel ?? "-- bpm",
      label: "avg heart rate",
      pickerLabel: "Avg heart rate",
      available: false,
      locked: true,
    },
  ];
}

export function getDefaultShareMetricKey(stats: WorkoutShareStats): UnlockedShareMetricKey {
  const options = getWorkoutShareMetricOptions(stats);
  const preferred = options.find((option) => option.key === "volume" && option.available);
  if (preferred?.key && preferred.key !== "bpm") {
    return preferred.key;
  }

  const fallback =
    options.find(
      (option): option is ShareMetricOption & { key: UnlockedShareMetricKey } =>
        option.key !== "bpm" && option.available,
    ) ?? null;

  return fallback?.key ?? "duration";
}

export function getWorkoutShareMetricDisplay(
  stats: WorkoutShareStats,
  key: ShareMetricKey,
): ShareMetricOption {
  const option = getWorkoutShareMetricOptions(stats).find((o) => o.key === key);
  if (option) {
    return option;
  }
  return {
    key: "duration",
    value: stats.durationLabel,
    label: "duration",
    pickerLabel: "Duration",
    available: true,
  };
}

export function getStickerStatOptions(stats: WorkoutShareStats): StickerStatOption[] {
  return getWorkoutShareMetricOptions(stats)
    .filter(
      (option): option is ShareMetricOption & { key: StickerStatKey } =>
        option.key !== "bpm",
    )
    .map((option) => ({
      key: option.key,
      value: option.available ? option.value : "",
      label: option.label,
      available: option.available,
    }));
}

export function getDefaultStickerStatKey(stats: WorkoutShareStats): StickerStatKey {
  return getDefaultShareMetricKey(stats);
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
  const highlightSets = getSessionHighlightSets(workout.exercises, snapshots);
  const prCount = sessionPersonalRecordCount(workout.exercises, snapshots);

  return {
    title: workout.title?.trim() || "Workout complete",
    durationLabel: formatCompactDuration(durationSec),
    volumeLabel:
      volume > 0 ? `${Math.round(volume).toLocaleString()} lb` : null,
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
