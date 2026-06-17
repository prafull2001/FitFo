import { useCallback, useEffect, useState } from "react";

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

/**
 * Loads the admin-curated creator workouts from the backend and maps them to
 * the CreatorWorkoutCatalog shape the screens already consume.
 *
 * Falls back to the bundled static catalog only when the request fails, so an
 * outage never leaves the Creator Workouts screen blank. A successful-but-empty
 * response returns an empty catalog (the screens render their empty state).
 */
export function useCreatorWorkoutCatalog(): UseCreatorWorkoutCatalogReturn {
  const [catalog, setCatalog] = useState<CreatorWorkoutCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCreatorWorkouts();
      setCatalog(buildCreatorWorkoutCatalogFromApi(data.creators));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load creators");
      // Graceful degradation: keep the screen usable during an outage.
      setCatalog([...CREATOR_WORKOUT_CATALOG]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { catalog, loading, error, refetch };
}
