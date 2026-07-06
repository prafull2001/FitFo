import { Linking, Platform } from "react-native";
import * as StoreReview from "expo-store-review";

import { APP_STORE_URL, PLAY_STORE_URL } from "./storeUrls";

export type StoreReviewOpenResult = "native" | "store" | "failed";

/** Direct App Store / Play Store page when the native in-app sheet is unavailable. */
export function getStoreReviewUrl(): string {
  if (Platform.OS === "android") {
    return PLAY_STORE_URL;
  }
  return `${APP_STORE_URL}?action=write-review`;
}

async function openStoreReviewPage(): Promise<"store" | "failed"> {
  try {
    await Linking.openURL(getStoreReviewUrl());
    return "store";
  } catch {
    return "failed";
  }
}

type OpenStoreReviewOptions = {
  /** Open the App Store review page directly instead of the in-app sheet. */
  direct?: boolean;
};

/**
 * Prefer the native review sheet for passive prompts; fall back to the store page.
 * Use `{ direct: true }` when the user explicitly taps "Leave a review" — the
 * native sheet often does nothing on TestFlight or after Apple's rate limits.
 */
export async function openStoreReview(
  options: OpenStoreReviewOptions = {},
): Promise<StoreReviewOpenResult> {
  if (options.direct) {
    const result = await openStoreReviewPage();
    return result === "store" ? "store" : "failed";
  }

  try {
    if (await StoreReview.hasAction()) {
      await StoreReview.requestReview();
      return "native";
    }
  } catch {
    // Fall through to the store URL.
  }

  const result = await openStoreReviewPage();
  return result === "store" ? "store" : "failed";
}
