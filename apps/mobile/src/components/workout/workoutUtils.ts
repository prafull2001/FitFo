import { titleCase } from "../../lib/fitfo";
import { suggestRestSecondsForExercise } from "../../lib/exerciseRest";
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
  for (let ei = 0; ei < exercises.length; ei++) {
    const ex = exercises[ei];
    for (let si = 0; si < ex.sets.length; si++) {
      const s = ex.sets[si];
      if (!s.completed && !s.skipped) return { exerciseIndex: ei, setIndex: si };
    }
  }
  return null;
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

/** Previous set in workout order — used for Back navigation even before anything is logged. */
export function findPreviousSetCursor(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): Cursor | null {
  if (!cursor) return null;

  if (cursor.setIndex > 0) {
    return { exerciseIndex: cursor.exerciseIndex, setIndex: cursor.setIndex - 1 };
  }

  if (cursor.exerciseIndex > 0) {
    const previousExercise = exercises[cursor.exerciseIndex - 1];
    if (!previousExercise || previousExercise.sets.length === 0) return null;
    return {
      exerciseIndex: cursor.exerciseIndex - 1,
      setIndex: previousExercise.sets.length - 1,
    };
  }

  return null;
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
  if (!cursor) return [];
  const cards: StackEntry[] = [];
  let ei = cursor.exerciseIndex;
  let si = cursor.setIndex;
  while (cards.length < 2 && ei < exercises.length) {
    const ex = exercises[ei];
    if (si >= ex.sets.length) {
      ei++;
      si = 0;
      continue;
    }
    const s = ex.sets[si];
    if (s.completed || s.skipped) {
      si++;
      continue;
    }
    cards.push({ exercise: ex, exerciseIndex: ei, set: s, setIndex: si });
    si++;
  }
  return cards;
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
    return {
      ...exercise,
      name: trimmed,
      restSeconds: suggestRestSecondsForExercise(trimmed),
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

export function createActiveExercisePreviewFromWorkoutExercise(
  exercise: WorkoutExercise,
): ActiveExercisePreview {
  const id = `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const setCount = Math.max(1, exercise.sets ?? 3);
  const targetDurationSec = exercise.duration_sec ?? null;
  const sets: ActiveSetPreview[] = Array.from({ length: setCount }, (_, setIndex) => ({
    id: `${id}-set-${setIndex + 1}`,
    label: `Set ${setIndex + 1}`,
    targetReps: targetDurationSec != null ? null : (exercise.reps ?? 10),
    targetDurationSec,
    loggedWeight: "",
    loggedReps: "",
    rir: "",
    completed: false,
  }));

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
  };
}
