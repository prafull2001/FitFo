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
 * Persisted "when did this happen" timestamps (session.startedAt, server sync)
 * should keep using `Date.now()`. Only in-session countdown/elapsed math should
 * use this.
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

// The monotonic clock must never move backward within a run — a wall-clock
// rewind at a re-anchor would otherwise freeze rest/elapsed timers (the exact
// failure this module exists to prevent). We clamp every read to the highest
// value seen so far.
let lastMonotonicMs = anchorWallMs;

export function monotonicNowMs(): number {
  const raw = hasPerformanceNow
    ? anchorWallMs + (perfNow() - anchorPerfMs)
    : Date.now();
  if (raw > lastMonotonicMs) {
    lastMonotonicMs = raw;
  }
  return lastMonotonicMs;
}

/**
 * Re-align the monotonic clock to the real wall clock.
 *
 * Called on every foreground transition. While suspended, `performance.now()`
 * stops on iOS, so the raw monotonic value lags real time by the background
 * duration; re-anchoring folds that elapsed time back in so `monotonicNowMs()`
 * ≈ `Date.now()` again from here on. The `lastMonotonicMs` clamp guarantees the
 * clock still only moves forward, even if the wall clock ran backward while we
 * were away.
 */
export function resyncMonotonicClock(): void {
  if (!hasPerformanceNow) {
    return;
  }
  const wall = Date.now();
  anchorWallMs = wall;
  anchorPerfMs = perfNow();
  if (wall > lastMonotonicMs) {
    lastMonotonicMs = wall;
  }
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
