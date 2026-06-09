import { Platform } from "react-native";
import * as Application from "expo-application";

const VERSION_PATTERN =
  /^v?(?<major>\d+)(?:\.(?<minor>\d+))?(?:\.(?<patch>\d+))?/;

export function parseAppVersion(version: string): [number, number, number] {
  const cleaned = (version || "").trim();
  const match = VERSION_PATTERN.exec(cleaned);
  if (!match?.groups?.major) {
    return [0, 0, 0];
  }
  return [
    Number.parseInt(match.groups.major, 10),
    Number.parseInt(match.groups.minor ?? "0", 10),
    Number.parseInt(match.groups.patch ?? "0", 10),
  ];
}

export function isAppVersionBelow(current: string, minimum: string): boolean {
  const [cMajor, cMinor, cPatch] = parseAppVersion(current);
  const [mMajor, mMinor, mPatch] = parseAppVersion(minimum);
  if (cMajor !== mMajor) {
    return cMajor < mMajor;
  }
  if (cMinor !== mMinor) {
    return cMinor < mMinor;
  }
  return cPatch < mPatch;
}

export function getNativeAppVersion(): string {
  return Application.nativeApplicationVersion?.trim() || "0.0.0";
}

export function getAppVersionPlatform(): "ios" | "android" {
  return Platform.OS === "android" ? "android" : "ios";
}
