import { useCallback, useEffect, useRef, useState } from "react";

import {
  ApiError,
  fetchPublicChallenges,
  isAuthInfrastructureError,
  joinPublicChallenge,
  leavePublicChallenge,
} from "../lib/api";
import type { PublicChallengeDetail, PublicChallengeSummary } from "../types";

type UsePublicChallengesOptions = {
  /** When false, skip auto-fetch until the Challenges tab is shown. */
  enabled?: boolean;
};

export function usePublicChallenges(
  accessToken: string | null,
  options: UsePublicChallengesOptions = {},
) {
  const enabled = options.enabled ?? true;
  const [challenges, setChallenges] = useState<PublicChallengeSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!accessToken) {
      setChallenges([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const flight = ++inFlightRef.current;
    setIsLoading(true);
    setError(null);

    const attempt = async (isRetry: boolean) => {
      try {
        const result = await fetchPublicChallenges(accessToken);
        if (!mountedRef.current || flight !== inFlightRef.current) return;
        setChallenges(Array.isArray(result?.challenges) ? result.challenges : []);
        setError(null);
      } catch (err) {
        if (!mountedRef.current || flight !== inFlightRef.current) return;
        // One quiet retry for cold-start / transient transport failures.
        if (!isRetry && isAuthInfrastructureError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          if (!mountedRef.current || flight !== inFlightRef.current) return;
          return attempt(true);
        }
        const message =
          err instanceof Error ? err.message : "Failed to load challenges.";
        const status = err instanceof ApiError ? err.status : undefined;
        console.warn("[Challenges] load failed", { message, status, err });
        setError(message);
      } finally {
        if (mountedRef.current && flight === inFlightRef.current) {
          setIsLoading(false);
        }
      }
    };

    await attempt(false);
  }, [accessToken]);

  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    void refresh();
  }, [enabled, refresh]);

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
