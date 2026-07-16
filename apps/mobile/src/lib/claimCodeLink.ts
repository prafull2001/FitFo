export function isClaimCodeRedeemUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.includes("/app/redeem") || lower.includes("fitfo://redeem");
}

export function parseClaimCodeFromUrl(url: string | null | undefined): string | null {
  if (!url?.trim()) {
    return null;
  }
  if (!isClaimCodeRedeemUrl(url)) {
    return null;
  }
  try {
    const queryStart = url.indexOf("?");
    if (queryStart === -1) {
      return null;
    }
    const code = new URLSearchParams(url.slice(queryStart + 1)).get("code")?.trim();
    return code || null;
  } catch {
    return null;
  }
}
