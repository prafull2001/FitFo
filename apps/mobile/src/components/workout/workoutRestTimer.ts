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
