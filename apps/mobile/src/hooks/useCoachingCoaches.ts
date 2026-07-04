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
  loading: false,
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
    const hadCatalog = snapshot.catalog.length > 0;
    snapshot = {
      ...snapshot,
      loading: !hadCatalog,
      error: null,
    };
    emit();

    let coachingCoaches: CoachingCoachApi[] = [];
    let creatorRows: CreatorWorkoutApiCreator[] = [];
    let coachingError: string | null = null;
    let libraryError: string | null = null;

    try {
      const [coachingResult, libraryResult] = await Promise.allSettled([
        getCoachingCoaches(),
        getCreatorWorkouts(),
      ]);

      if (coachingResult.status === "fulfilled") {
        coachingCoaches = coachingResult.value.coaches ?? [];
      } else {
        coachingError = errorMessage(coachingResult.reason);
      }

      if (libraryResult.status === "fulfilled") {
        creatorRows = libraryResult.value.creators ?? [];
      } else {
        libraryError = errorMessage(libraryResult.reason);
      }

      let catalog: CreatorWorkoutCatalog[] = hadCatalog ? snapshot.catalog : [];
      if (coachingCoaches.length > 0 || creatorRows.length > 0) {
        try {
          catalog = mergeCoachingAndCreatorCatalogs(coachingCoaches, creatorRows);
        } catch {
          catalog =
            coachingCoaches.length > 0
              ? buildCatalogFromCoachingCoaches(coachingCoaches)
              : hadCatalog
                ? snapshot.catalog
                : [];
        }
      }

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
    void loadCoaches();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (
        next === "active" &&
        (snapshot.error || (snapshot.catalog.length === 0 && !snapshot.loading))
      ) {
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
