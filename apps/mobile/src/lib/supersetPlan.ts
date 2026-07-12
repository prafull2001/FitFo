import type { WorkoutExercise } from "../types";
import { createSupersetId, getSupersetId } from "./supersetUtils";

export function linkExerciseWithNext(
  exercises: WorkoutExercise[],
  exerciseIndex: number,
): WorkoutExercise[] {
  if (exerciseIndex < 0 || exerciseIndex >= exercises.length - 1) {
    return exercises;
  }

  const current = exercises[exerciseIndex];
  const next = exercises[exerciseIndex + 1];
  const supersetId =
    getSupersetId(current) ?? getSupersetId(next) ?? createSupersetId();

  return exercises.map((exercise, index) => {
    if (index === exerciseIndex || index === exerciseIndex + 1) {
      return { ...exercise, superset_id: supersetId };
    }
    return exercise;
  });
}

export function unlinkExerciseFromSuperset(
  exercises: WorkoutExercise[],
  exerciseIndex: number,
): WorkoutExercise[] {
  const exercise = exercises[exerciseIndex];
  if (!getSupersetId(exercise)) {
    return exercises;
  }

  return exercises.map((item, index) => {
    if (index !== exerciseIndex) {
      return item;
    }
    const { superset_id: _removed, ...rest } = item;
    return rest;
  });
}

export function unlinkExercisePairFromSuperset(
  exercises: WorkoutExercise[],
  exerciseIndex: number,
): WorkoutExercise[] {
  if (isLinkedWithNext(exercises, exerciseIndex)) {
    return exercises.map((exercise, index) => {
      if (index !== exerciseIndex && index !== exerciseIndex + 1) {
        return exercise;
      }
      const { superset_id: _removed, ...rest } = exercise;
      return rest;
    });
  }
  return unlinkExerciseFromSuperset(exercises, exerciseIndex);
}

export function isInSuperset(
  exercises: WorkoutExercise[],
  exerciseIndex: number,
): boolean {
  return getSupersetId(exercises[exerciseIndex]) != null;
}

export function isLinkedWithNext(
  exercises: WorkoutExercise[],
  exerciseIndex: number,
): boolean {
  if (exerciseIndex < 0 || exerciseIndex >= exercises.length - 1) {
    return false;
  }
  const currentId = getSupersetId(exercises[exerciseIndex]);
  const nextId = getSupersetId(exercises[exerciseIndex + 1]);
  return currentId != null && currentId === nextId;
}
