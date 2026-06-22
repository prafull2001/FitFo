import AsyncStorage from "@react-native-async-storage/async-storage";

import type { GeneratedWorkoutHistoryEntry } from "./types";

const STORAGE_KEY_PREFIX = "@fitfo:quick-start-workout-history:v1:";

function normalizedUserId(userId: string | null | undefined): string {
  return userId?.trim() || "guest";
}

export function getQuickStartWorkoutHistoryStorageKey(
  userId: string | null | undefined,
): string {
  return `${STORAGE_KEY_PREFIX}${normalizedUserId(userId)}`;
}

function isHistoryEntry(value: unknown): value is GeneratedWorkoutHistoryEntry {
  if (!value || typeof value !== "object") {
    return false;
  }
  const entry = value as GeneratedWorkoutHistoryEntry;
  return (
    typeof entry.signature === "string" &&
    entry.signature.trim().length > 0 &&
    typeof entry.acceptedAt === "number" &&
    Number.isFinite(entry.acceptedAt)
  );
}

function normalizeHistory(value: unknown): GeneratedWorkoutHistoryEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const bySignature = new Map<string, GeneratedWorkoutHistoryEntry>();
  for (const entry of value) {
    if (!isHistoryEntry(entry)) {
      continue;
    }
    const signature = entry.signature.trim();
    const current = bySignature.get(signature);
    if (!current || current.acceptedAt < entry.acceptedAt) {
      bySignature.set(signature, { signature, acceptedAt: entry.acceptedAt });
    }
  }
  return Array.from(bySignature.values()).sort(
    (left, right) => left.acceptedAt - right.acceptedAt,
  );
}

export async function readGeneratedWorkoutHistory(
  userId: string | null | undefined,
): Promise<GeneratedWorkoutHistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(getQuickStartWorkoutHistoryStorageKey(userId));
    if (!raw) {
      return [];
    }
    return normalizeHistory(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

export async function recordGeneratedWorkoutSignature(
  userId: string | null | undefined,
  signature: string,
  acceptedAt = Date.now(),
): Promise<GeneratedWorkoutHistoryEntry[]> {
  const trimmedSignature = signature.trim();
  if (!trimmedSignature) {
    return readGeneratedWorkoutHistory(userId);
  }
  const existing = await readGeneratedWorkoutHistory(userId);
  const next = normalizeHistory([
    ...existing.filter((entry) => entry.signature !== trimmedSignature),
    { signature: trimmedSignature, acceptedAt },
  ]);
  try {
    await AsyncStorage.setItem(
      getQuickStartWorkoutHistoryStorageKey(userId),
      JSON.stringify(next),
    );
  } catch {
    // Starting a workout should never fail because duplicate avoidance storage is unavailable.
  }
  return next;
}
