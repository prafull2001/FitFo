import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachingClientMe } from "../types";

const KEY_PREFIX = "@fitfo:coaching-me:v1:";

function storageKey(userId: string): string {
  return `${KEY_PREFIX}${userId.trim()}`;
}

export async function readCachedCoachingMe(
  userId: string,
): Promise<CoachingClientMe | null> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return null;
  }
  const raw = await AsyncStorage.getItem(storageKey(trimmed));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as CoachingClientMe;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCachedCoachingMe(
  userId: string,
  me: CoachingClientMe,
): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return;
  }
  await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(me));
}

export async function clearCachedCoachingMe(userId: string): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return;
  }
  await AsyncStorage.removeItem(storageKey(trimmed));
}
