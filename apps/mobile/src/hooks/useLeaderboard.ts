import { useCallback, useEffect, useState } from "react";
import {
  fetchLiveWorkoutLeaderboard,
  fetchStreakLeaderboard,
} from "../lib/api";
import {
  getMockLeaderboardData,
} from "../lib/leaderboardMockData";
import { USE_DEV_MOCK_DATA } from "../lib/devMockData";
import type {
  LeaderboardMode,
  LeaderboardResponse,
  LiveWorkoutLeaderboardResponse,
} from "../types";

type LeaderboardData =
  | { mode: "streak"; data: LeaderboardResponse }
  | { mode: "live"; data: LiveWorkoutLeaderboardResponse };

const LEADERBOARD_STREAK_LIMIT = 10;
/** Show everyone currently training, not just the top 10. */
const LIVE_LEADERBOARD_LIMIT = 1000;

function isOversizedStreakCache(
  data: LeaderboardResponse | LiveWorkoutLeaderboardResponse | null | undefined,
): boolean {
  return (
    data != null &&
    "entries" in data &&
    data.entries.length > LEADERBOARD_STREAK_LIMIT
  );
}

const _cache: Partial<Record<LeaderboardMode, LeaderboardData["data"] | null>> =
  {};
const _inflight: Partial<
  Record<LeaderboardMode, Promise<LeaderboardData["data"]> | null>
> = {};
const _subscribers = new Set<() => void>();

function notifySubscribers(): void {
  _subscribers.forEach((listener) => listener());
}

function fetchAndCache(
  accessToken: string | null,
  mode: LeaderboardMode,
): Promise<LeaderboardData["data"]> {
  const inflight = _inflight[mode];
  if (inflight) {
    return inflight;
  }

  if (USE_DEV_MOCK_DATA) {
    const mock = getMockLeaderboardData(mode);
    _cache[mode] = mock;
    return Promise.resolve(mock);
  }

  if (mode === "streak" && isOversizedStreakCache(_cache[mode] as LeaderboardResponse)) {
    delete _cache[mode];
  }

  if (!accessToken) {
    return Promise.reject(new Error("Sign in to view the leaderboard."));
  }

  if (mode === "challenges") {
    return Promise.resolve(null as unknown as LeaderboardData["data"]);
  }

  const request =
    mode === "live"
      ? fetchLiveWorkoutLeaderboard(accessToken, { limit: LIVE_LEADERBOARD_LIMIT })
      : fetchStreakLeaderboard(accessToken, { limit: LEADERBOARD_STREAK_LIMIT });

  const promise = request
    .then((result) => {
      _cache[mode] = result;
      return result;
    })
    .finally(() => {
      _inflight[mode] = null;
    });

  _inflight[mode] = promise;
  return promise;
}

function invalidateMode(mode: LeaderboardMode): void {
  delete _cache[mode];
  notifySubscribers();
}

/** Clears cache and prefetches streak ranks — used by the draggable FAB gesture. */
export function refreshStreakLeaderboard(accessToken: string | null): void {
  invalidateMode("streak");
  notifySubscribers();
  if (!accessToken && !USE_DEV_MOCK_DATA) {
    return;
  }
  void fetchAndCache(accessToken, "streak")
    .then(() => notifySubscribers())
    .catch(() => notifySubscribers());
}

export function refreshLiveWorkoutLeaderboard(accessToken: string | null): void {
  invalidateMode("live");
  notifySubscribers();
  if (!accessToken && !USE_DEV_MOCK_DATA) {
    return;
  }
  void fetchAndCache(accessToken, "live")
    .then(() => notifySubscribers())
    .catch(() => notifySubscribers());
}

export function refreshLeaderboardCaches(accessToken: string | null): void {
  refreshStreakLeaderboard(accessToken);
  refreshLiveWorkoutLeaderboard(accessToken);
}

export function useLeaderboard(
  accessToken: string | null,
  mode: LeaderboardMode = "streak",
): {
  data: LeaderboardResponse | LiveWorkoutLeaderboardResponse | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const cached = _cache[mode];
  const [data, setData] = useState<
    LeaderboardResponse | LiveWorkoutLeaderboardResponse | null
  >(cached ?? null);
  const [isLoading, setIsLoading] = useState(
    (Boolean(accessToken) || USE_DEV_MOCK_DATA) && cached === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => {
    if (mode === "live") {
      refreshLiveWorkoutLeaderboard(accessToken);
      return;
    }
    refreshStreakLeaderboard(accessToken);
  }, [accessToken, mode]);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    _subscribers.add(listener);
    return () => {
      _subscribers.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (mode === "challenges") {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (!accessToken && !USE_DEV_MOCK_DATA) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    const modeCache = _cache[mode];
    if (modeCache !== undefined) {
      if (mode === "streak" && isOversizedStreakCache(modeCache as LeaderboardResponse)) {
        invalidateMode(mode);
      } else {
        setData(modeCache);
        setIsLoading(false);
        setError(null);
        return;
      }
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void fetchAndCache(accessToken, mode)
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load leaderboard.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, mode, tick]);

  return { data, isLoading, error, refresh };
}
