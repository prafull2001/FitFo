import { useCallback, useEffect, useState } from "react";

import { ApiError, fetchCommunityStreakLeaderboard } from "../lib/api";
import type { LeaderboardResponse } from "../types";

const DEFAULT_COMMUNITY_LEADERBOARD_LIMIT = 5;

function capLeaderboardEntries(
  response: LeaderboardResponse,
  limit: number,
): LeaderboardResponse {
  return {
    ...response,
    entries: response.entries.slice(0, limit),
  };
}

export function useCommunityLeaderboard(
  accessToken: string | null | undefined,
  communityId: string | null | undefined,
  options?: { limit?: number; initialData?: LeaderboardResponse | null },
) {
  const initialData = options?.initialData ?? null;
  const limit = options?.limit ?? DEFAULT_COMMUNITY_LEADERBOARD_LIMIT;
  const [data, setData] = useState<LeaderboardResponse | null>(
    initialData ? capLeaderboardEntries(initialData, limit) : null,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    setData(initialData ? capLeaderboardEntries(initialData, limit) : null);
    setUnsupported(false);
    setError(null);
  }, [communityId, initialData, limit]);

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
      setData(capLeaderboardEntries(initialData, limit));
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
        limit,
      });
      setData(capLeaderboardEntries(response, limit));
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
  }, [accessToken, communityId, initialData, limit]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, isLoading, error, unsupported, refresh };
}
