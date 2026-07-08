/** Profile avatar_url values may be relative paths served from the web app. */
export function resolvePublicAvatarUrl(url: string | null | undefined): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const base = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(
    /\/+$/,
    "",
  );
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${base}${path}`;
}
