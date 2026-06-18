import AsyncStorage from "@react-native-async-storage/async-storage";

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const FOUR_DAYS_MS = 4 * 24 * 60 * 60 * 1000;

export function getLastAppOpenStorageKey(userId: string): string {
  return `@fitfo:last-app-open:v1:${userId}`;
}

function getWelcomeBackShownStorageKey(userId: string): string {
  return `@fitfo:welcome-back-shown:v1:${userId}`;
}

/**
 * Returns true if the user hasn't opened the app in long enough.
 * First trigger: 3-day gap. Every subsequent trigger: 4-day gap.
 * Always writes the current timestamp so subsequent calls in the same session
 * won't re-trigger.
 * Returns false on first launch (no stored value yet).
 */
export async function checkIsWelcomeBackEligible(
  userId: string,
): Promise<boolean> {
  const key = getLastAppOpenStorageKey(userId);
  const shownKey = getWelcomeBackShownStorageKey(userId);
  const now = Date.now();
  try {
    const [stored, shown] = await Promise.all([
      AsyncStorage.getItem(key),
      AsyncStorage.getItem(shownKey),
    ]);
    await AsyncStorage.setItem(key, String(now));
    if (!stored) {
      return false;
    }
    const last = parseInt(stored, 10);
    const threshold = shown === "1" ? FOUR_DAYS_MS : THREE_DAYS_MS;
    const eligible = now - last >= threshold;
    if (eligible) {
      await AsyncStorage.setItem(shownKey, "1");
    }
    return eligible;
  } catch {
    return false;
  }
}
