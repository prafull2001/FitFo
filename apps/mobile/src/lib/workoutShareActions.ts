import * as Clipboard from "expo-clipboard";
import { Platform, Share } from "react-native";
import { captureRef } from "react-native-view-shot";
import type { RefObject } from "react";
import type { View } from "react-native";

import { STORY_EXPORT_HEIGHT, STORY_EXPORT_WIDTH } from "./storyShareLayout";
import type { WorkoutShareStats } from "./workoutShareStats";

export type ShareCardActionResult =
  | { ok: true }
  | { ok: false; message: string };

export async function captureShareCardView(
  captureTarget: RefObject<View | null>,
): Promise<ShareCardActionResult & { uri?: string }> {
  if (!captureTarget.current) {
    return { ok: false, message: "Could not prepare your share card." };
  }

  try {
    const uri = await captureRef(captureTarget, {
      format: "png",
      quality: 1,
      result: "tmpfile",
      width: STORY_EXPORT_WIDTH,
      height: STORY_EXPORT_HEIGHT,
    });
    return { ok: true, uri };
  } catch {
    return { ok: false, message: "Could not render your workout card." };
  }
}

function normalizeFileUri(uri: string): string {
  if (uri.startsWith("file://") || uri.startsWith("content://")) {
    return uri;
  }
  return `file://${uri}`;
}

export async function shareCardImage(
  captureTarget: RefObject<View | null>,
): Promise<ShareCardActionResult> {
  const captured = await captureShareCardView(captureTarget);
  if (!captured.ok || !captured.uri) {
    return captured;
  }

  try {
    await Share.share({
      url: normalizeFileUri(captured.uri),
      message: Platform.OS === "android" ? "My Fitfo workout" : undefined,
    });
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not open the share sheet." };
  }
}

export async function downloadShareCardImage(
  captureTarget: RefObject<View | null>,
): Promise<ShareCardActionResult> {
  const captured = await captureShareCardView(captureTarget);
  if (!captured.ok || !captured.uri) {
    return captured;
  }

  try {
    await Share.share({
      url: normalizeFileUri(captured.uri),
      message: Platform.OS === "ios" ? undefined : "Save your Fitfo workout card",
    });
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not save your workout card." };
  }
}

/**
 * One-tap daily share: capture the pre-rendered card and open the SYSTEM
 * share sheet (group chats, not just Instagram). iOS attaches the image plus
 * the daily text; Android's RN Share is message-only, and a failed capture
 * degrades to text-only rather than blocking the share.
 */
export async function shareDailyCard(
  captureTarget: RefObject<View | null>,
  message: string,
): Promise<ShareCardActionResult> {
  let imageUri: string | null = null;
  if (Platform.OS === "ios") {
    const captured = await captureShareCardView(captureTarget);
    if (captured.ok && captured.uri) {
      imageUri = normalizeFileUri(captured.uri);
    }
  }

  try {
    await Share.share(
      imageUri ? { url: imageUri, message } : { message },
    );
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not open the share sheet." };
  }
}

export function buildWorkoutShareText(stats: WorkoutShareStats, username?: string | null): string {
  const lines = [stats.title];
  lines.push(`Duration: ${stats.durationLabel}`);
  if (stats.volumeLabel) {
    lines.push(`Volume: ${stats.volumeLabel}`);
  }
  lines.push(`Sets: ${stats.setsLabel}`);
  if (stats.topLift) {
    lines.push(`Top set: ${stats.topLift.exerciseName} · ${stats.topLift.label}`);
  }
  if (stats.hasPersonalRecord) {
    lines.push(`PRs: ${stats.prCount}`);
  }
  if (stats.caloriesLabel) {
    lines.push(`Calories: ${stats.caloriesLabel}`);
  }
  lines.push("");
  lines.push(username ? `@${username.replace(/^@/, "")}` : "@fitfo.app");
  return lines.join("\n");
}

export async function copyWorkoutShareText(
  stats: WorkoutShareStats,
  username?: string | null,
): Promise<ShareCardActionResult> {
  try {
    await Clipboard.setStringAsync(buildWorkoutShareText(stats, username));
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not copy workout details." };
  }
}
