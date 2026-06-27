import { useCallback, useEffect, useSyncExternalStore } from "react";

import { getCreatorWorkouts } from "../lib/api";
import {
  buildCreatorWorkoutCatalogFromApi,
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

// Start empty — coaches are the admin ``creators`` rows (/creator-workouts).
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
      const data = await getCreatorWorkouts();
      snapshot = {
        catalog: buildCreatorWorkoutCatalogFromApi(data.creators),
        loading: false,
        error: null,
      };
    } catch (err) {
      snapshot = {
        catalog: [],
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

// Warm the shared cache once per app session.
void loadCoaches();

/**
 * Loads coaches from the admin creators library (`/creator-workouts`) and maps
 * them into the CreatorWorkoutCatalog shape the Discover screen consumes.
 * Module-level cache so every consumer shares one fetch.
 */
export function useCoachingCoaches(): UseCoachingCoachesReturn {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!state.loading && !inflight) {
      return;
    }
    void loadCoaches();
  }, [state.loading]);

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
