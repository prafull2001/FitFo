import type { ActiveExercisePreview } from "../../types";
import type { Cursor } from "./workoutUtils";
import {
  findCursorInWorkoutOrder,
  findNextCursorInWorkoutOrder,
  getContiguousSupersetGroup,
  isSupersetRoundCompleteRest,
  isSupersetTransitionRest,
  SUPERSET_TRANSITION_REST_SEC,
} from "../../lib/supersetUtils";

export function resolveActiveRestSeconds(
  exercise: ActiveExercisePreview | undefined,
  globalRestSeconds: number,
  fallbackSeconds: number,
): number {
  const perExercise = exercise?.restSeconds;
  if (perExercise != null && perExercise > 0) {
    return perExercise;
  }
  if (globalRestSeconds > 0) {
    return globalRestSeconds;
  }
  return fallbackSeconds;
}

export function resolveRestTimerNowMs(
  nowMs: number,
  options?: { isPaused?: boolean; pausedAtWallMs?: number | null },
): number {
  if (options?.isPaused && options.pausedAtWallMs != null) {
    return options.pausedAtWallMs;
  }
  return nowMs;
}

export function computeRestEndAtMs(
  startedAtMs: number,
  targetSeconds: number,
): number {
  return startedAtMs + targetSeconds * 1000;
}

/** Reconstruct the rest start instant from the deadline and total duration. */
export function deriveRestStartedAtMs(
  endAtMs: number,
  targetSeconds: number,
): number {
  return endAtMs - targetSeconds * 1000;
}

/** Whether a rest period still has time left, respecting workout pause. */
export function isRestTimerActive(
  endAtMs: number | null | undefined,
  nowMs: number,
  options?: { isPaused?: boolean; pausedAtWallMs?: number | null },
): boolean {
  if (endAtMs == null) {
    return false;
  }
  const effectiveNow = resolveRestTimerNowMs(nowMs, options);
  return endAtMs > effectiveNow;
}

/** Shift both rest timestamps together when pause time is excluded. */
export function shiftRestTiming(
  startedAtMs: number,
  endAtMs: number,
  deltaMs: number,
): { startedAtMs: number; endAtMs: number } {
  return {
    startedAtMs: startedAtMs + deltaMs,
    endAtMs: endAtMs + deltaMs,
  };
}

/** Total rest duration from start → end timestamps (minimum 1s for ring math). */
export function computeRestTotalSeconds(
  startedAtMs: number,
  endAtMs: number,
): number {
  return Math.max(1, Math.ceil((endAtMs - startedAtMs) / 1000));
}

/** Shift the rest end time by ±seconds, keeping at least `minRemainingSeconds` left. */
export function adjustRestEndAtMs(
  endAtMs: number,
  nowMs: number,
  deltaSeconds: number,
  minRemainingSeconds = 5,
): number {
  const nextEndAtMs = endAtMs + deltaSeconds * 1000;
  const minEndAtMs = nowMs + minRemainingSeconds * 1000;
  return Math.max(minEndAtMs, nextEndAtMs);
}

/** Whole seconds left on the rest clock (wall-clock based, never negative). */
export function computeRestRemainingSeconds(
  endAtMs: number,
  nowMs: number,
): number {
  return Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
}

export function computeRestElapsedSeconds(
  targetSeconds: number,
  endAtMs: number,
  nowMs: number,
): number {
  const remaining = computeRestRemainingSeconds(endAtMs, nowMs);
  return Math.min(targetSeconds, Math.max(0, targetSeconds - remaining));
}

/**
 * Next set to rest toward after logging.
 * Prefer continuing forward from the logged set (peek-ahead / out-of-order),
 * then fall back to the earliest incomplete set left in the workout.
 */
export function resolveRestNextCursorAfterLoggedSet(
  exercises: ActiveExercisePreview[],
  loggedCursor: Cursor,
): Cursor | null {
  return (
    findNextCursorInWorkoutOrder(exercises, loggedCursor) ??
    findCursorInWorkoutOrder(exercises)
  );
}

export function resolveRestSecondsAfterLoggedSet(
  exercises: ActiveExercisePreview[],
  loggedCursor: Cursor,
  nextCursor: Cursor | null,
  globalRestSeconds: number,
  fallbackSeconds: number,
): number {
  if (!nextCursor) {
    return 0;
  }

  if (
    isSupersetTransitionRest(exercises, loggedCursor, nextCursor)
  ) {
    return SUPERSET_TRANSITION_REST_SEC;
  }

  if (isSupersetRoundCompleteRest(exercises, loggedCursor, nextCursor)) {
    const group = getContiguousSupersetGroup(
      exercises,
      loggedCursor.exerciseIndex,
    );
    return Math.max(
      ...group.map((index) =>
        resolveActiveRestSeconds(
          exercises[index],
          globalRestSeconds,
          fallbackSeconds,
        ),
      ),
    );
  }

  return resolveActiveRestSeconds(
    exercises[loggedCursor.exerciseIndex],
    globalRestSeconds,
    fallbackSeconds,
  );
}
