import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "@fitfo/pending-claim-code:v1";
const USERNAME_STORAGE_KEY = "@fitfo/pending-claim-username:v1";

export async function storePendingClaimCode(
  code: string,
  username?: string | null,
): Promise<void> {
  const normalized = code.trim();
  if (!normalized) {
    return;
  }
  await AsyncStorage.setItem(STORAGE_KEY, normalized);
  const cleanUsername = username?.trim().toLowerCase();
  if (cleanUsername) {
    await AsyncStorage.setItem(USERNAME_STORAGE_KEY, cleanUsername);
  } else {
    await AsyncStorage.removeItem(USERNAME_STORAGE_KEY);
  }
}

export async function readPendingClaimCode(): Promise<string | null> {
  const raw = (await AsyncStorage.getItem(STORAGE_KEY))?.trim();
  return raw || null;
}

export async function readPendingClaimUsername(): Promise<string | null> {
  const raw = (await AsyncStorage.getItem(USERNAME_STORAGE_KEY))?.trim().toLowerCase();
  return raw || null;
}

export async function clearPendingClaimCode(): Promise<void> {
  await AsyncStorage.multiRemove([STORAGE_KEY, USERNAME_STORAGE_KEY]);
}
