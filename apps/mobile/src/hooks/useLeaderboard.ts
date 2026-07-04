import { useCallback, useEffect, useState } from "react";
import type { LeaderboardResponse } from "../types";
import { fetchStreakLeaderboard } from "../lib/api";

let _cache: LeaderboardResponse | null | undefined;
let _inflight: Promise<LeaderboardResponse> | null = null;
const _subscribers = new Set<() => void>();

function notifySubscribers(): void {
  _subscribers.forEach((listener) => listener());
}

function fetchAndCache(accessToken: string): Promise<LeaderboardResponse> {
  if (_inflight) {
    return _inflight;
  }
  _inflight = fetchStreakLeaderboard(accessToken, { limit: 50 })
    .then((result) => {
      _cache = result;
      return result;
    })
    .finally(() => {
      _inflight = null;
    });
  return _inflight;
}

/** Clears cache and prefetches — used by the draggable FAB pull-to-refresh gesture. */
export function refreshStreakLeaderboard(accessToken: string | null): void {
  _cache = undefined;
  notifySubscribers();
  if (!accessToken) {
    return;
  }
  void fetchAndCache(accessToken)
    .then(() => notifySubscribers())
    .catch(() => notifySubscribers());
}

export function useLeaderboard(accessToken: string | null): {
  data: LeaderboardResponse | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [data, setData] = useState<LeaderboardResponse | null>(_cache ?? null);
  const [isLoading, setIsLoading] = useState(
    Boolean(accessToken) && _cache === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => {
    refreshStreakLeaderboard(accessToken);
  }, [accessToken]);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    _subscribers.add(listener);
    return () => {
      _subscribers.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!accessToken) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (_cache !== undefined) {
      setData(_cache);
      setIsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void fetchAndCache(accessToken)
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
  }, [accessToken, tick]);

  return { data, isLoading, error, refresh };
}
