import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Persists whether the user dismissed today's hub "ready to go" suggestion.
 * Scoped by day so a dismissal survives app reloads but a fresh suggestion
 * shows the next day. Keyed by profile when available so shared devices don't
 * leak dismissals across accounts.
 */
function getKey(userId: string | null): string {
  return `@fitfo:hub-suggestion-dismissed:v1:${userId ?? "anon"}`;
}

export async function getHubSuggestionDismissedForDay(
  userId: string | null,
  dayIso: string,
): Promise<boolean> {
  try {
    const stored = await AsyncStorage.getItem(getKey(userId));
    return stored === dayIso;
  } catch {
    return false;
  }
}

export async function setHubSuggestionDismissedForDay(
  userId: string | null,
  dayIso: string,
): Promise<void> {
  try {
    await AsyncStorage.setItem(getKey(userId), dayIso);
  } catch {
    // Best effort — a failed write just means the suggestion reappears.
  }
}
