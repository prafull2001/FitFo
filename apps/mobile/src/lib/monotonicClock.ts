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
 *   - Within a single foreground stretch, timers never jump when the device
 *     clock changes.
 *   - Across app restarts we re-anchor to the real wall clock, so persisted
 *     timestamps still reflect true elapsed time.
 *
 * IMPORTANT — background suspension: on iOS `performance.now()` stops advancing
 * while the app is suspended in the background. Without correction, returning to
 * the foreground after N minutes leaves `monotonicNowMs()` N minutes *behind*
 * real time. A rest deadline created before backgrounding then disagrees with
 * `Date.now()` used by the restore check and the rest-complete notification,
 * which surfaced as a stuck multi-minute rest countdown that flickered in and
 * out and couldn't be dismissed. To prevent this we re-anchor to the real wall
 * clock every time the app becomes active (see `resyncMonotonicClock`), so all
 * consumers of "now" stay in agreement across a background trip.
 *
 * IMPORTANT — backward corrections must not stall the clock: when the wall
 * clock steps backward, the naive "clamp every read to the highest value seen"
 * approach returns a CONSTANT until real time catches back up — every rest
 * countdown, elapsed clock, and cardio timer freezes for exactly the size of
 * the jump. Instead, when a read falls behind the high-water mark we re-anchor
 * at the high-water mark, so the clock keeps advancing at 1x real speed from
 * there. It still never moves backward; it just never stops either.
 *
 * Persisted "when did this happen" timestamps (session.startedAt, server sync)
 * should keep using `Date.now()`. Only in-session countdown/elapsed math should
 * use this. Anything handed to the OS (notification fire dates, Live Activity
 * deadlines) lives in the wall domain — convert with `monotonicToWallMs`.
 */

import { AppState } from "react-native";

const hasPerformanceNow =
  typeof performance !== "undefined" &&
  typeof performance.now === "function";

const perfNow = (): number => (hasPerformanceNow ? performance.now() : 0);

// Anchored once at module load and re-anchored whenever the app returns to the
// foreground, so the monotonic value tracks real elapsed time across a
// background trip (where `performance.now()` may have been frozen).
let anchorWallMs = Date.now();
let anchorPerfMs = perfNow();

// Highest value ever returned — the clock's floor.
let lastMonotonicMs = anchorWallMs;

export function monotonicNowMs(): number {
  const raw = hasPerformanceNow
    ? anchorWallMs + (perfNow() - anchorPerfMs)
    : Date.now();
  if (raw > lastMonotonicMs) {
    lastMonotonicMs = raw;
    return raw;
  }
  // The raw value fell behind the high-water mark (backward wall correction,
  // or a Date.now() rewind on the no-performance fallback path). Re-anchor at
  // the high-water mark so the clock keeps ticking forward at 1x from here
  // instead of pinning to a constant until real time catches up.
  if (hasPerformanceNow && raw < lastMonotonicMs) {
    anchorWallMs = lastMonotonicMs;
    anchorPerfMs = perfNow();
  }
  return lastMonotonicMs;
}

/**
 * Re-align the monotonic clock to the real wall clock.
 *
 * Called on every foreground transition. While suspended, `performance.now()`
 * stops on iOS, so the raw monotonic value lags real time by the background
 * duration; re-anchoring folds that elapsed time back in so `monotonicNowMs()`
 * ≈ `Date.now()` again from here on. If the wall clock instead ran BACKWARD
 * while we were away, we hold the high-water mark and keep advancing from it —
 * never backward, never frozen.
 */
export function resyncMonotonicClock(): void {
  if (!hasPerformanceNow) {
    return;
  }
  const raw = anchorWallMs + (perfNow() - anchorPerfMs);
  if (raw > lastMonotonicMs) {
    lastMonotonicMs = raw;
  }
  anchorWallMs = Math.max(Date.now(), lastMonotonicMs);
  anchorPerfMs = perfNow();
  if (anchorWallMs > lastMonotonicMs) {
    lastMonotonicMs = anchorWallMs;
  }
}

/**
 * Skew between the in-session clock and the wall clock right now. Positive
 * when the monotonic clock is ahead (e.g. after a backward wall correction).
 */
function monotonicWallSkewMs(): number {
  return monotonicNowMs() - Date.now();
}

/**
 * Convert a monotonic-domain timestamp (rest endAtMs, pause stamps) into the
 * wall-clock domain for OS-facing consumers: notification fire dates, Live
 * Activity deadlines, and any math against `Date.now()`.
 */
export function monotonicToWallMs(monotonicMs: number): number {
  return monotonicMs - monotonicWallSkewMs();
}

/**
 * Convert a wall-clock timestamp (persisted stamps, timestamps from another
 * device) into the in-session monotonic domain.
 */
export function wallToMonotonicMs(wallMs: number): number {
  return wallMs + monotonicWallSkewMs();
}

// Register once for the app's lifetime. Guarded so unit tests / non-RN
// environments that lack a full AppState still import this module cleanly.
if (typeof AppState?.addEventListener === "function") {
  AppState.addEventListener("change", (state) => {
    if (state === "active") {
      resyncMonotonicClock();
    }
  });
}
