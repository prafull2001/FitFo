import { useCallback, useEffect, useSyncExternalStore } from "react";

import {
  creatorMatchesFollow,
  migrateGuestFollowsToUser,
  readFollowedCreators,
  writeFollowedCreators,
  type FollowedCreatorRef,
} from "../lib/followedCreatorsStorage";

type FollowSnapshot = {
  refs: FollowedCreatorRef[];
  ready: boolean;
};

const stores = new Map<string, FollowSnapshot>();
const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<void>>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function ensureSnapshot(userId: string): FollowSnapshot {
  let snapshot = stores.get(userId);
  if (!snapshot) {
    snapshot = { refs: [], ready: false };
    stores.set(userId, snapshot);
  }
  return snapshot;
}

function refsEqual(
  left: FollowedCreatorRef[],
  right: FollowedCreatorRef[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every(
    (ref, index) =>
      ref.id === right[index]?.id && ref.handle === right[index]?.handle,
  );
}

function commitSnapshot(
  userId: string,
  refs: FollowedCreatorRef[],
  ready = true,
) {
  const current = ensureSnapshot(userId);
  if (current.ready === ready && refsEqual(current.refs, refs)) {
    return;
  }
  // Replace the snapshot object so useSyncExternalStore sees a new reference.
  stores.set(userId, { refs, ready });
  emit();
}

async function ensureLoaded(userId: string) {
  const snapshot = ensureSnapshot(userId);
  if (snapshot.ready) {
    return;
  }

  const existing = inflight.get(userId);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      if (userId !== "guest") {
        await migrateGuestFollowsToUser(userId);
      }
      const refs = await readFollowedCreators(userId);
      commitSnapshot(userId, refs, true);
    } catch {
      const snap = ensureSnapshot(userId);
      commitSnapshot(userId, snap.refs, true);
    }
  })().finally(() => {
    inflight.delete(userId);
  });

  inflight.set(userId, promise);
  return promise;
}

export function useFollowedCreators(userId: string | null | undefined) {
  const key = userId?.trim() || "guest";

  const getSnapshot = useCallback(() => ensureSnapshot(key), [key]);

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void ensureLoaded(key);
  }, [key]);

  const isFollowing = useCallback(
    (creator: { id: string; handle: string }) =>
      creatorMatchesFollow(creator, snapshot.refs),
    [snapshot.refs],
  );

  const setFollowing = useCallback(
    async (
      creator: { id: string; handle: string },
      following: boolean,
    ) => {
      const current = ensureSnapshot(key);
      const normalized = {
        id: creator.id.trim(),
        handle: creator.handle.replace(/^@/, "").trim().toLowerCase(),
      };
      const next = following
        ? [
            ...current.refs.filter(
              (ref) => !creatorMatchesFollow(normalized, [ref]),
            ),
            normalized,
          ]
        : current.refs.filter(
            (ref) => !creatorMatchesFollow(normalized, [ref]),
          );

      commitSnapshot(key, next, true);
      await writeFollowedCreators(key, next);
    },
    [key],
  );

  const toggleFollowing = useCallback(
    async (creator: { id: string; handle: string }) => {
      const current = ensureSnapshot(key);
      const next = !creatorMatchesFollow(creator, current.refs);
      await setFollowing(creator, next);
    },
    [key, setFollowing],
  );

  return {
    followedRefs: snapshot.refs,
    followedIds: snapshot.refs.map((ref) => ref.id),
    ready: snapshot.ready,
    isFollowing,
    setFollowing,
    toggleFollowing,
  };
}
