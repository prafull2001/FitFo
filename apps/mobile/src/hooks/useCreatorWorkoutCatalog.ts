import { useCallback, useEffect, useSyncExternalStore } from "react";

import { getCreatorWorkouts } from "../lib/api";
import {
  CREATOR_WORKOUT_CATALOG,
  buildCreatorWorkoutCatalogFromApi,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";

export interface UseCreatorWorkoutCatalogReturn {
  catalog: CreatorWorkoutCatalog[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

const BUNDLED_CATALOG: CreatorWorkoutCatalog[] = [...CREATOR_WORKOUT_CATALOG];

type CatalogSnapshot = {
  catalog: CreatorWorkoutCatalog[];
  loading: boolean;
  error: string | null;
};

let snapshot: CatalogSnapshot = {
  catalog: BUNDLED_CATALOG,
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

async function loadCatalog({ force = false }: { force?: boolean } = {}) {
  if (inflight && !force) {
    return inflight;
  }

  inflight = (async () => {
    try {
      const data = await getCreatorWorkouts();
      const built = buildCreatorWorkoutCatalogFromApi(data.creators);
      snapshot = {
        catalog: built.length > 0 ? built : BUNDLED_CATALOG,
        loading: false,
        error: null,
      };
    } catch (err) {
      snapshot = {
        catalog: BUNDLED_CATALOG,
        loading: false,
        error: err instanceof Error ? err.message : "Failed to load creators",
      };
    } finally {
      inflight = null;
      emit();
    }
  })();

  return inflight;
}

// Warm the shared cache once per app session.
void loadCatalog();

/**
 * Loads the admin-curated creator workouts from the backend and maps them to
 * the CreatorWorkoutCatalog shape the screens already consume.
 *
 * Uses a module-level cache so every screen shares one fetch and the bundled
 * catalog is shown immediately (no empty → loading → API avatar flicker).
 */
export function useCreatorWorkoutCatalog(): UseCreatorWorkoutCatalogReturn {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!state.loading && !inflight) {
      return;
    }
    void loadCatalog();
  }, [state.loading]);

  const refetch = useCallback(async () => {
    await loadCatalog({ force: true });
  }, []);

  return {
    catalog: state.catalog,
    loading: state.loading,
    error: state.error,
    refetch,
  };
}
