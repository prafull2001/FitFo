import AsyncStorage from "@react-native-async-storage/async-storage";

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export function getLastAppOpenStorageKey(userId: string): string {
  return `@fitfo:last-app-open:v1:${userId}`;
}

/**
 * Returns true if the user hasn't opened the app in 3+ days.
 * Always writes the current timestamp so subsequent calls in the same session
 * won't re-trigger.
 * Returns false on first launch (no stored value yet).
 */
export async function checkIsWelcomeBackEligible(
  userId: string,
): Promise<boolean> {
  const key = getLastAppOpenStorageKey(userId);
  const now = Date.now();
  try {
    const stored = await AsyncStorage.getItem(key);
    await AsyncStorage.setItem(key, String(now));
    if (!stored) {
      return false;
    }
    const last = parseInt(stored, 10);
    return now - last >= THREE_DAYS_MS;
  } catch {
    return false;
  }
}
