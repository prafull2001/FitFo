import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachingHubResponse } from "./api";

const KEY_PREFIX = "@fitfo:coaching-hub:v2:";
/** Don't restore a hub snapshot older than this — avoids showing a former coach. */
const CACHE_TTL_MS = 5 * 60 * 1000;

type CachedHubEnvelope = {
  savedAt: number;
  hub: CoachingHubResponse;
};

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
    const parsed = JSON.parse(raw) as CachedHubEnvelope | CoachingHubResponse;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    // v2 envelope
    if ("hub" in parsed && parsed.hub && typeof parsed.savedAt === "number") {
      if (Date.now() - parsed.savedAt > CACHE_TTL_MS) {
        await AsyncStorage.removeItem(storageKey(trimmed));
        return null;
      }
      if (!Array.isArray(parsed.hub.activeEntitlements)) {
        return null;
      }
      return parsed.hub;
    }
    // Legacy bare hub — treat as stale so we don't flash a former coach.
    return null;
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
  const envelope: CachedHubEnvelope = { savedAt: Date.now(), hub };
  await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(envelope));
}

export async function clearCachedCoachingHub(userId: string): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return;
  }
  await AsyncStorage.removeItem(storageKey(trimmed));
}
