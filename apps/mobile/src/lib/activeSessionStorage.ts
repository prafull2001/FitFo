import AsyncStorage from "@react-native-async-storage/async-storage";

import type { ActiveSessionPreview } from "../types";

const ACTIVE_SESSION_KEY_PREFIX = "@fitfo/active-session";

function storageKey(userId: string) {
  return `${ACTIVE_SESSION_KEY_PREFIX}/${userId}`;
}

function isValidSession(value: unknown): value is ActiveSessionPreview {
  if (!value || typeof value !== "object") {
    return false;
  }
  const session = value as ActiveSessionPreview;
  return (
    typeof session.title === "string" &&
    typeof session.description === "string" &&
    typeof session.startedAt === "number" &&
    Number.isFinite(session.startedAt) &&
    Array.isArray(session.exercises)
  );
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
    return isValidSession(parsed) ? parsed : null;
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
  exercises: ActiveSessionPreview["exercises"],
): number {
  return exercises.reduce(
    (count, exercise) =>
      count +
      exercise.sets.filter((set) => set.completed || set.skipped).length,
    0,
  );
}
