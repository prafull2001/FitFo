import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { getCoachingCoaches, getCreatorWorkouts } from "../lib/api";
import {
  mergeCoachingAndCreatorCatalogs,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";

export interface UseCoachingCoachesReturn {
  catalog: CreatorWorkoutCatalog[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

type CatalogSnapshot = {
  catalog: CreatorWorkoutCatalog[];
  loading: boolean;
  error: string | null;
};

let snapshot: CatalogSnapshot = {
  catalog: [],
  loading: true,
  error: null,
};

let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): CatalogSnapshot {
  return snapshot;
}

async function loadCoaches({ force = false }: { force?: boolean } = {}) {
  if (inflight && !force) {
    return inflight;
  }

  inflight = (async () => {
    try {
      const [coachingData, workoutData] = await Promise.all([
        getCoachingCoaches(),
        getCreatorWorkouts(),
      ]);
      snapshot = {
        catalog: mergeCoachingAndCreatorCatalogs(
          coachingData.coaches,
          workoutData.creators,
        ),
        loading: false,
        error: null,
      };
    } catch (err) {
      snapshot = {
        catalog: snapshot.catalog,
        loading: false,
        error: err instanceof Error ? err.message : "Failed to load coaches",
      };
    } finally {
      inflight = null;
      emit();
    }
  })();

  return inflight;
}

void loadCoaches();

export async function refetchCoachingCoaches(): Promise<void> {
  await loadCoaches({ force: true });
}

/**
 * Loads coaches from the coaching admin roster merged with the creators
 * library (programs + featured ordering). Module-level cache so every consumer
 * shares one fetch.
 */
export function useCoachingCoaches(): UseCoachingCoachesReturn {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!state.loading && !inflight) {
      return;
    }
    void loadCoaches();
  }, [state.loading]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active" && snapshot.error) {
        void loadCoaches({ force: true });
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!state.error) {
      return;
    }
    const id = setInterval(() => {
      void loadCoaches({ force: true });
    }, 30_000);
    return () => clearInterval(id);
  }, [state.error]);

  const refetch = useCallback(async () => {
    await loadCoaches({ force: true });
  }, []);

  return {
    catalog: state.catalog,
    loading: state.loading,
    error: state.error,
    refetch,
  };
}
