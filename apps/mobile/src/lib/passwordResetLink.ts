export function isPasswordResetUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.includes("reset-password");
}

export function parsePasswordResetToken(url: string | null | undefined): string | null {
  if (!url?.trim()) {
    return null;
  }
  try {
    const queryStart = url.indexOf("?");
    if (queryStart === -1) {
      return null;
    }
    const token = new URLSearchParams(url.slice(queryStart + 1)).get("token")?.trim();
    return token || null;
  } catch {
    return null;
  }
}
