import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "@fitfo/pending-claim-code:v1";

export async function storePendingClaimCode(code: string): Promise<void> {
  const normalized = code.trim();
  if (!normalized) {
    return;
  }
  await AsyncStorage.setItem(STORAGE_KEY, normalized);
}

export async function readPendingClaimCode(): Promise<string | null> {
  const raw = (await AsyncStorage.getItem(STORAGE_KEY))?.trim();
  return raw || null;
}

export async function clearPendingClaimCode(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY);
}
