import { useCallback, useEffect, useMemo, useState } from "react";
import {
  acceptFriendRequest,
  cancelFriendRequest,
  declineFriendRequest,
  fetchFriendRequests,
  sendFriendRequest,
} from "../lib/api";
import type { FriendRequestEntry } from "../types";

let _cache: { incoming: FriendRequestEntry[]; outgoing: FriendRequestEntry[] } | null =
  null;
let _inflight: Promise<{
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
}> | null = null;
const _subscribers = new Set<() => void>();

function notifySubscribers(): void {
  _subscribers.forEach((listener) => listener());
}

function fetchAndCache(accessToken: string) {
  if (_inflight) {
    return _inflight;
  }
  const promise = fetchFriendRequests(accessToken)
    .then((result) => {
      _cache = {
        incoming: result.incoming ?? [],
        outgoing: result.outgoing ?? [],
      };
      return _cache;
    })
    .finally(() => {
      _inflight = null;
    });
  _inflight = promise;
  return promise;
}

export function useFriendRequests(accessToken: string | null): {
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
  pendingCount: number;
  isLoading: boolean;
  error: string | null;
  sendRequest: (userId: string) => Promise<void>;
  acceptRequest: (fromUserId: string) => Promise<void>;
  declineRequest: (fromUserId: string) => Promise<void>;
  cancelRequest: (toUserId: string) => Promise<void>;
  refresh: () => void;
} {
  const [incoming, setIncoming] = useState<FriendRequestEntry[]>(
    _cache?.incoming ?? [],
  );
  const [outgoing, setOutgoing] = useState<FriendRequestEntry[]>(
    _cache?.outgoing ?? [],
  );
  const [isLoading, setIsLoading] = useState(
    Boolean(accessToken) && _cache == null,
  );
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    _subscribers.add(listener);
    return () => {
      _subscribers.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!accessToken) {
      setIncoming([]);
      setOutgoing([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (_cache != null) {
      setIncoming(_cache.incoming);
      setOutgoing(_cache.outgoing);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);
    void fetchAndCache(accessToken)
      .then((result) => {
        if (!cancelled) {
          setIncoming(result.incoming);
          setOutgoing(result.outgoing);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load friend requests.",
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

  const refresh = useCallback(() => {
    _cache = null;
    notifySubscribers();
  }, []);

  const sendRequest = useCallback(
    async (userId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to send friend requests.");
      }
      await sendFriendRequest(accessToken, userId);
      refresh();
    },
    [accessToken, refresh],
  );

  const acceptRequest = useCallback(
    async (fromUserId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to accept friend requests.");
      }
      await acceptFriendRequest(accessToken, fromUserId);
      refresh();
    },
    [accessToken, refresh],
  );

  const declineRequest = useCallback(
    async (fromUserId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to decline friend requests.");
      }
      await declineFriendRequest(accessToken, fromUserId);
      refresh();
    },
    [accessToken, refresh],
  );

  const cancelRequest = useCallback(
    async (toUserId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to manage friend requests.");
      }
      await cancelFriendRequest(accessToken, toUserId);
      refresh();
    },
    [accessToken, refresh],
  );

  const pendingCount = useMemo(() => incoming.length, [incoming.length]);

  return {
    incoming,
    outgoing,
    pendingCount,
    isLoading,
    error,
    sendRequest,
    acceptRequest,
    declineRequest,
    cancelRequest,
    refresh,
  };
}
