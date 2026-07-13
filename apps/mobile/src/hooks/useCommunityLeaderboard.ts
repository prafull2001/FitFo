import { useCallback, useEffect, useState } from "react";

import { fetchCommunityStreakLeaderboard } from "../lib/api";
import type { LeaderboardResponse } from "../types";

export function useCommunityLeaderboard(
  accessToken: string | null | undefined,
  communityId: string | null | undefined,
  options?: { limit?: number },
) {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const token = accessToken?.trim();
    const community = communityId?.trim();
    if (!token || !community) {
      setData(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetchCommunityStreakLeaderboard(token, community, options);
      setData(response);
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Failed to load community leaderboard.");
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, communityId, options?.limit]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, isLoading, error, refresh };
}
