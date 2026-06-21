import { useEffect, useState } from "react";
import type { ExerciseFormGuideData } from "../types";
import { fetchExerciseById, resolveExerciseByName } from "../lib/api";

// Module-level session cache — survives component unmount/remount within a session.
// Keyed by exercise id when available, otherwise exerciseName.toLowerCase().
const _cache: Record<string, ExerciseFormGuideData | null> = {};
const _pending: Record<string, Promise<ExerciseFormGuideData | null> | undefined> = {};

function cacheKeyFor(exerciseName: string, exerciseId?: string): string {
  return exerciseId?.trim()
    ? `id:${exerciseId.trim()}`
    : `name:${exerciseName.toLowerCase()}`;
}

export function useExerciseFormGuide(
  exerciseName: string,
  exerciseId?: string,
  enabled = true,
): { data: ExerciseFormGuideData | null; isLoading: boolean } {
  const cacheKey = cacheKeyFor(exerciseName, exerciseId);
  const shouldLoad = enabled && Boolean(exerciseId?.trim() || exerciseName.trim());
  const [data, setData] = useState<ExerciseFormGuideData | null>(
    _cache[cacheKey] ?? null,
  );
  const [isLoading, setIsLoading] = useState(
    shouldLoad && _cache[cacheKey] === undefined,
  );

  useEffect(() => {
    if (!shouldLoad) {
      setData(_cache[cacheKey] ?? null);
      setIsLoading(false);
      return;
    }

    if (_cache[cacheKey] !== undefined) {
      setData(_cache[cacheKey]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const load = async () => {
      try {
        const result =
          _pending[cacheKey] ??
          (exerciseId
            ? fetchExerciseById(exerciseId)
            : resolveExerciseByName(exerciseName));
        _pending[cacheKey] = result;
        const resolved = await result;
        _cache[cacheKey] = resolved;
        if (!cancelled) {
          setData(resolved);
        }
      } catch {
        _cache[cacheKey] = null;
        if (!cancelled) {
          setData(null);
        }
      } finally {
        delete _pending[cacheKey];
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, exerciseId, exerciseName, shouldLoad]);

  return { data, isLoading };
}
