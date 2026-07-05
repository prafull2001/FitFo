import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_PREFIX = "fitfo:disliked-exercises:";

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId.trim()}`;
}

function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export async function loadDislikedExercises(userId: string | null | undefined): Promise<string[]> {
  const trimmed = userId?.trim();
  if (!trimmed) return [];
  try {
    const raw = await AsyncStorage.getItem(storageKey(trimmed));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function saveDislikedExercises(
  userId: string | null | undefined,
  exercises: readonly string[],
): Promise<void> {
  const trimmed = userId?.trim();
  if (!trimmed) return;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const exercise of exercises) {
    const clean = exercise.trim();
    if (!clean) continue;
    const key = normalizeExerciseName(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
  }
  await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(unique.slice(0, 50)));
}

export async function addDislikedExercise(
  userId: string | null | undefined,
  exerciseName: string,
): Promise<string[]> {
  const clean = exerciseName.trim();
  if (!clean) return loadDislikedExercises(userId);
  const existing = await loadDislikedExercises(userId);
  const target = normalizeExerciseName(clean);
  if (existing.some((item) => normalizeExerciseName(item) === target)) {
    return existing;
  }
  const next = [...existing, clean];
  await saveDislikedExercises(userId, next);
  return next;
}
