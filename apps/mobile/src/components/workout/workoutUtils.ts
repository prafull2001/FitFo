import { titleCase } from "../../lib/fitfo";
import { suggestRestSecondsForExercise } from "../../lib/exerciseRest";
import {
  buildStackFromWorkoutOrder,
  findCursorInWorkoutOrder,
  findPreviousSetCursorInWorkoutOrder,
} from "../../lib/supersetUtils";
import { isUnilateralExerciseName, sideLabel } from "../../lib/unilateral";
import type { WeightUnit } from "../../lib/measurementUnits";
import type {
  ActiveExercisePreview,
  ActiveSetPreview,
  WorkoutExercise,
} from "../../types";

export type Cursor = { exerciseIndex: number; setIndex: number };

export type StackEntry = {
  exercise: ActiveExercisePreview;
  exerciseIndex: number;
  set: ActiveSetPreview;
  setIndex: number;
};

export type Progress = { done: number; skipped: number; total: number };

export function findCursor(exercises: ActiveExercisePreview[]): Cursor | null {
  return findCursorInWorkoutOrder(exercises);
}

export function findPreviousFinishedCursor(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): Cursor | null {
  let startExerciseIndex = exercises.length - 1;
  const lastExercise = exercises[startExerciseIndex];
  let startSetIndex = lastExercise ? lastExercise.sets.length - 1 : -1;

  if (cursor) {
    startExerciseIndex = cursor.exerciseIndex;
    startSetIndex = cursor.setIndex - 1;
  }

  for (let ei = startExerciseIndex; ei >= 0; ei--) {
    const sets = exercises[ei]?.sets ?? [];
    const siStart = ei === startExerciseIndex ? startSetIndex : sets.length - 1;
    for (let si = siStart; si >= 0; si--) {
      const set = sets[si];
      if (set?.completed || set?.skipped) {
        return { exerciseIndex: ei, setIndex: si };
      }
    }
  }

  return null;
}

export function findPreviousSetCursor(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): Cursor | null {
  return findPreviousSetCursorInWorkoutOrder(exercises, cursor);
}

/** Jump target when tapping an earlier exercise chip in the strip. */
export function resolveExerciseJumpCursor(
  exercises: ActiveExercisePreview[],
  exerciseIndex: number,
): Cursor | null {
  const exercise = exercises[exerciseIndex];
  if (!exercise || exercise.sets.length === 0) return null;
  return { exerciseIndex, setIndex: 0 };
}

/** Jump target when tapping any exercise chip ahead of logged progress. */
export function resolveExerciseViewCursor(
  exercises: ActiveExercisePreview[],
  exerciseIndex: number,
): Cursor | null {
  const exercise = exercises[exerciseIndex];
  if (!exercise || exercise.sets.length === 0) return null;

  for (let setIndex = 0; setIndex < exercise.sets.length; setIndex++) {
    const set = exercise.sets[setIndex];
    if (!set.completed && !set.skipped) {
      return { exerciseIndex, setIndex };
    }
  }

  return { exerciseIndex, setIndex: exercise.sets.length - 1 };
}

/** Keep the same exercise/set selected after the strip is reordered. */
export function remapCursorAfterExerciseReorder(
  previousExercises: readonly ActiveExercisePreview[],
  nextExercises: readonly ActiveExercisePreview[],
  cursor: Cursor,
): Cursor | null {
  const exerciseId = previousExercises[cursor.exerciseIndex]?.id;
  const setId =
    previousExercises[cursor.exerciseIndex]?.sets[cursor.setIndex]?.id;
  if (!exerciseId || !setId) {
    return findCursor([...nextExercises]);
  }

  const exerciseIndex = nextExercises.findIndex(
    (exercise) => exercise.id === exerciseId,
  );
  if (exerciseIndex < 0) {
    return findCursor([...nextExercises]);
  }

  const setIndex = nextExercises[exerciseIndex]?.sets.findIndex(
    (set) => set.id === setId,
  );
  if (setIndex == null || setIndex < 0) {
    return findCursor([...nextExercises]);
  }

  return { exerciseIndex, setIndex };
}

/** Index after which new exercises should be inserted (current in-progress exercise). */
export function resolveInsertAfterExerciseIndex(
  exercises: readonly ActiveExercisePreview[],
): number {
  const progress = findCursor(exercises);
  if (progress) {
    return progress.exerciseIndex;
  }
  return Math.max(-1, exercises.length - 1);
}

export function insertExercisesAfterIndex(
  exercises: readonly ActiveExercisePreview[],
  additions: readonly ActiveExercisePreview[],
  insertAfterIndex: number,
): { exercises: ActiveExercisePreview[]; firstAddedIndex: number } {
  if (!additions.length) {
    return { exercises: [...exercises], firstAddedIndex: exercises.length };
  }
  const insertAt = Math.min(
    Math.max(0, insertAfterIndex + 1),
    exercises.length,
  );
  return {
    exercises: [
      ...exercises.slice(0, insertAt),
      ...additions,
      ...exercises.slice(insertAt),
    ],
    firstAddedIndex: insertAt,
  };
}

export function applyExerciseJumpNavigation(
  exercises: ActiveExercisePreview[],
  exerciseIndex: number,
): ActiveExercisePreview[] {
  const current = findCursor(exercises);
  if (!current || exerciseIndex > current.exerciseIndex) return exercises;

  const target = resolveExerciseJumpCursor(exercises, exerciseIndex);
  if (!target) return exercises;

  if (
    target.exerciseIndex === current.exerciseIndex &&
    target.setIndex === current.setIndex
  ) {
    return exercises;
  }

  return applySetNavigation(exercises, target);
}

export function applySetNavigation(
  exercises: ActiveExercisePreview[],
  target: Cursor,
): ActiveExercisePreview[] {
  const current = findCursor(exercises);
  const next = deepCloneExercises(exercises);
  const targetSet = next[target.exerciseIndex]?.sets[target.setIndex];
  if (!targetSet) return exercises;

  targetSet.completed = false;
  targetSet.skipped = false;

  if (current) {
    for (let ei = target.exerciseIndex; ei <= current.exerciseIndex; ei++) {
      const siStart = ei === target.exerciseIndex ? target.setIndex + 1 : 0;
      const siEnd =
        ei === current.exerciseIndex
          ? current.setIndex
          : (next[ei]?.sets.length ?? 0) - 1;

      for (let si = siStart; si <= siEnd; si++) {
        const set = next[ei]?.sets[si];
        if (!set) continue;
        set.completed = false;
        set.skipped = false;
      }
    }
  }

  return next;
}

export function buildStack(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): StackEntry[] {
  return buildStackFromWorkoutOrder(exercises, cursor);
}

export function countProgress(exercises: ActiveExercisePreview[]): Progress {
  let done = 0,
    skipped = 0,
    total = 0;
  for (const ex of exercises) {
    for (const s of ex.sets) {
      total++;
      if (s.completed) done++;
      else if (s.skipped) skipped++;
    }
  }
  return { done, skipped, total };
}

export function computeVolume(exercises: ActiveExercisePreview[]): number {
  return exercises.reduce((sum, ex) => {
    return (
      sum +
      ex.sets.reduce((s, set) => {
        if (set.completed && set.loggedWeight && set.loggedReps) {
          return s + parseFloat(set.loggedWeight) * parseInt(set.loggedReps, 10);
        }
        return s;
      }, 0)
    );
  }, 0);
}

export function deepCloneExercises(
  exercises: ActiveExercisePreview[],
): ActiveExercisePreview[] {
  return exercises.map((ex) => ({
    ...ex,
    sets: ex.sets.map((s) => ({ ...s })),
  }));
}

export function formatClock(totalSeconds: number): string {
  const safeSeconds = Math.max(0, totalSeconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** Replace an exercise name mid-session while preserving set structure. */
export function applyExerciseSwap(
  exercises: ActiveExercisePreview[],
  exerciseId: string,
  nextName: string,
): ActiveExercisePreview[] {
  const trimmed = nextName.trim();
  if (!trimmed) return exercises;

  return exercises.map((exercise) => {
    if (exercise.id !== exerciseId) return exercise;
    const nextUnilateral = isUnilateralExerciseName(trimmed);
    const wasUnilateral = exercise.isUnilateral ?? exercise.sets.some((s) => s.side);
    const hasProgress = exercise.sets.some((s) => s.completed || s.skipped);

    // When the unilateral status flips (e.g. Barbell Row → Single-Arm Row) and
    // nothing has been logged yet, rebuild the set structure so it matches the
    // new movement (paired left/right vs. single rows).
    if (nextUnilateral !== wasUnilateral && !hasProgress) {
      const rounds = wasUnilateral
        ? Math.max(1, Math.ceil(exercise.sets.length / 2))
        : Math.max(1, exercise.sets.length);
      const template = exercise.sets[0];
      const makeSet = (
        setIndex: number,
        side: "left" | "right" | null,
      ): ActiveSetPreview => ({
        id: `${exercise.id}-set-${setIndex + 1}${side ? `-${side}` : ""}`,
        label: side
          ? `Set ${setIndex + 1} · ${sideLabel(side)}`
          : `Set ${setIndex + 1}`,
        targetReps: template?.targetReps ?? 10,
        targetDurationSec: template?.targetDurationSec ?? null,
        loggedWeight: "",
        loggedReps: "",
        rir: "",
        completed: false,
        ...(side ? { side } : {}),
      });
      const rebuiltSets: ActiveSetPreview[] = nextUnilateral
        ? Array.from({ length: rounds }, (_, i) => i).flatMap((i) => [
            makeSet(i, "left"),
            makeSet(i, "right"),
          ])
        : Array.from({ length: rounds }, (_, i) => makeSet(i, null));
      return {
        ...exercise,
        name: trimmed,
        restSeconds: suggestRestSecondsForExercise(trimmed),
        isUnilateral: nextUnilateral,
        sets: rebuiltSets,
      };
    }

    return {
      ...exercise,
      name: trimmed,
      restSeconds: suggestRestSecondsForExercise(trimmed),
      isUnilateral: nextUnilateral,
      sets: exercise.sets.map((set) =>
        set.completed || set.skipped
          ? set
          : {
              ...set,
              loggedWeight: "",
              loggedReps: "",
              rir: "",
            },
      ),
    };
  });
}

/** Last explicit set unit in the session, else profile default. */
export function inferSessionWeightUnitFromExercises(
  exercises: readonly ActiveExercisePreview[],
  fallback: WeightUnit,
): WeightUnit {
  for (let exerciseIndex = exercises.length - 1; exerciseIndex >= 0; exerciseIndex -= 1) {
    const sets = exercises[exerciseIndex]?.sets ?? [];
    for (let setIndex = sets.length - 1; setIndex >= 0; setIndex -= 1) {
      const unit = sets[setIndex]?.weightUnit;
      if (unit === "kg" || unit === "lb") {
        return unit;
      }
    }
  }
  return fallback;
}

export function createActiveExercisePreviewFromWorkoutExercise(
  exercise: WorkoutExercise,
  options?: { defaultWeightUnit?: WeightUnit },
): ActiveExercisePreview {
  const defaultWeightUnit = options?.defaultWeightUnit;
  const id = `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const setCount = Math.max(1, exercise.sets ?? 3);
  const targetDurationSec = exercise.duration_sec ?? null;
  const unilateral = isUnilateralExerciseName(exercise.name);
  const makeSet = (
    setIndex: number,
    side: "left" | "right" | null,
  ): ActiveSetPreview => ({
    id: `${id}-set-${setIndex + 1}${side ? `-${side}` : ""}`,
    label: side
      ? `Set ${setIndex + 1} · ${sideLabel(side)}`
      : `Set ${setIndex + 1}`,
    targetReps: targetDurationSec != null ? null : (exercise.reps ?? 10),
    targetDurationSec,
    loggedWeight: "",
    loggedReps: "",
    rir: "",
    completed: false,
    ...(defaultWeightUnit ? { weightUnit: defaultWeightUnit } : {}),
    ...(side ? { side } : {}),
  });
  // Unilateral: pair a left + right row per working set so each limb logs alone.
  const sets: ActiveSetPreview[] = unilateral
    ? Array.from({ length: setCount }, (_, setIndex) => setIndex).flatMap(
        (setIndex) => [makeSet(setIndex, "left"), makeSet(setIndex, "right")],
      )
    : Array.from({ length: setCount }, (_, setIndex) => makeSet(setIndex, null));

  return {
    id,
    name: titleCase(exercise.name) || exercise.name,
    subtitle: "",
    blockName: "Accessory",
    notes: exercise.notes ?? null,
    restSeconds:
      exercise.rest_sec ?? suggestRestSecondsForExercise(exercise.name),
    sets,
    isCustom: exercise.is_custom ? true : undefined,
    customMuscleGroup: exercise.custom_muscle_group ?? null,
    isUnilateral: unilateral,
    supersetId: exercise.superset_id ?? null,
  };
}
