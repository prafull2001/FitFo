import AsyncStorage from "@react-native-async-storage/async-storage";

import type { ActiveExercisePreview, ActiveSessionPreview } from "../types";

const ACTIVE_SESSION_KEY_PREFIX = "@fitfo/active-session";

function storageKey(userId: string) {
  return `${ACTIVE_SESSION_KEY_PREFIX}/${userId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

/** Coerce persisted session JSON into a safe in-app shape (missing `sets` → `[]`). */
export function normalizeActiveSession(
  value: unknown,
): ActiveSessionPreview | null {
  if (!isRecord(value)) {
    return null;
  }

  const title = value.title;
  const description = value.description;
  const startedAt = value.startedAt;
  if (
    typeof title !== "string" ||
    typeof description !== "string" ||
    typeof startedAt !== "number" ||
    !Number.isFinite(startedAt)
  ) {
    return null;
  }

  const rawExercises = Array.isArray(value.exercises) ? value.exercises : [];
  const exercises: ActiveExercisePreview[] = rawExercises
    .filter(
      (exercise): exercise is Record<string, unknown> =>
        isRecord(exercise) && typeof exercise.name === "string",
    )
    .map((exercise) => ({
      ...(exercise as unknown as ActiveExercisePreview),
      sets: Array.isArray(exercise.sets) ? exercise.sets : [],
    }));

  return {
    ...(value as unknown as ActiveSessionPreview),
    title,
    description,
    startedAt,
    exercises,
  };
}

export function getActiveSessionSetCounts(
  exercises: ActiveSessionPreview["exercises"] | null | undefined,
): { total: number; logged: number } {
  let total = 0;
  let logged = 0;

  for (const exercise of exercises ?? []) {
    const sets = exercise.sets ?? [];
    total += sets.length;
    logged += sets.filter((set) => set.completed && !set.skipped).length;
  }

  return { total, logged };
}

export async function storeActiveSession(
  userId: string,
  session: ActiveSessionPreview,
): Promise<void> {
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) {
    return;
  }
  await AsyncStorage.setItem(storageKey(trimmedUserId), JSON.stringify(session));
}

export async function getStoredActiveSession(
  userId: string,
): Promise<ActiveSessionPreview | null> {
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) {
    return null;
  }

  const raw = await AsyncStorage.getItem(storageKey(trimmedUserId));
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    return normalizeActiveSession(parsed);
  } catch {
    return null;
  }
}

export async function clearStoredActiveSession(userId: string): Promise<void> {
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) {
    return;
  }
  await AsyncStorage.removeItem(storageKey(trimmedUserId));
}

export function countLoggedSetsInSession(
  exercises: ActiveSessionPreview["exercises"] | null | undefined,
): number {
  return (exercises ?? []).reduce(
    (count, exercise) =>
      count +
      (exercise.sets ?? []).filter((set) => set.completed || set.skipped).length,
    0,
  );
}
