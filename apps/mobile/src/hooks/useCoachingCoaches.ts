import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { getCoachingCoaches, getCreatorWorkouts } from "../lib/api";
import type { CoachingCoachApi, CreatorWorkoutApiCreator } from "../lib/api";
import {
  buildCatalogFromCoachingCoaches,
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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Failed to load coaches";
}

async function loadCoaches({ force = false }: { force?: boolean } = {}) {
  if (inflight && !force) {
    return inflight;
  }

  inflight = (async () => {
    snapshot = { ...snapshot, loading: true, error: null };
    emit();

    let coachingCoaches: CoachingCoachApi[] = [];
    let creatorRows: CreatorWorkoutApiCreator[] = [];
    let coachingError: string | null = null;
    let libraryError: string | null = null;

    try {
      try {
        const coachingData = await getCoachingCoaches();
        coachingCoaches = coachingData.coaches ?? [];
        if (coachingCoaches.length > 0) {
          snapshot = {
            catalog: buildCatalogFromCoachingCoaches(coachingCoaches),
            loading: true,
            error: null,
          };
          emit();
        }
      } catch (err) {
        coachingError = errorMessage(err);
      }

      try {
        const workoutData = await getCreatorWorkouts();
        creatorRows = workoutData.creators ?? [];
      } catch (err) {
        libraryError = errorMessage(err);
      }

      const catalog =
        coachingCoaches.length > 0 || creatorRows.length > 0
          ? mergeCoachingAndCreatorCatalogs(coachingCoaches, creatorRows)
          : snapshot.catalog;

      snapshot = {
        catalog,
        loading: false,
        error: catalog.length > 0 ? null : coachingError ?? libraryError,
      };
    } catch (err) {
      snapshot = {
        catalog: snapshot.catalog,
        loading: false,
        error: errorMessage(err),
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
