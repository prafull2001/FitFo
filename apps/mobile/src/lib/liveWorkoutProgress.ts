import { findCursorInWorkoutOrder } from "./supersetUtils";
import type { ActiveExercisePreview } from "../types";

export interface LiveWorkoutProgress {
  exerciseName: string;
  currentSet: number;
  totalSets: number;
  phase: "active" | "rest" | "ready";
  restEndAt: number | null;
  nextSet: number | null;
}

/**
 * Converts the persisted workout cursor into the small, stable state ActivityKit needs.
 * `nowMs` is injected so transition behavior is deterministic in tests.
 */
export function deriveLiveWorkoutProgress(
  exercises: ActiveExercisePreview[],
  restEndAtMs: number | null,
  isPaused: boolean,
  pausedAtWallMs: number | null,
  nowMs: number,
): LiveWorkoutProgress | null {
  // Manual/empty workouts are real active sessions too. Starting immediately
  // gives the athlete confirmation on the Lock Screen before they pick exercise 1.
  if (!exercises.length) {
    return {
      exerciseName: "Add your first exercise",
      currentSet: 1,
      totalSets: 1,
      phase: "ready",
      restEndAt: null,
      nextSet: null,
    };
  }

  const cursor = findCursorInWorkoutOrder(exercises);
  let exerciseIndex = cursor?.exerciseIndex ?? -1;
  let setIndex = cursor?.setIndex ?? -1;

  // Keep a valid final state available while the finish sheet is open.
  if (!cursor) {
    for (let index = exercises.length - 1; index >= 0; index -= 1) {
      if (exercises[index]?.sets.length) {
        exerciseIndex = index;
        setIndex = exercises[index].sets.length - 1;
        break;
      }
    }
  }

  const exercise = exercises[exerciseIndex] ?? exercises[0];
  if (!exercise) return null;

  const totalSets = Math.max(1, exercise.sets.length);
  const currentSet = Math.max(1, Math.min(setIndex + 1, totalSets));
  const effectiveNowMs = isPaused && pausedAtWallMs != null ? pausedAtWallMs : nowMs;
  const isResting = restEndAtMs != null && restEndAtMs > effectiveNowMs;

  // ActivityKit timers cannot be frozen. A paused rest therefore stays visible as
  // a ready state and receives the shifted deadline when the workout resumes.
  const phase =
    exercise.sets.length === 0
      ? "ready"
      : isResting && !isPaused
        ? "rest"
        : isPaused
          ? "ready"
          : "active";

  return {
    exerciseName: exercise.name,
    currentSet,
    totalSets,
    phase,
    restEndAt: phase === "rest" ? restEndAtMs : null,
    // The cursor already points at the set immediately after the logged set. Do
    // not advance it again or Set 1 would incorrectly advertise Set 3 as next.
    nextSet: phase === "rest" ? currentSet : null,
  };
}
