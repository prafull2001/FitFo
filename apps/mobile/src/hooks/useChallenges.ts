import { useCallback, useEffect, useRef, useState } from "react";

import {
  acceptChallenge,
  createChallenge,
  declineChallenge,
  fetchChallenges,
} from "../lib/api";
import type {
  ChallengeCreateRequest,
  ChallengeDetail,
  ChallengeListResponse,
  ChallengeRecord,
} from "../types";

export function useChallenges(accessToken: string | null) {
  const [data, setData] = useState<ChallengeListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(accessToken));
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    if (!accessToken) {
      setData(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchChallenges(accessToken);
      if (mountedRef.current) setData(result);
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

  const create = useCallback(
    async (body: ChallengeCreateRequest): Promise<ChallengeDetail> => {
      if (!accessToken) {
        throw new Error("Sign in to create a challenge.");
      }
      setIsMutating(true);
      try {
        const created = await createChallenge(accessToken, body);
        await refresh();
        return created;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const accept = useCallback(
    async (challengeId: string): Promise<ChallengeDetail> => {
      if (!accessToken) {
        throw new Error("Sign in to accept a challenge.");
      }
      setIsMutating(true);
      try {
        const detail = await acceptChallenge(accessToken, challengeId);
        await refresh();
        return detail;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const decline = useCallback(
    async (challengeId: string): Promise<ChallengeRecord> => {
      if (!accessToken) {
        throw new Error("Sign in to decline a challenge.");
      }
      setIsMutating(true);
      try {
        const updated = await declineChallenge(accessToken, challengeId);
        await refresh();
        return updated;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  return {
    challenges: data?.challenges ?? [],
    hostedCount: data?.hosted_count ?? 0,
    joinedCount: data?.joined_count ?? 0,
    createLimit: data?.create_limit ?? null,
    joinLimit: data?.join_limit ?? null,
    canCreate: data?.can_create ?? true,
    canJoin: data?.can_join ?? true,
    isLoading,
    error,
    isMutating,
    refresh,
    create,
    accept,
    decline,
  };
}
