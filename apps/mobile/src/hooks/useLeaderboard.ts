import { useCallback, useEffect, useState } from "react";
import {
  fetchLiveWorkoutLeaderboard,
  fetchStreakLeaderboard,
} from "../lib/api";
import {
  getMockLeaderboardData,
} from "../lib/leaderboardMockData";
import { sortLiveLeaderboardEntries } from "../lib/activeWorkoutPresence";
import { USE_DEV_MOCK_DATA } from "../lib/devMockData";
import type {
  LeaderboardMode,
  LeaderboardResponse,
  LiveWorkoutLeaderboardResponse,
} from "../types";

type RankedMode = LeaderboardMode;
/** Live board stays cached for hop-in / presence, but is not a leaderboard tab. */
type CacheMode = RankedMode | "live";

type LeaderboardData =
  | { mode: RankedMode; data: LeaderboardResponse }
  | { mode: "live"; data: LiveWorkoutLeaderboardResponse };

const LEADERBOARD_RANKED_LIMIT = 10;
/**
 * Old clients cached 50-row boards. Anything above this is treated as stale and
 * refetched — keep the threshold well above limit+showcase so we never loop.
 */
const LEADERBOARD_RANKED_CACHE_MAX = 40;
/** Show everyone currently training, not just the top 10. */
const LIVE_LEADERBOARD_LIMIT = 1000;

function isOversizedRankedCache(
  data: LeaderboardResponse | LiveWorkoutLeaderboardResponse | null | undefined,
): boolean {
  return (
    data != null &&
    "entries" in data &&
    data.entries.length > LEADERBOARD_RANKED_CACHE_MAX
  );
}

/** Hide raw backend/PostgREST dumps from the Score/Streak empty state. */
function friendlyLeaderboardError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const text = raw.trim();
  if (!text) {
    return "Couldn't load the leaderboard. Please try again.";
  }
  const technical =
    text.includes("JSON could not be generated") ||
    text.includes("'message':") ||
    text.includes('"message":') ||
    text.includes("Bad Request") ||
    text.includes("Traceback") ||
    /\{.*code.*\}/.test(text);
  if (technical || text.length > 160) {
    return "Couldn't load the leaderboard. Please try again.";
  }
  return text;
}

const _cache: Partial<Record<CacheMode, LeaderboardData["data"] | null>> = {};
/** When each mode was last written — used to refetch after admin/server changes. */
const _cacheAt: Partial<Record<CacheMode, number>> = {};
/** Bumped on invalidate so stale in-flight responses cannot repopulate cache. */
const _fetchGeneration: Partial<Record<CacheMode, number>> = {};
const CACHE_TTL_MS = 30_000;
const _inflight: Partial<
  Record<CacheMode, Promise<LeaderboardData["data"]> | null>
> = {};
const _subscribers = new Set<() => void>();
const _workoutRefreshTimers = new Set<ReturnType<typeof setTimeout>>();

function bumpFetchGeneration(mode: CacheMode): number {
  const next = (_fetchGeneration[mode] ?? 0) + 1;
  _fetchGeneration[mode] = next;
  return next;
}

function isCacheFresh(mode: CacheMode): boolean {
  const at = _cacheAt[mode];
  if (at == null) {
    return false;
  }
  return Date.now() - at < CACHE_TTL_MS;
}

function notifySubscribers(): void {
  _subscribers.forEach((listener) => listener());
}

function normalizeLiveLeaderboardResponse(
  response: LiveWorkoutLeaderboardResponse,
): LiveWorkoutLeaderboardResponse {
  const entries = sortLiveLeaderboardEntries(response.entries ?? []);
  const pinned = response.current_user_entry;
  if (!pinned) {
    return { ...response, entries };
  }
  const pinnedInList = entries.find((entry) => entry.user_id === pinned.user_id);
  return {
    ...response,
    entries,
    current_user_entry: pinnedInList ?? {
      ...pinned,
      rank: entries.length + 1,
    },
  };
}

function fetchAndCache(
  accessToken: string | null,
  mode: CacheMode,
): Promise<LeaderboardData["data"]> {
  const inflight = _inflight[mode];
  if (inflight) {
    return inflight;
  }

  const generation = _fetchGeneration[mode] ?? 0;

  if (USE_DEV_MOCK_DATA) {
    const mock =
      mode === "live"
        ? getMockLeaderboardData("live")
        : getMockLeaderboardData(mode);
    _cache[mode] = mock;
    _cacheAt[mode] = Date.now();
    return Promise.resolve(mock);
  }

  if (mode !== "live" && isOversizedRankedCache(_cache[mode] as LeaderboardResponse)) {
    delete _cache[mode];
    delete _cacheAt[mode];
  }

  if (!accessToken) {
    return Promise.reject(new Error("Sign in to view the leaderboard."));
  }

  const request =
    mode === "live"
      ? fetchLiveWorkoutLeaderboard(accessToken, { limit: LIVE_LEADERBOARD_LIMIT })
      : fetchStreakLeaderboard(accessToken, {
          limit: LEADERBOARD_RANKED_LIMIT,
          metric: mode,
        });

  const promise = request
    .then((result) => {
      if ((_fetchGeneration[mode] ?? 0) !== generation) {
        return result;
      }
      const normalized =
        mode === "live"
          ? normalizeLiveLeaderboardResponse(result as LiveWorkoutLeaderboardResponse)
          : result;
      _cache[mode] = normalized;
      _cacheAt[mode] = Date.now();
      return normalized;
    })
    .finally(() => {
      if (_inflight[mode] === promise) {
        _inflight[mode] = null;
      }
    });

  _inflight[mode] = promise;
  return promise;
}

function invalidateMode(mode: CacheMode): void {
  delete _cache[mode];
  delete _cacheAt[mode];
  bumpFetchGeneration(mode);
  _inflight[mode] = null;
  notifySubscribers();
}

function refreshRankedMode(accessToken: string | null, mode: RankedMode): void {
  invalidateMode(mode);
  notifySubscribers();
  if (!accessToken && !USE_DEV_MOCK_DATA) {
    return;
  }
  void fetchAndCache(accessToken, mode)
    .then(() => notifySubscribers())
    .catch(() => notifySubscribers());
}

/** Clears cache and prefetches score + streak ranks. */
export function refreshStreakLeaderboard(accessToken: string | null): void {
  refreshRankedMode(accessToken, "score");
  refreshRankedMode(accessToken, "streak");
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

/** Force-refresh score/streak/live boards after a workout is logged. */
export function refreshLeaderboardAfterWorkout(accessToken: string | null): void {
  refreshLeaderboardCaches(accessToken);
  if (!accessToken && !USE_DEV_MOCK_DATA) {
    return;
  }
  for (const delayMs of [1500, 4000]) {
    const timer = setTimeout(() => {
      _workoutRefreshTimers.delete(timer);
      refreshLeaderboardCaches(accessToken);
    }, delayMs);
    _workoutRefreshTimers.add(timer);
  }
}

/** Read-through access to the in-memory score/streak leaderboard cache. */
export function getCachedLeaderboard(
  mode: LeaderboardMode,
): LeaderboardResponse | null | undefined {
  return _cache[mode] as LeaderboardResponse | null | undefined;
}

export function useLeaderboard(
  accessToken: string | null,
  mode: LeaderboardMode = "streak",
): {
  data: LeaderboardResponse | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const cached = _cache[mode] as LeaderboardResponse | null | undefined;
  const [data, setData] = useState<LeaderboardResponse | null>(cached ?? null);
  const [isLoading, setIsLoading] = useState(
    (Boolean(accessToken) || USE_DEV_MOCK_DATA) && cached === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => {
    refreshRankedMode(accessToken, mode);
  }, [accessToken, mode]);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    _subscribers.add(listener);
    return () => {
      _subscribers.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!accessToken && !USE_DEV_MOCK_DATA) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    const modeCache = _cache[mode] as LeaderboardResponse | null | undefined;
    if (
      modeCache != null &&
      isOversizedRankedCache(modeCache)
    ) {
      delete _cache[mode];
      delete _cacheAt[mode];
    }

    const freshCache = _cache[mode] as LeaderboardResponse | null | undefined;
    if (freshCache !== undefined && isCacheFresh(mode)) {
      setData(freshCache);
      setIsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setIsLoading(freshCache === undefined);
    setError(null);
    if (freshCache !== undefined) {
      setData(freshCache);
    }

    void fetchAndCache(accessToken, mode)
      .then((result) => {
        if (!cancelled) {
          setData(result as LeaderboardResponse);
          setIsLoading(false);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(friendlyLeaderboardError(err));
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, mode, tick]);

  return { data, isLoading, error, refresh };
}
