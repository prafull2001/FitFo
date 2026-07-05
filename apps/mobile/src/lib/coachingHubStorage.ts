import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachingHubResponse } from "./api";

const KEY_PREFIX = "@fitfo:coaching-hub:v1:";

function storageKey(userId: string): string {
  return `${KEY_PREFIX}${userId.trim()}`;
}

export async function readCachedCoachingHub(
  userId: string,
): Promise<CoachingHubResponse | null> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return null;
  }
  const raw = await AsyncStorage.getItem(storageKey(trimmed));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as CoachingHubResponse;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.activeEntitlements)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCachedCoachingHub(
  userId: string,
  hub: CoachingHubResponse,
): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return;
  }
  await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(hub));
}

export async function clearCachedCoachingHub(userId: string): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return;
  }
  await AsyncStorage.removeItem(storageKey(trimmed));
}
