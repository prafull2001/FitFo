export type ImportSourcePlatform = "tiktok" | "instagram" | "other";

export type ImportSourceIconName =
  | "logo-tiktok"
  | "logo-instagram"
  | "link-outline"
  | "barbell-outline";

export function getImportSourcePlatform(
  sourceUrl: string | null | undefined,
): ImportSourcePlatform | null {
  const raw = (sourceUrl || "").trim();
  if (!raw) {
    return null;
  }

  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
    if (host.includes("tiktok")) {
      return "tiktok";
    }
    if (host.includes("instagram")) {
      return "instagram";
    }
    return "other";
  } catch {
    return null;
  }
}

export function getImportSourceIconName(
  platform: ImportSourcePlatform | null,
): ImportSourceIconName {
  if (platform === "tiktok") {
    return "logo-tiktok";
  }
  if (platform === "instagram") {
    return "logo-instagram";
  }
  return "barbell-outline";
}

export function getImportSourceLinkIconName(
  platform: ImportSourcePlatform | null,
): ImportSourceIconName {
  if (platform === "tiktok") {
    return "logo-tiktok";
  }
  if (platform === "instagram") {
    return "logo-instagram";
  }
  return "link-outline";
}

export function getImportSourceIconColor(
  platform: ImportSourcePlatform | null,
  fallback: string,
): string {
  if (platform === "instagram") {
    return "#E4405F";
  }
  return fallback;
}

export function getImportSourceShortLabel(
  platform: ImportSourcePlatform | null,
): string | null {
  if (platform === "tiktok") {
    return "TikTok";
  }
  if (platform === "instagram") {
    return "Instagram";
  }
  return null;
}
