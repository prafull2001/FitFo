import type { Cursor } from "../components/workout/workoutUtils";
import type { ActiveExercisePreview } from "../types";

/** Short rest when hopping to the next exercise in the same superset round. */
export const SUPERSET_TRANSITION_REST_SEC = 15;

type SupersetCarrier = {
  supersetId?: string | null;
  superset_id?: string | null;
};

export function getSupersetId(exercise: SupersetCarrier | undefined | null): string | null {
  const raw = exercise?.supersetId ?? exercise?.superset_id ?? null;
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createSupersetId(): string {
  return `ss-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Contiguous exercise indices that share the same superset id. */
export function getContiguousSupersetGroup(
  exercises: ActiveExercisePreview[],
  exerciseIndex: number,
): number[] {
  const sid = getSupersetId(exercises[exerciseIndex]);
  if (!sid) {
    return [exerciseIndex];
  }

  let start = exerciseIndex;
  while (start > 0 && getSupersetId(exercises[start - 1]) === sid) {
    start -= 1;
  }

  const indices: number[] = [];
  for (let i = start; i < exercises.length; i++) {
    if (getSupersetId(exercises[i]) !== sid) {
      break;
    }
    indices.push(i);
  }
  return indices;
}

export function exercisesShareSuperset(
  exercises: ActiveExercisePreview[],
  leftExerciseIndex: number,
  rightExerciseIndex: number,
): boolean {
  const left = getSupersetId(exercises[leftExerciseIndex]);
  const right = getSupersetId(exercises[rightExerciseIndex]);
  return left != null && left === right;
}

/** Flat workout order: round-robin inside supersets, linear otherwise. */
export function buildWorkoutOrder(exercises: ActiveExercisePreview[]): Cursor[] {
  const order: Cursor[] = [];
  const processedSupersets = new Set<string>();

  for (let exerciseIndex = 0; exerciseIndex < exercises.length; exerciseIndex++) {
    const exercise = exercises[exerciseIndex];
    const supersetId = getSupersetId(exercise);

    if (supersetId) {
      if (processedSupersets.has(supersetId)) {
        continue;
      }
      processedSupersets.add(supersetId);

      const group = getContiguousSupersetGroup(exercises, exerciseIndex);
      const maxRounds = Math.max(
        ...group.map((index) => exercises[index]?.sets.length ?? 0),
        0,
      );

      for (let round = 0; round < maxRounds; round++) {
        for (const groupIndex of group) {
          if (round < (exercises[groupIndex]?.sets.length ?? 0)) {
            order.push({ exerciseIndex: groupIndex, setIndex: round });
          }
        }
      }
      continue;
    }

    for (let setIndex = 0; setIndex < exercise.sets.length; setIndex++) {
      order.push({ exerciseIndex, setIndex });
    }
  }

  return order;
}

export function findCursorInWorkoutOrder(
  exercises: ActiveExercisePreview[],
): Cursor | null {
  for (const cursor of buildWorkoutOrder(exercises)) {
    const set = exercises[cursor.exerciseIndex]?.sets[cursor.setIndex];
    if (set && !set.completed && !set.skipped) {
      return cursor;
    }
  }
  return null;
}

export function findNextCursorInWorkoutOrder(
  exercises: ActiveExercisePreview[],
  after: Cursor,
): Cursor | null {
  const order = buildWorkoutOrder(exercises);
  const startIndex = order.findIndex(
    (cursor) =>
      cursor.exerciseIndex === after.exerciseIndex &&
      cursor.setIndex === after.setIndex,
  );
  if (startIndex < 0) {
    return findCursorInWorkoutOrder(exercises);
  }

  for (let index = startIndex + 1; index < order.length; index++) {
    const cursor = order[index];
    const set = exercises[cursor.exerciseIndex]?.sets[cursor.setIndex];
    if (set && !set.completed && !set.skipped) {
      return cursor;
    }
  }
  return null;
}

export function findPreviousSetCursorInWorkoutOrder(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): Cursor | null {
  if (!cursor) {
    return null;
  }

  const order = buildWorkoutOrder(exercises);
  const currentIndex = order.findIndex(
    (entry) =>
      entry.exerciseIndex === cursor.exerciseIndex &&
      entry.setIndex === cursor.setIndex,
  );
  if (currentIndex <= 0) {
    return null;
  }
  return order[currentIndex - 1] ?? null;
}

export function buildStackFromWorkoutOrder(
  exercises: ActiveExercisePreview[],
  cursor: Cursor | null,
): Array<{
  exercise: ActiveExercisePreview;
  exerciseIndex: number;
  set: ActiveExercisePreview["sets"][number];
  setIndex: number;
}> {
  if (!cursor) {
    return [];
  }

  const order = buildWorkoutOrder(exercises);
  const startIndex = order.findIndex(
    (entry) =>
      entry.exerciseIndex === cursor.exerciseIndex &&
      entry.setIndex === cursor.setIndex,
  );
  if (startIndex < 0) {
    return [];
  }

  const cards: Array<{
    exercise: ActiveExercisePreview;
    exerciseIndex: number;
    set: ActiveExercisePreview["sets"][number];
    setIndex: number;
  }> = [];

  for (let index = startIndex; index < order.length && cards.length < 2; index++) {
    const entry = order[index];
    const exercise = exercises[entry.exerciseIndex];
    const set = exercise?.sets[entry.setIndex];
    if (!exercise || !set || set.completed || set.skipped) {
      continue;
    }
    cards.push({
      exercise,
      exerciseIndex: entry.exerciseIndex,
      set,
      setIndex: entry.setIndex,
    });
  }

  return cards;
}

export function isSupersetTransitionRest(
  exercises: ActiveExercisePreview[],
  loggedCursor: Cursor,
  nextCursor: Cursor | null,
): boolean {
  if (!nextCursor) {
    return false;
  }
  if (
    !exercisesShareSuperset(
      exercises,
      loggedCursor.exerciseIndex,
      nextCursor.exerciseIndex,
    )
  ) {
    return false;
  }
  return nextCursor.setIndex === loggedCursor.setIndex;
}

export function isSupersetRoundCompleteRest(
  exercises: ActiveExercisePreview[],
  loggedCursor: Cursor,
  nextCursor: Cursor | null,
): boolean {
  if (!nextCursor) {
    return false;
  }
  if (
    !exercisesShareSuperset(
      exercises,
      loggedCursor.exerciseIndex,
      nextCursor.exerciseIndex,
    )
  ) {
    return false;
  }
  return nextCursor.setIndex > loggedCursor.setIndex;
}
