import Constants, { ExecutionEnvironment } from "expo-constants";
import { Linking, Platform } from "react-native";
import { captureRef } from "react-native-view-shot";
import type { RefObject } from "react";
import type { View } from "react-native";
import { Paths } from "expo-file-system";

import { buildInstagramStorySharePayload } from "./fitfoStoryShare";
import {
  STORY_EXPORT_HEIGHT,
  STORY_EXPORT_WIDTH,
} from "./storyShareLayout";

const FITFO_BUNDLE_ID = "com.fitfo.mobile";
const INSTAGRAM_STORIES_URL = "instagram-stories://share";

function resolveStoryShareConfig() {
  const extra = Constants.expoConfig?.extra;
  return {
    facebookAppId:
      process.env.EXPO_PUBLIC_FACEBOOK_APP_ID?.trim() ||
      (typeof extra?.facebookAppId === "string" ? extra.facebookAppId.trim() : ""),
    universalLinkHost:
      process.env.APP_UNIVERSAL_LINK_HOST?.trim() ||
      (typeof extra?.universalLinkHost === "string"
        ? extra.universalLinkHost.trim()
        : undefined),
  };
}

export {
  STORY_EXPORT_HEIGHT,
  STORY_EXPORT_WIDTH,
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "./storyShareLayout";

export type InstagramShareResult =
  | { ok: true }
  | { ok: false; reason: "not_installed" | "capture_failed" | "share_failed" | "unavailable"; message: string };

/**
 * Instagram Stories sharing uses `react-native-share`, which is not bundled in
 * Expo Go. Use a development or production native build instead.
 */
export function isInstagramStoriesShareAvailable(): boolean {
  if (Platform.OS === "web") {
    return false;
  }
  return Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
}

function normalizeFileUri(uri: string): string {
  if (uri.startsWith("file://") || uri.startsWith("content://")) {
    return uri;
  }
  return `file://${uri}`;
}

function localFileExists(uri: string): boolean {
  try {
    const info = Paths.info(normalizeFileUri(uri));
    return info.exists === true;
  } catch {
    return false;
  }
}

async function loadShareModule() {
  if (!isInstagramStoriesShareAvailable()) {
    return null;
  }

  try {
    return await import("react-native-share");
  } catch {
    return null;
  }
}

export async function captureStoryStickerImage(
  captureTarget: RefObject<View | null>,
): Promise<string | null> {
  if (!captureTarget.current) {
    return null;
  }

  try {
    return await captureRef(captureTarget, {
      format: "png",
      quality: 1,
      result: "tmpfile",
      width: STORY_EXPORT_WIDTH,
      height: STORY_EXPORT_HEIGHT,
    });
  } catch {
    return null;
  }
}

export async function shareStoryToInstagramStories({
  backgroundImageUri,
  stickerImageUri,
  linkUrl,
}: {
  backgroundImageUri: string;
  stickerImageUri: string;
  /** Optional universal link when a Facebook App ID is configured. */
  linkUrl?: string;
}): Promise<InstagramShareResult> {
  if (!isInstagramStoriesShareAvailable()) {
    return {
      ok: false,
      reason: "unavailable",
      message:
        "Instagram sharing needs a Fitfo dev or App Store build. It is not available in Expo Go.",
    };
  }

  const shareModule = await loadShareModule();
  if (!shareModule) {
    return {
      ok: false,
      reason: "unavailable",
      message:
        "Instagram sharing is not set up in this build yet. Rebuild the app with `npx expo run:ios` or an EAS development build.",
    };
  }

  if (!backgroundImageUri || !stickerImageUri) {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not prepare your story image.",
    };
  }

  const normalizedBackground = normalizeFileUri(backgroundImageUri);
  const normalizedSticker = normalizeFileUri(stickerImageUri);

  if (!localFileExists(normalizedBackground) || !localFileExists(normalizedSticker)) {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not prepare your story image.",
    };
  }

  const canOpenInstagramStories = await Linking.canOpenURL(INSTAGRAM_STORIES_URL);
  if (!canOpenInstagramStories) {
    return {
      ok: false,
      reason: "not_installed",
      message: "Install Instagram to share your workout story.",
    };
  }

  const { facebookAppId, universalLinkHost } = resolveStoryShareConfig();
  const payload = buildInstagramStorySharePayload({
    backgroundImageUri: normalizedBackground,
    stickerImageUri: normalizedSticker,
    linkUrl,
    facebookAppId,
    universalLinkHost,
  });

  const shareOptions = payload
    ? {
        social: shareModule.Social.InstagramStories,
        appId: payload.appId,
        backgroundImage: payload.backgroundImage,
        stickerImage: payload.stickerImage,
        attributionURL: payload.attributionURL,
        linkUrl: payload.linkUrl,
        linkText: payload.linkText,
      }
    : {
        social: shareModule.Social.InstagramStories,
        appId: FITFO_BUNDLE_ID,
        backgroundImage: normalizedBackground,
        stickerImage: normalizedSticker,
      };

  try {
    await shareModule.default.shareSingle(shareOptions);
    return { ok: true };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

    if (message.includes("not installed")) {
      if (Platform.OS === "ios") {
        try {
          await Linking.openURL("https://apps.apple.com/app/instagram/id389801252");
        } catch {
          // Fall through to the user-facing message below.
        }
      }
      return {
        ok: false,
        reason: "not_installed",
        message: "Install Instagram to share your workout story.",
      };
    }

    if (message.includes("rnshare") || message.includes("turboModuleRegistry".toLowerCase())) {
      return {
        ok: false,
        reason: "unavailable",
        message:
          "Instagram sharing is not set up in this build yet. Rebuild the app with `npx expo run:ios` or an EAS development build.",
      };
    }

    return {
      ok: false,
      reason: "share_failed",
      message: "Could not open Instagram Stories. Try again in a moment.",
    };
  }
}
