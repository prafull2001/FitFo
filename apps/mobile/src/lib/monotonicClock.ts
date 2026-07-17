/**
 * Monotonic wall-clock source for in-session timers.
 *
 * Every workout/rest duration is computed as a delta between two millisecond
 * timestamps. Using `Date.now()` for those deltas makes them vulnerable to
 * device clock changes mid-session (manual change, timezone/DST shift, an NTP
 * correction): a backward jump can freeze the elapsed clock or make rest hang,
 * a forward jump can end rest instantly.
 *
 * `monotonicNowMs()` returns an epoch-like millisecond value that ≈ `Date.now()`
 * but advances via `performance.now()` (a monotonic source that only ever moves
 * forward and is immune to wall-clock adjustments). We anchor the two clocks
 * once at module load, so:
 *   - Within a single app run, timers never jump when the device clock changes.
 *   - Across app restarts we re-anchor to the real wall clock, so persisted
 *     timestamps still reflect true elapsed time.
 *
 * Persisted "when did this happen" timestamps (session.startedAt, server sync)
 * should keep using `Date.now()`. Only in-session countdown/elapsed math should
 * use this.
 */

const hasPerformanceNow =
  typeof performance !== "undefined" &&
  typeof performance.now === "function";

// Captured once, at module load — the earliest moment in the app's lifetime.
const anchorWallMs = Date.now();
const anchorPerfMs = hasPerformanceNow ? performance.now() : 0;

export function monotonicNowMs(): number {
  if (!hasPerformanceNow) {
    return Date.now();
  }
  return anchorWallMs + (performance.now() - anchorPerfMs);
}
