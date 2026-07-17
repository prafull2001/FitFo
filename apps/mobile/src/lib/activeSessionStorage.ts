import AsyncStorage from "@react-native-async-storage/async-storage";

import type { ActiveExercisePreview, ActiveSessionPreview } from "../types";

const ACTIVE_SESSION_KEY_PREFIX = "@fitfo/active-session";

/** Bumped on clear so in-flight stores cannot resurrect a discarded session. */
const writeGenerationByUser = new Map<string, number>();

function storageKey(userId: string) {
  return `${ACTIVE_SESSION_KEY_PREFIX}/${userId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function currentGeneration(userId: string): number {
  return writeGenerationByUser.get(userId) ?? 0;
}

/** Call before/while clearing so late `storeActiveSession` calls are ignored. */
export function invalidateActiveSessionWrites(userId: string): number {
  const trimmed = userId.trim();
  if (!trimmed) {
    return 0;
  }
  const next = currentGeneration(trimmed) + 1;
  writeGenerationByUser.set(trimmed, next);
  return next;
}

/** Coerce persisted session JSON into a safe in-app shape (missing `sets` → `[]`). */
export function normalizeActiveSession(
  value: unknown,
): ActiveSessionPreview | null {
  if (!isRecord(value)) {
    return null;
  }

  const title = value.title;
  const startedAt = value.startedAt;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof startedAt !== "number" ||
    !Number.isFinite(startedAt)
  ) {
    return null;
  }

  const description =
    typeof value.description === "string" ? value.description : "";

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

  const generation = currentGeneration(trimmedUserId);
  try {
    await AsyncStorage.setItem(
      storageKey(trimmedUserId),
      JSON.stringify(session),
    );
  } catch (error) {
    console.warn("[activeSession] persist failed", error);
    return;
  }

  // A clear/discard ran while we were writing — undo the resurrect.
  if (currentGeneration(trimmedUserId) !== generation) {
    try {
      await AsyncStorage.removeItem(storageKey(trimmedUserId));
    } catch (error) {
      console.warn("[activeSession] clear-after-stale-write failed", error);
    }
  }
}

export async function getStoredActiveSession(
  userId: string,
): Promise<ActiveSessionPreview | null> {
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) {
    return null;
  }

  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(storageKey(trimmedUserId));
  } catch (error) {
    console.warn("[activeSession] read failed", error);
    return null;
  }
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
  invalidateActiveSessionWrites(trimmedUserId);
  try {
    await AsyncStorage.removeItem(storageKey(trimmedUserId));
  } catch (error) {
    console.warn("[activeSession] clear failed", error);
  }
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

/**
 * Unions logged-set state from two same-shape snapshots of one session — e.g.
 * a set logged on the phone racing a different set applied from the Apple
 * Watch. Each set keeps whichever side logged it (local wins ties), so neither
 * device's log is ever silently reverted. Returns null when the structures
 * differ (exercise/set ids or counts) — the caller should adopt the incoming
 * snapshot wholesale in that case.
 */
export function mergeLoggedSetState(
  base: ActiveSessionPreview["exercises"],
  incoming: ActiveSessionPreview["exercises"],
): ActiveSessionPreview["exercises"] | null {
  if (base.length !== incoming.length) return null;
  const merged: ActiveSessionPreview["exercises"] = [];
  for (let i = 0; i < base.length; i += 1) {
    const exercise = base[i];
    const other = incoming[i];
    if (other.id !== exercise.id) return null;
    const sets = exercise.sets ?? [];
    const otherSets = other.sets ?? [];
    if (sets.length !== otherSets.length) return null;
    const mergedSets: typeof sets = [];
    for (let j = 0; j < sets.length; j += 1) {
      const set = sets[j];
      const otherSet = otherSets[j];
      if (otherSet.id !== set.id) return null;
      const baseLogged = set.completed || set.skipped;
      const otherLogged = otherSet.completed || otherSet.skipped;
      mergedSets.push(baseLogged || !otherLogged ? set : { ...otherSet });
    }
    merged.push({ ...exercise, sets: mergedSets });
  }
  return merged;
}

/** Digest in-progress set inputs so equivalent clones can share one reference. */
export function activeExerciseLogDigest(
  exercises: ActiveSessionPreview["exercises"] | null | undefined,
): string {
  return (exercises ?? [])
    .map((exercise) =>
      (exercise.sets ?? [])
        .map(
          (set) =>
            `${set.id}:${set.completed ? 1 : 0}:${set.skipped ? 1 : 0}:${set.loggedWeight}:${set.loggedReps}:${set.rir ?? ""}:${set.weightUnit ?? ""}:${set.notes ?? ""}`,
        )
        .join("|"),
    )
    .join(";");
}

/**
 * Whether the active-workout screen should replace local exercises with a
 * parent/session snapshot. Only accept when the parent has *strictly more*
 * logged sets (e.g. Apple Watch / disk restore) — equal counts must keep local
 * in-progress weight/reps/unit edits.
 */
export function shouldAcceptParentExerciseSnapshot(
  local: ActiveSessionPreview["exercises"] | null | undefined,
  parent: ActiveSessionPreview["exercises"] | null | undefined,
): boolean {
  if (parent == null) {
    return false;
  }
  if (local == null) {
    return true;
  }
  if (parent === local) {
    return false;
  }
  return countLoggedSetsInSession(parent) > countLoggedSetsInSession(local);
}
