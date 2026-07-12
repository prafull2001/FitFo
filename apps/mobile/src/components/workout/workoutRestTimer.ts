import type { ActiveExercisePreview } from "../../types";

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
