import Constants, { ExecutionEnvironment } from "expo-constants";
import { Linking, Platform } from "react-native";
import { captureRef } from "react-native-view-shot";
import type { RefObject } from "react";
import type { View } from "react-native";

import { APP_STORE_URL, PLAY_STORE_URL } from "./storeUrls";
import { STORY_EXPORT_HEIGHT, STORY_EXPORT_WIDTH } from "./storyShareLayout";

const FITFO_BUNDLE_ID = "com.fitfo.mobile";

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

export async function shareCardViewToInstagramStories(
  captureTarget: RefObject<View | null>,
): Promise<InstagramShareResult> {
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

  if (!captureTarget.current) {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not prepare your share card.",
    };
  }

  let backgroundUri: string;
  try {
    backgroundUri = await captureRef(captureTarget, {
      format: "png",
      quality: 1,
      result: "tmpfile",
      width: STORY_EXPORT_WIDTH,
      height: STORY_EXPORT_HEIGHT,
    });
  } catch {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not render your workout card.",
    };
  }

  try {
    await shareModule.default.shareSingle({
      social: shareModule.Social.InstagramStories,
      appId: FITFO_BUNDLE_ID,
      backgroundImage: normalizeFileUri(backgroundUri),
      attributionURL: Platform.OS === "android" ? PLAY_STORE_URL : APP_STORE_URL,
    });
    return { ok: true };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

    if (message.includes("not installed")) {
      return {
        ok: false,
        reason: "not_installed",
        message: "Install Instagram to share your workout card.",
      };
    }

    return {
      ok: false,
      reason: "share_failed",
      message: "Could not open Instagram Stories. Try again in a moment.",
    };
  }
}

export async function shareStickerViewToInstagramStories(
  captureTarget: RefObject<View | null>,
  backgroundImageUri: string,
): Promise<InstagramShareResult> {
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

  if (!captureTarget.current) {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not prepare your share sticker.",
    };
  }

  let stickerUri: string;
  try {
    stickerUri = await captureRef(captureTarget, {
      format: "png",
      quality: 1,
      result: "tmpfile",
    });
  } catch {
    return {
      ok: false,
      reason: "capture_failed",
      message: "Could not render your workout sticker.",
    };
  }

  try {
    await shareModule.default.shareSingle({
      social: shareModule.Social.InstagramStories,
      appId: FITFO_BUNDLE_ID,
      backgroundImage: normalizeFileUri(backgroundImageUri),
      stickerImage: normalizeFileUri(stickerUri),
      attributionURL: Platform.OS === "android" ? PLAY_STORE_URL : APP_STORE_URL,
    });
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
      } else if (Platform.OS === "android") {
        try {
          await Linking.openURL(
            "https://play.google.com/store/apps/details?id=com.instagram.android",
          );
        } catch {
          // Fall through to the user-facing message below.
        }
      }
      return {
        ok: false,
        reason: "not_installed",
        message: "Install Instagram to share your workout sticker.",
      };
    }

    if (message.includes("rnshare") || message.includes("turbomoduleregistry")) {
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
