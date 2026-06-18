import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FITFO_STORY_VIEW_LABEL,
  buildInstagramStorySharePayload,
  resolveFitfoStoryLinkUrl,
} from "./fitfoStoryShare";

describe("fitfoStoryShare", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("builds the universal open-app link for story attribution", () => {
    vi.stubEnv("APP_UNIVERSAL_LINK_HOST", "www.fitfo.app");
    expect(resolveFitfoStoryLinkUrl()).toBe("https://www.fitfo.app/app");
  });

  it("returns null when the Facebook app id is missing", () => {
    vi.stubEnv("EXPO_PUBLIC_FACEBOOK_APP_ID", "");
    expect(
      buildInstagramStorySharePayload({
        backgroundImageUri: "file:///bg.png",
        stickerImageUri: "file:///sticker.png",
      }),
    ).toBeNull();
  });

  it("includes View on Fitfo link fields for Instagram Stories", () => {
    vi.stubEnv("EXPO_PUBLIC_FACEBOOK_APP_ID", "1234567890");
    vi.stubEnv("APP_UNIVERSAL_LINK_HOST", "www.fitfo.app");

    expect(
      buildInstagramStorySharePayload({
        backgroundImageUri: "file:///bg.png",
        stickerImageUri: "file:///sticker.png",
      }),
    ).toEqual({
      appId: "1234567890",
      backgroundImage: "file:///bg.png",
      stickerImage: "file:///sticker.png",
      attributionURL: "https://www.fitfo.app/app",
      linkUrl: "https://www.fitfo.app/app",
      linkText: FITFO_STORY_VIEW_LABEL,
    });
  });
});
