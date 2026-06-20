import { useEffect, useState } from "react";
import type { ExerciseFormGuideData } from "../types";
import { fetchExerciseById, resolveExerciseByName } from "../lib/api";

// Module-level session cache — survives component unmount/remount within a session.
// Keyed by exerciseName.toLowerCase() so "Barbell Curl" and "barbell curl" share cache.
const _cache: Record<string, ExerciseFormGuideData | null> = {};

export function useExerciseFormGuide(
  exerciseName: string,
  exerciseId?: string,
): { data: ExerciseFormGuideData | null; isLoading: boolean } {
  const cacheKey = exerciseName.toLowerCase();
  const [data, setData] = useState<ExerciseFormGuideData | null>(
    _cache[cacheKey] ?? null,
  );
  const [isLoading, setIsLoading] = useState(_cache[cacheKey] === undefined);

  useEffect(() => {
    if (_cache[cacheKey] !== undefined) {
      setData(_cache[cacheKey]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const load = async () => {
      try {
        const result = exerciseId
          ? await fetchExerciseById(exerciseId)
          : await resolveExerciseByName(exerciseName);
        _cache[cacheKey] = result;
        if (!cancelled) {
          setData(result);
        }
      } catch {
        _cache[cacheKey] = null;
        if (!cancelled) {
          setData(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, exerciseId, exerciseName]);

  return { data, isLoading };
}
