import { useCallback, useEffect, useMemo, useState } from "react";
import { addFriend, fetchFriends, removeFriend } from "../lib/api";
import type { FriendEntry } from "../types";

let _cache: FriendEntry[] | null = null;
let _inflight: Promise<FriendEntry[]> | null = null;
const _subscribers = new Set<() => void>();

function notifySubscribers(): void {
  _subscribers.forEach((listener) => listener());
}

function fetchAndCache(accessToken: string): Promise<FriendEntry[]> {
  if (_inflight) {
    return _inflight;
  }
  const promise = fetchFriends(accessToken)
    .then((result) => {
      _cache = result.friends ?? [];
      return _cache;
    })
    .finally(() => {
      _inflight = null;
    });
  _inflight = promise;
  return promise;
}

export function useFriends(accessToken: string | null): {
  friends: FriendEntry[];
  friendIds: Set<string>;
  isLoading: boolean;
  error: string | null;
  addFriendEntry: (entry: FriendEntry) => Promise<void>;
  removeFriendEntry: (userId: string) => Promise<void>;
  refresh: () => void;
} {
  const [friends, setFriends] = useState<FriendEntry[]>(_cache ?? []);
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
      setFriends([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (_cache != null) {
      setFriends(_cache);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void fetchAndCache(accessToken)
      .then((result) => {
        if (!cancelled) {
          setFriends(result);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load friends.",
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

  const addFriendEntry = useCallback(
    async (entry: FriendEntry) => {
      if (!accessToken) {
        throw new Error("Sign in to add friends.");
      }
      const previous = _cache ?? [];
      _cache = [
        entry,
        ...previous.filter((friend) => friend.user_id !== entry.user_id),
      ];
      notifySubscribers();
      try {
        await addFriend(accessToken, entry.user_id);
      } catch (err) {
        _cache = previous;
        notifySubscribers();
        throw err;
      }
    },
    [accessToken],
  );

  const removeFriendEntry = useCallback(
    async (userId: string) => {
      if (!accessToken) {
        throw new Error("Sign in to manage friends.");
      }
      const previous = _cache ?? [];
      _cache = previous.filter((friend) => friend.user_id !== userId);
      notifySubscribers();
      try {
        await removeFriend(accessToken, userId);
      } catch (err) {
        _cache = previous;
        notifySubscribers();
        throw err;
      }
    },
    [accessToken],
  );

  const refresh = useCallback(() => {
    _cache = null;
    notifySubscribers();
  }, []);

  const friendIds = useMemo(
    () => new Set(friends.map((friend) => friend.user_id)),
    [friends],
  );

  return {
    friends,
    friendIds,
    isLoading,
    error,
    addFriendEntry,
    removeFriendEntry,
    refresh,
  };
}
