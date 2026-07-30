import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchPublicChallenges,
  joinPublicChallenge,
  leavePublicChallenge,
} from "../lib/api";
import type { PublicChallengeDetail, PublicChallengeSummary } from "../types";

export function usePublicChallenges(accessToken: string | null) {
  const [challenges, setChallenges] = useState<PublicChallengeSummary[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(accessToken));
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    if (!accessToken) {
      setChallenges([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchPublicChallenges(accessToken);
      if (mountedRef.current) setChallenges(result.challenges);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Failed to load challenges.");
      }
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const join = useCallback(
    async (challengeId: string): Promise<PublicChallengeDetail> => {
      if (!accessToken) {
        throw new Error("Sign in to join a challenge.");
      }
      setIsMutating(true);
      try {
        const detail = await joinPublicChallenge(accessToken, challengeId);
        await refresh();
        return detail;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const leave = useCallback(
    async (challengeId: string): Promise<PublicChallengeDetail> => {
      if (!accessToken) {
        throw new Error("Sign in to leave a challenge.");
      }
      setIsMutating(true);
      try {
        const detail = await leavePublicChallenge(accessToken, challengeId);
        await refresh();
        return detail;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  return {
    challenges,
    isLoading,
    error,
    isMutating,
    refresh,
    join,
    leave,
  };
}
