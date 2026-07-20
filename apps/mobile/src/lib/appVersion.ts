import { Platform } from "react-native";
import * as Application from "expo-application";
import Constants from "expo-constants";

const VERSION_PATTERN =
  /^v?(?<major>\d+)(?:\.(?<minor>\d+))?(?:\.(?<patch>\d+))?/;

/** Offline fail-closed floor when /app/version is unreachable. */
const DEFAULT_BUNDLED_MINIMUM_SUPPORTED_VERSION = "3.0.8";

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

/** Highest (strictest) semver between two version strings. */
export function maxAppVersion(left: string, right: string): string {
  if (isAppVersionBelow(left, right)) {
    return right;
  }
  if (isAppVersionBelow(right, left)) {
    return left;
  }
  return left;
}

export function getBundledMinimumSupportedVersion(): string {
  const configured = Constants.expoConfig?.extra?.minimumSupportedVersion;
  const trimmed =
    typeof configured === "string" ? configured.trim() : "";
  return trimmed || DEFAULT_BUNDLED_MINIMUM_SUPPORTED_VERSION;
}

export function isUpdateRequiredForVersion(
  currentVersion: string,
  minimumSupportedVersion: string,
): boolean {
  return isAppVersionBelow(currentVersion, minimumSupportedVersion);
}

export function getNativeAppVersion(): string {
  const native = Application.nativeApplicationVersion?.trim();
  if (native) {
    return native;
  }
  const bundled = Constants.expoConfig?.version?.trim();
  return bundled || "0.0.0";
}

export function getAppVersionPlatform(): "ios" | "android" {
  return Platform.OS === "android" ? "android" : "ios";
}
