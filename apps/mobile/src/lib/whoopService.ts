/**
 * WHOOP connect flow (OAuth2 authorization-code, browser-based).
 *
 * Unlike Apple/Google sign-in (native SDKs), WHOOP uses a server-side code
 * exchange: we fetch the WHOOP consent URL from our API, open it in an in-app
 * browser session, and the backend callback 302s back to
 * `fitfo://whoop-connected?status=ok|error`. openAuthSessionAsync resolves on
 * that redirect; we read `status` to know the outcome.
 */

import * as WebBrowser from "expo-web-browser";

import { getWhoopConnectUrl } from "./api";

export type WhoopConnectResult = "connected" | "cancelled" | "error";

// Must match the backend callback's redirect target (routers/whoop.py).
const RETURN_URL = "fitfo://whoop-connected";

/** Read a query param from a custom-scheme deep link without a URL polyfill. */
function queryParam(url: string, key: string): string | null {
  const match = url.match(new RegExp(`[?&]${key}=([^&#]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Launch the WHOOP consent flow. Resolves once the browser returns to the app.
 * Safe to call only from a user action.
 */
export async function startWhoopConnect(
  accessToken: string,
): Promise<WhoopConnectResult> {
  const authorizeUrl = await getWhoopConnectUrl(accessToken);
  const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, RETURN_URL);

  if (result.type !== "success" || !result.url) {
    // "cancel"/"dismiss" mean the user backed out; anything else is a failure.
    return result.type === "cancel" || result.type === "dismiss"
      ? "cancelled"
      : "error";
  }

  return queryParam(result.url, "status") === "ok" ? "connected" : "error";
}
