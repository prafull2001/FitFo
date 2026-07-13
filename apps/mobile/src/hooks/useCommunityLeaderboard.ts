import { useCallback, useEffect, useState } from "react";

import { ApiError, fetchCommunityStreakLeaderboard } from "../lib/api";
import type { LeaderboardResponse } from "../types";

export function useCommunityLeaderboard(
  accessToken: string | null | undefined,
  communityId: string | null | undefined,
  options?: { limit?: number; initialData?: LeaderboardResponse | null },
) {
  const initialData = options?.initialData ?? null;
  const [data, setData] = useState<LeaderboardResponse | null>(initialData);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    setData(initialData);
    setUnsupported(false);
    setError(null);
  }, [communityId, initialData]);

  const refresh = useCallback(async () => {
    const token = accessToken?.trim();
    const community = communityId?.trim();
    if (!token || !community) {
      setData(null);
      setError(null);
      setUnsupported(false);
      setIsLoading(false);
      return;
    }

    if (initialData) {
      setData(initialData);
      setError(null);
      setUnsupported(false);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    setUnsupported(false);
    try {
      const response = await fetchCommunityStreakLeaderboard(token, community, {
        limit: options?.limit,
      });
      setData(response);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setData(null);
        setError(null);
        setUnsupported(true);
        return;
      }
      setData(null);
      setError(err instanceof Error ? err.message : "Failed to load community leaderboard.");
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, communityId, initialData, options?.limit]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, isLoading, error, unsupported, refresh };
}
