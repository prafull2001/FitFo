export const APP_STORE_ID = "6762418380";

export const APP_STORE_URL = `https://apps.apple.com/us/app/id${APP_STORE_ID}`;

export const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.fitfo.mobile";

export function getStoreUpdateUrl(platform: "ios" | "android"): string {
  return platform === "android" ? PLAY_STORE_URL : APP_STORE_URL;
}
