import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachingCoachApi, CreatorWorkoutApiCreator } from "./api";

const STORAGE_KEY = "@fitfo/coaching-coaches-cache/v1";

export interface CoachingCoachesCachePayload {
  version: 1;
  cachedAt: number;
  coachingCoaches: CoachingCoachApi[];
  creatorRows: CreatorWorkoutApiCreator[];
}

export async function readCoachingCoachesCache(): Promise<CoachingCoachesCachePayload | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as CoachingCoachesCachePayload;
    if (parsed?.version !== 1 || !Array.isArray(parsed.coachingCoaches)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCoachingCoachesCache(payload: {
  coachingCoaches: CoachingCoachApi[];
  creatorRows: CreatorWorkoutApiCreator[];
}): Promise<void> {
  if (payload.coachingCoaches.length === 0) {
    return;
  }
  const data: CoachingCoachesCachePayload = {
    version: 1,
    cachedAt: Date.now(),
    coachingCoaches: payload.coachingCoaches,
    creatorRows: payload.creatorRows,
  };
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Non-fatal — discover still works when the network request succeeds.
  }
}
