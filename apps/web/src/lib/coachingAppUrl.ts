const DEFAULT_LOCAL_COACHING_ORIGIN = "http://127.0.0.1:3456";

export function isLocalOrHttpsUrl(
  raw: string | undefined | null,
): raw is string {
  if (!raw || typeof raw !== "string") {
    return false;
  }
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:") {
      return true;
    }
    if (u.protocol !== "http:") {
      return false;
    }
    const host = u.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

/** Origin for the standalone coaching SPA (`apps/coaching/app`). */
export function getCoachingAppUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_COACHING_APP_URL?.trim();
  if (configured && isLocalOrHttpsUrl(configured)) {
    return configured.replace(/\/$/, "");
  }
  if (process.env.NODE_ENV === "development") {
    return DEFAULT_LOCAL_COACHING_ORIGIN;
  }
  return null;
}
