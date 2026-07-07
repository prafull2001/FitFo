import AsyncStorage from "@react-native-async-storage/async-storage";

/** Device-local custom exercise — not synced to the Fitfo catalog or API. */
export interface LocalCustomExerciseRecord {
  id: string;
  name: string;
  muscle_group: string | null;
  created_at: string;
}

function storageKey(userId: string | null): string {
  const scope = userId?.trim() || "anonymous";
  return `@fitfo:local-custom-exercises:v1:${scope}`;
}

function normalize(rows: unknown): LocalCustomExerciseRecord[] {
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows
    .filter((row): row is LocalCustomExerciseRecord => {
      if (!row || typeof row !== "object") {
        return false;
      }
      const record = row as Partial<LocalCustomExerciseRecord>;
      return (
        typeof record.id === "string" &&
        typeof record.name === "string" &&
        (record.muscle_group == null || typeof record.muscle_group === "string")
      );
    })
    .map((row) => ({
      id: row.id,
      name: row.name.trim(),
      muscle_group: row.muscle_group?.trim() || null,
      created_at:
        typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
    }))
    .filter((row) => row.name.length > 0);
}

export async function listLocalCustomExercises(
  userId: string | null,
): Promise<LocalCustomExerciseRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    const rows = raw ? normalize(JSON.parse(raw)) : [];
    return rows.sort((left, right) =>
      left.created_at.localeCompare(right.created_at),
    );
  } catch {
    return [];
  }
}

export async function saveLocalCustomExercise(
  userId: string | null,
  input: { name: string; muscle_group?: string | null },
): Promise<LocalCustomExerciseRecord> {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Exercise name is required.");
  }

  const current = await listLocalCustomExercises(userId);
  const muscleGroup = input.muscle_group?.trim() || null;
  const existing = current.find(
    (row) =>
      row.name.toLowerCase() === name.toLowerCase() &&
      (row.muscle_group ?? "") === (muscleGroup ?? ""),
  );
  if (existing) {
    return existing;
  }

  const record: LocalCustomExerciseRecord = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    muscle_group: muscleGroup,
    created_at: new Date().toISOString(),
  };
  const next = [...current, record];

  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Best-effort — the workout can still use the exercise this session.
  }

  return record;
}

export async function deleteLocalCustomExercise(
  userId: string | null,
  exerciseId: string,
): Promise<boolean> {
  const id = exerciseId.trim();
  if (!id) {
    return false;
  }

  const current = await listLocalCustomExercises(userId);
  const next = current.filter((row) => row.id !== id);
  if (next.length === current.length) {
    return false;
  }

  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
