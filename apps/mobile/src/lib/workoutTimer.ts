import type { ActiveSessionPreview } from "../types";

type WorkoutTimerSession = Pick<
  ActiveSessionPreview,
  | "startedAt"
  | "hubTimerFrozenWallMs"
  | "workoutPausedAtWallMs"
  | "workoutPausedAccumulatorMs"
>;

export function getWorkoutPausedAccumulatorMs(
  session: WorkoutTimerSession,
): number {
  return Math.max(0, session.workoutPausedAccumulatorMs ?? 0);
}

export function isWorkoutTimerPaused(session: WorkoutTimerSession): boolean {
  return session.workoutPausedAtWallMs != null;
}

/** Wall-clock reference used to compute elapsed seconds for a session. */
export function getWorkoutElapsedReferenceMs(
  session: WorkoutTimerSession,
  nowMs: number = Date.now(),
): number {
  if (session.hubTimerFrozenWallMs != null) {
    return session.hubTimerFrozenWallMs;
  }
  if (session.workoutPausedAtWallMs != null) {
    return session.workoutPausedAtWallMs;
  }
  return nowMs;
}

export function getWorkoutElapsedSeconds(
  session: WorkoutTimerSession,
  nowMs: number = Date.now(),
): number {
  const referenceMs = getWorkoutElapsedReferenceMs(session, nowMs);
  const pausedAccumulatorMs = getWorkoutPausedAccumulatorMs(session);
  return Math.max(
    0,
    Math.floor((referenceMs - session.startedAt - pausedAccumulatorMs) / 1000),
  );
}

/** Snapshot reference to persist when leaving the in-session UI. */
export function getWorkoutHubFreezeReferenceMs(
  session: WorkoutTimerSession,
  nowMs: number = Date.now(),
): number {
  return session.startedAt + getWorkoutElapsedSeconds(session, nowMs) * 1000;
}
