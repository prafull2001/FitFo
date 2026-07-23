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
import { Platform } from "react-native";

import { ApiError, getWhoopConnectUrl } from "./api";

export type WhoopConnectResult = "connected" | "cancelled" | "error";

export class WhoopConnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhoopConnectError";
  }
}

// Must match the backend callback's redirect target (routers/whoop.py).
const RETURN_URL = "fitfo://whoop-connected";

// Completes the auth session when the redirect returns; harmless if unused.
WebBrowser.maybeCompleteAuthSession();

/** Read a query param from a custom-scheme deep link without a URL polyfill. */
function queryParam(url: string, key: string): string | null {
  const match = url.match(new RegExp(`[?&]${key}=([^&#]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function messageForCallbackReason(reason: string | null): string {
  switch (reason) {
    case "denied":
      return "WHOOP access wasn't approved.";
    case "state":
      return "This sign-in link expired. Tap Connect and try again.";
    case "crypto":
    case "server":
      return "Fitfo couldn't save your WHOOP connection yet. Try again in a little while.";
    case "exchange":
      return "WHOOP didn't accept the connection. Check that your WHOOP account is active and try again.";
    default:
      return "Could not connect WHOOP. Please try again.";
  }
}

/**
 * Launch the WHOOP consent flow. Resolves once the browser returns to the app.
 * Safe to call only from a user action.
 */
export async function startWhoopConnect(
  accessToken: string,
): Promise<WhoopConnectResult> {
  let authorizeUrl: string;
  try {
    authorizeUrl = await getWhoopConnectUrl(accessToken);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) {
      throw new WhoopConnectError(
        "WHOOP linking isn't available yet. Check back soon.",
      );
    }
    throw new WhoopConnectError(
      "Could not start WHOOP sign-in. Check your connection and try again.",
    );
  }

  const result = await WebBrowser.openAuthSessionAsync(
    authorizeUrl,
    RETURN_URL,
    Platform.OS === "ios" ? { preferEphemeralSession: true } : undefined,
  );

  if (result.type !== "success" || !result.url) {
    // "cancel"/"dismiss" mean the user backed out; anything else is a failure.
    return result.type === "cancel" || result.type === "dismiss"
      ? "cancelled"
      : "error";
  }

  if (queryParam(result.url, "status") === "ok") {
    return "connected";
  }

  throw new WhoopConnectError(
    messageForCallbackReason(queryParam(result.url, "reason")),
  );
}
