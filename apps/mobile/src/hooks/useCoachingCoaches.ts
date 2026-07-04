import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { getApiBaseUrl, getCoachingCoaches, getCreatorWorkouts } from "../lib/api";
import type { CoachingCoachApi, CreatorWorkoutApiCreator } from "../lib/api";
import {
  readCoachingCoachesCache,
  writeCoachingCoachesCache,
} from "../lib/coachingCoachesCache";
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
let cacheHydrateStarted = false;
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

function buildCatalogFromSources(
  coachingCoaches: CoachingCoachApi[],
  creatorRows: CreatorWorkoutApiCreator[],
  fallbackCatalog: CreatorWorkoutCatalog[],
): CreatorWorkoutCatalog[] {
  if (coachingCoaches.length === 0 && creatorRows.length === 0) {
    return fallbackCatalog;
  }

  try {
    return mergeCoachingAndCreatorCatalogs(coachingCoaches, creatorRows);
  } catch {
    if (coachingCoaches.length > 0) {
      return buildCatalogFromCoachingCoaches(coachingCoaches);
    }
    return fallbackCatalog;
  }
}

async function catalogFromDiskCache(
  fallbackCatalog: CreatorWorkoutCatalog[],
): Promise<CreatorWorkoutCatalog[]> {
  const cached = await readCoachingCoachesCache();
  if (!cached?.coachingCoaches.length) {
    return fallbackCatalog;
  }
  return buildCatalogFromSources(
    cached.coachingCoaches,
    cached.creatorRows ?? [],
    fallbackCatalog,
  );
}

async function ensureCacheHydrated(): Promise<void> {
  if (cacheHydrateStarted || snapshot.catalog.length > 0) {
    return;
  }
  cacheHydrateStarted = true;

  const catalog = await catalogFromDiskCache([]);
  if (catalog.length > 0) {
    snapshot = { catalog, loading: true, error: null };
    emit();
  }
}

async function loadCoaches({ force = false }: { force?: boolean } = {}) {
  if (inflight && !force) {
    return inflight;
  }

  inflight = (async () => {
    await ensureCacheHydrated();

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

      let catalog = buildCatalogFromSources(
        coachingCoaches,
        creatorRows,
        hadCatalog ? snapshot.catalog : [],
      );

      if (catalog.length === 0) {
        catalog = await catalogFromDiskCache(hadCatalog ? snapshot.catalog : []);
      }

      if (coachingCoaches.length > 0) {
        await writeCoachingCoachesCache({ coachingCoaches, creatorRows });
      }

      if (catalog.length === 0 && (coachingError || libraryError)) {
        console.warn("[Fitfo coaches] load failed", {
          apiUrl: getApiBaseUrl(),
          coachingError,
          libraryError,
        });
      }

      snapshot = {
        catalog,
        loading: false,
        error: catalog.length > 0 ? null : coachingError ?? libraryError,
      };
    } catch (err) {
      const cachedCatalog = await catalogFromDiskCache(snapshot.catalog);
      snapshot = {
        catalog: cachedCatalog.length > 0 ? cachedCatalog : snapshot.catalog,
        loading: false,
        error:
          cachedCatalog.length > 0 || snapshot.catalog.length > 0
            ? null
            : errorMessage(err),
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
