import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  BODY_MEASUREMENT_CHECKIN_INTERVAL,
  qualifiesForBodyMeasurementCheckin,
} from "./bodyProgress";

const STORAGE_PREFIX = "@fitfo/body-measurement-prompt/v1:";

export function getBodyMeasurementPromptStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

interface PromptState {
  lastPromptedAtCount: number;
}

async function readPromptState(userId: string): Promise<PromptState | null> {
  const raw = await AsyncStorage.getItem(getBodyMeasurementPromptStorageKey(userId));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as PromptState;
    if (typeof parsed.lastPromptedAtCount === "number") {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export async function shouldPromptBodyMeasurementCheckin(options: {
  userId: string;
  completedWorkouts: number;
  isPro: boolean;
}): Promise<boolean> {
  const { userId, completedWorkouts, isPro } = options;
  if (!qualifiesForBodyMeasurementCheckin(completedWorkouts, isPro)) {
    return false;
  }

  const state = await readPromptState(userId);
  return state?.lastPromptedAtCount !== completedWorkouts;
}

export async function markBodyMeasurementPromptHandled(
  userId: string,
  completedWorkouts: number,
): Promise<void> {
  const payload: PromptState = { lastPromptedAtCount: completedWorkouts };
  await AsyncStorage.setItem(
    getBodyMeasurementPromptStorageKey(userId),
    JSON.stringify(payload),
  );
}

export { BODY_MEASUREMENT_CHECKIN_INTERVAL };
