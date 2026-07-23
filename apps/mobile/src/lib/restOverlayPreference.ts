import AsyncStorage from "@react-native-async-storage/async-storage";

const HIDE_FULL_SCREEN_REST_OVERLAY_KEY = "fitfo.hideFullScreenRestOverlay";

export async function readHideFullScreenRestOverlay(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(HIDE_FULL_SCREEN_REST_OVERLAY_KEY);
  return raw === "1";
}

export async function setHideFullScreenRestOverlay(hidden: boolean): Promise<void> {
  if (hidden) {
    await AsyncStorage.setItem(HIDE_FULL_SCREEN_REST_OVERLAY_KEY, "1");
    return;
  }
  await AsyncStorage.removeItem(HIDE_FULL_SCREEN_REST_OVERLAY_KEY);
}
