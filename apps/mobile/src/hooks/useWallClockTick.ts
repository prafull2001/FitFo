import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { monotonicNowMs } from "../lib/monotonicClock";

type UseWallClockTickOptions = {
  intervalMs: number;
  /** When false, periodic updates stop. */
  enabled: boolean;
  /** Returned while disabled so countdowns freeze at the pause instant. */
  pinnedMs?: number;
};

/**
 * Lightweight wall-clock ticker. Recompute displayed durations from the
 * returned timestamp instead of incrementing counters so delayed JS timers
 * still jump to the correct value.
 */
export function useWallClockTick({
  intervalMs,
  enabled,
  pinnedMs,
}: UseWallClockTickOptions): number {
  const [nowMs, setNowMs] = useState(() => monotonicNowMs());

  useEffect(() => {
    if (!enabled) {
      if (pinnedMs != null) {
        setNowMs(pinnedMs);
      }
      return;
    }

    const bump = () => setNowMs(monotonicNowMs());
    bump();
    const intervalId = setInterval(bump, intervalMs);
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        bump();
      }
    });
    return () => {
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, [enabled, intervalMs, pinnedMs]);

  if (!enabled && pinnedMs != null) {
    return pinnedMs;
  }
  return nowMs;
}
