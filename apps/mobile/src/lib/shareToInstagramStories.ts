import { Linking, Platform } from "react-native";
import Share, { Social } from "react-native-share";
import { captureRef } from "react-native-view-shot";
import type { RefObject } from "react";
import type { View } from "react-native";

const FITFO_SOURCE_APPLICATION = "com.fitfo.mobile";
const FITFO_ATTRIBUTION_URL = "https://www.fitfo.app";

export type InstagramShareResult =
  | { ok: true }
  | { ok: false; reason: "not_installed" | "capture_failed" | "share_failed"; message: string };

function normalizeFileUri(uri: string): string {
  if (uri.startsWith("file://") || uri.startsWith("content://")) {
    return uri;
  }
  return `file://${uri}`;
}

export async function shareStickerViewToInstagramStories(
  captureTarget: RefObject<View | null>,
): Promise<InstagramShareResult> {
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
    await Share.shareSingle({
      social: Social.InstagramStories,
      appId: FITFO_SOURCE_APPLICATION,
      stickerImage: normalizeFileUri(stickerUri),
      backgroundTopColor: "#080808",
      backgroundBottomColor: "#1E1E1E",
      attributionURL: FITFO_ATTRIBUTION_URL,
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
      }
      return {
        ok: false,
        reason: "not_installed",
        message: "Install Instagram to share your workout sticker.",
      };
    }

    return {
      ok: false,
      reason: "share_failed",
      message: "Could not open Instagram Stories. Try again in a moment.",
    };
  }
}
