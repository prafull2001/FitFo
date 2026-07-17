import { useCallback, useEffect, useRef, useState } from "react";

import {
  acceptFriendChallenge,
  createFriendChallenge,
  declineFriendChallenge,
  fetchFriendChallenges,
  inviteFriendsWorkoutTogether,
} from "../lib/api";
import type {
  FriendChallengeCreateRequest,
  FriendChallengeListResponse,
  FriendChallengeRecord,
  WorkoutTogetherInviteRequest,
} from "../types";

export function useFriendChallenges(accessToken: string | null) {
  const [data, setData] = useState<FriendChallengeListResponse | null>(null);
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
      const result = await fetchFriendChallenges(accessToken);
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

  const createChallenge = useCallback(
    async (body: FriendChallengeCreateRequest): Promise<FriendChallengeRecord> => {
      if (!accessToken) {
        throw new Error("Sign in to send a challenge.");
      }
      setIsMutating(true);
      try {
        const created = await createFriendChallenge(accessToken, body);
        await refresh();
        return created;
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const acceptChallenge = useCallback(
    async (challengeId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to accept a challenge.");
      }
      setIsMutating(true);
      try {
        await acceptFriendChallenge(accessToken, challengeId);
        await refresh();
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const declineChallenge = useCallback(
    async (challengeId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to decline a challenge.");
      }
      setIsMutating(true);
      try {
        await declineFriendChallenge(accessToken, challengeId);
        await refresh();
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken, refresh],
  );

  const inviteWorkoutTogether = useCallback(
    async (body: WorkoutTogetherInviteRequest) => {
      if (!accessToken) {
        throw new Error("Sign in to invite friends.");
      }
      setIsMutating(true);
      try {
        await inviteFriendsWorkoutTogether(accessToken, body);
      } finally {
        setIsMutating(false);
      }
    },
    [accessToken],
  );

  return {
    challenges: data?.challenges ?? [],
    sentCount: data?.sent_count ?? 0,
    sentLimit: data?.sent_limit ?? null,
    canSendMore: data?.can_send_more ?? true,
    isLoading,
    error,
    isMutating,
    refresh,
    createChallenge,
    acceptChallenge,
    declineChallenge,
    inviteWorkoutTogether,
  };
}
