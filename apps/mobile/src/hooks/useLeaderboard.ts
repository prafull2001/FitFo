import { useCallback, useEffect, useState } from "react";
import type { LeaderboardResponse } from "../types";
import { fetchLiftLeaderboard } from "../lib/api";

// Module-level session cache keyed by exercise filter — keeps the board
// instant when reopening the FAB within a session.
const _cache: Record<string, LeaderboardResponse> = {};

function cacheKeyFor(exercise: string | null): string {
  return exercise?.trim().toLowerCase() || "overall";
}

export function useLeaderboard(
  accessToken: string | null,
  exercise: string | null,
): {
  data: LeaderboardResponse | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const cacheKey = cacheKeyFor(exercise);
  const [data, setData] = useState<LeaderboardResponse | null>(
    _cache[cacheKey] ?? null,
  );
  const [isLoading, setIsLoading] = useState(
    Boolean(accessToken) && _cache[cacheKey] === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const refresh = useCallback(() => {
    delete _cache[cacheKey];
    setRefreshNonce((nonce) => nonce + 1);
  }, [cacheKey]);

  useEffect(() => {
    if (!accessToken) {
      setData(null);
      setIsLoading(false);
      return;
    }

    if (_cache[cacheKey] !== undefined) {
      setData(_cache[cacheKey]);
      setIsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    (async () => {
      try {
        const result = await fetchLiftLeaderboard(accessToken, {
          exercise,
          limit: 50,
        });
        _cache[cacheKey] = result;
        if (!cancelled) {
          setData(result);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load leaderboard.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken, cacheKey, exercise, refreshNonce]);

  return { data, isLoading, error, refresh };
}
