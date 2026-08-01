/** Icon mark only (orange zigzag) — compact nav badges, favicons, small UI. */
export const SITE_LOGO_MARK_SRC = "/vector-no-bg.png";

/** Full logo (mark + FitFo wordmark) for dark backgrounds. */
export const SITE_FULL_LOGO_SRC = "/fitfo-logo.png";

/** Full logo for light backgrounds. */
export const SITE_FULL_LOGO_LIGHT_SRC = "/fitfo-logo-dark.png";

/** Full wordmark for email footers and light-background embeds. */
export const SITE_EMAIL_FOOTER_LOGO_SRC = "/fitfo-email-footer.png";

/** @deprecated Prefer SITE_LOGO_MARK_SRC or SITE_FULL_LOGO_SRC explicitly. */
export const SITE_LOGO_SRC = SITE_LOGO_MARK_SRC;

/** Square icon mark for tiny favicons (16–48px). */
export const SITE_ICON_SRC = "/Fitfo-VectorTrace-512.png";

/** Full FitFo wordmark on black — Google search thumbnail + schema.org logo. */
export const SITE_BRAND_SQUARE_SRC = "/brand-square.png";

/** Canonical origin (no trailing slash). Align Linktree targets with this host. */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.fitfo.app";

/** Public App Store numeric id, also used in OG / schema metadata. */
export const APP_STORE_ID = "6762418380";

export const APP_STORE_URL =
  process.env.NEXT_PUBLIC_APP_STORE_URL ??
  `https://apps.apple.com/us/app/id${APP_STORE_ID}`;

/** Android package id — matches `com.fitfo.mobile` in Play Console. */
export const PLAY_STORE_PACKAGE = "com.fitfo.mobile";

export const PLAY_STORE_URL =
  process.env.NEXT_PUBLIC_PLAY_STORE_URL?.trim() ||
  `https://play.google.com/store/apps/details?id=${PLAY_STORE_PACKAGE}`;

/**
 * Fallback custom-scheme opener for TikTok / in-app WKWebViews where HTTPS
 * Universal Links fail. Do not expose this bare URL off-site; funnel users
 * through {@link OPEN_APP_WEB_PATH}.
 */
export const FITFO_SCHEME_OPEN_URL = "fitfo://open";

/** Web path backed by Associated Domains + Android App Links. */
export const OPEN_APP_WEB_PATH = "/app";

/** Universal-link path that opens the app and auto-redeems an access code. */
export const REDEEM_APP_WEB_PATH = "/app/redeem";

/** Custom-scheme redeem opener (fallback when HTTPS universal links fail). */
export function buildRedeemSchemeUrl(code: string): string {
  const normalized = code.trim();
  if (!normalized) {
    return FITFO_SCHEME_OPEN_URL;
  }
  return `fitfo://redeem?code=${encodeURIComponent(normalized)}`;
}

/** HTTPS universal link that opens the app and queues the access code for redeem. */
export function buildRedeemAppUrl(code: string, username?: string): string {
  const normalized = code.trim();
  if (!normalized) {
    return `${SITE_URL}${OPEN_APP_WEB_PATH}`;
  }
  const query = new URLSearchParams({ code: normalized });
  const cleanUsername = username?.trim().toLowerCase();
  if (cleanUsername) {
    query.set("username", cleanUsername);
  }
  return `${SITE_URL}${REDEEM_APP_WEB_PATH}?${query.toString()}`;
}

/**
 * Developer Team ID (public; baked into Universal Links entitlement and AASA).
 * Override if it ever changes.
 */
export const APPLE_TEAM_ID = process.env.APPLE_TEAM_ID ?? "533W5X82G7";

export const IOS_BUNDLE_ID = "com.fitfo.mobile";
