import { Platform } from "react-native";

import { getStoreReviewUrl } from "./openStoreReview";
import { APP_STORE_URL, PLAY_STORE_URL } from "./storeUrls";

describe("openStoreReview", () => {
  it("builds a write-review App Store URL on iOS", () => {
    Platform.OS = "ios";
    expect(getStoreReviewUrl()).toBe(`${APP_STORE_URL}?action=write-review`);
  });

  it("opens the Play Store listing on Android", () => {
    Platform.OS = "android";
    expect(getStoreReviewUrl()).toBe(PLAY_STORE_URL);
  });
});
