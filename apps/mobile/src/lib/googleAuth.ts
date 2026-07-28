import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Crypto from "expo-crypto";
import { NativeModules, Platform } from "react-native";

import { getExpoWebBrowser, requireExpoWebBrowser } from "./expoWebBrowser";

/**
 * Flip to `false` to hide "Continue with Google" everywhere (kill switch).
 * Requires the backend `POST /auth/google` endpoint. iOS uses an in-app browser
 * OAuth flow (no native SDK call → no URL-scheme hard crash). Android uses the
 * native Google Sign-In module when linked.
 */
export const GOOGLE_SIGN_IN_ENABLED = true;

/** Shown whenever the Google flow fails for any reason other than the user cancelling. */
export const GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE =
  "Google sign-in didn't work. Please try again, or use a different sign-in method.";

/** Raised for every non-cancellation failure so callers can show one friendly message. */
export class GoogleSignInUnavailableError extends Error {
  constructor(cause?: unknown) {
    super(GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE);
    this.name = "GoogleSignInUnavailableError";
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

// Web client ID is the verification anchor for the *native* Android SDK — the
// backend also accepts it as `aud`. iOS browser PKCE uses the iOS client ID
// (public client, no secret); the backend accepts that audience too.
const WEB_CLIENT_ID =
  "142191410615-fuehr91sa96vafueuq7goa4e8q4us9ad.apps.googleusercontent.com";
const IOS_CLIENT_ID =
  "142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u.apps.googleusercontent.com";
const IOS_REVERSED_CLIENT_ID =
  "com.googleusercontent.apps.142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u";
/** Must match the redirect Google registers for the iOS OAuth client. */
const IOS_REDIRECT_URI = `${IOS_REVERSED_CLIENT_ID}:/oauth2redirect/google`;

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export interface GoogleCredentialPayload {
  idToken: string;
}

/** True when the native RNGoogleSignin module is linked in this binary. */
function hasNativeGoogleSignInModule(): boolean {
  try {
    return Boolean(NativeModules.RNGoogleSignin);
  } catch {
    return false;
  }
}

/**
 * Google sign-in is available on real iOS/Android builds (not Expo Go).
 * iOS uses the browser flow and only needs the app scheme / reversed client
 * ID that the config plugin embeds — we never call the crash-prone native
 * `signIn` API on iOS. Android still needs the native module.
 */
export function isGoogleSignInAvailable(): boolean {
  if (!GOOGLE_SIGN_IN_ENABLED) {
    return false;
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return false;
  }
  if (Platform.OS === "ios") {
    // Avoid touching expo-web-browser at module load / first paint — native module
    // may not be linked yet in stale dev builds; sign-in still validates at call time.
    return true;
  }
  if (Platform.OS === "android") {
    return hasNativeGoogleSignInModule();
  }
  return false;
}

let googleSignInModule: GoogleSignInModule | null | undefined;
let configured = false;

async function loadGoogleSignIn(): Promise<GoogleSignInModule | null> {
  if (googleSignInModule !== undefined) {
    return googleSignInModule;
  }
  if (!hasNativeGoogleSignInModule()) {
    googleSignInModule = null;
    return null;
  }
  try {
    googleSignInModule = await import("@react-native-google-signin/google-signin");
    return googleSignInModule;
  } catch {
    googleSignInModule = null;
    return null;
  }
}

function ensureConfigured(mod: GoogleSignInModule) {
  if (configured) {
    return;
  }
  mod.GoogleSignin.configure({
    webClientId: WEB_CLIENT_ID,
    iosClientId: IOS_CLIENT_ID,
    scopes: ["openid", "profile", "email"],
  });
  configured = true;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  if (typeof globalThis.btoa !== "function") {
    throw new Error("Base64 encoding is unavailable on this device.");
  }
  return globalThis
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64ToBase64Url(base64: string): string {
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const random = await Crypto.getRandomBytesAsync(32);
  const verifier = bytesToBase64Url(random);
  const challengeBase64 = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.BASE64 },
  );
  return { verifier, challenge: base64ToBase64Url(challengeBase64) };
}

function queryParam(url: string, key: string): string | null {
  const match = url.match(new RegExp(`[?#&]${key}=([^&#]+)`));
  return match ? decodeURIComponent(match[1]!.replace(/\+/g, " ")) : null;
}

/**
 * iOS: in-app browser + PKCE against the iOS OAuth client (public client).
 * Never touches the native Google Sign-In SDK, so a missing URL scheme cannot
 * hard-crash the process — worst case the browser session just fails and we
 * surface a friendly error.
 */
async function signInWithGoogleBrowserIos(): Promise<GoogleCredentialPayload | null> {
  const { verifier, challenge } = await createPkcePair();
  const nonce = bytesToBase64Url(await Crypto.getRandomBytesAsync(16));
  const state = bytesToBase64Url(await Crypto.getRandomBytesAsync(16));

  const authUrl =
    `${GOOGLE_AUTH_URL}?` +
    [
      `client_id=${encodeURIComponent(IOS_CLIENT_ID)}`,
      `redirect_uri=${encodeURIComponent(IOS_REDIRECT_URI)}`,
      "response_type=code",
      `scope=${encodeURIComponent("openid email profile")}`,
      `code_challenge=${encodeURIComponent(challenge)}`,
      "code_challenge_method=S256",
      `state=${encodeURIComponent(state)}`,
      `nonce=${encodeURIComponent(nonce)}`,
      "prompt=select_account",
    ].join("&");

  const result = await requireExpoWebBrowser().openAuthSessionAsync(
    authUrl,
    IOS_REDIRECT_URI,
    {
      preferEphemeralSession: true,
    },
  );

  if (result.type !== "success" || !("url" in result) || !result.url) {
    if (result.type === "cancel" || result.type === "dismiss") {
      return null;
    }
    throw new Error(`Google browser auth failed (${result.type}).`);
  }

  const returnedState = queryParam(result.url, "state");
  if (!returnedState || returnedState !== state) {
    throw new Error("Google sign-in returned a mismatched OAuth state.");
  }

  const error = queryParam(result.url, "error");
  if (error) {
    if (error === "access_denied") {
      return null;
    }
    throw new Error(`Google sign-in error: ${error}`);
  }

  const code = queryParam(result.url, "code");
  if (!code) {
    throw new Error("Google did not return an authorization code.");
  }

  const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: [
      `code=${encodeURIComponent(code)}`,
      `client_id=${encodeURIComponent(IOS_CLIENT_ID)}`,
      `redirect_uri=${encodeURIComponent(IOS_REDIRECT_URI)}`,
      "grant_type=authorization_code",
      `code_verifier=${encodeURIComponent(verifier)}`,
    ].join("&"),
  });

  const tokenJson = (await tokenResponse.json()) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenResponse.ok || !tokenJson.id_token) {
    throw new Error(
      tokenJson.error_description ||
        tokenJson.error ||
        "Google token exchange failed.",
    );
  }

  return { idToken: tokenJson.id_token };
}

/**
 * Android: native Google Sign-In SDK (needs Play Services + SHA-1 registered
 * on the Android OAuth client in the same Google Cloud project as WEB_CLIENT_ID).
 */
async function signInWithGoogleNativeAndroid(): Promise<GoogleCredentialPayload | null> {
  const mod = await loadGoogleSignIn();
  if (!mod) {
    throw new GoogleSignInUnavailableError();
  }

  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = mod;

  try {
    ensureConfigured(mod);
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

    // Clear a stale session so we always get a fresh ID token.
    try {
      await GoogleSignin.signOut();
    } catch {
      // No prior session — fine.
    }

    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) {
      return null;
    }

    let idToken = response.data.idToken;
    if (!idToken) {
      try {
        const tokens = await GoogleSignin.getTokens();
        idToken = tokens.idToken;
      } catch {
        // fall through
      }
    }
    if (!idToken) {
      throw new Error("Google did not return an ID token.");
    }
    return { idToken };
  } catch (error) {
    if (
      isErrorWithCode(error) &&
      (error.code === statusCodes.SIGN_IN_CANCELLED ||
        error.code === statusCodes.IN_PROGRESS)
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Trigger Google sign-in. Returns the ID token if the user completes sign-in,
 * or null if they cancel. Every other failure surfaces as
 * GoogleSignInUnavailableError so the UI shows one friendly message instead
 * of crashing or leaking raw SDK errors.
 */
export async function signInWithGoogle(): Promise<GoogleCredentialPayload | null> {
  if (!isGoogleSignInAvailable()) {
    throw new GoogleSignInUnavailableError();
  }

  try {
    if (Platform.OS === "ios") {
      return await signInWithGoogleBrowserIos();
    }
    if (Platform.OS === "android") {
      return await signInWithGoogleNativeAndroid();
    }
    throw new GoogleSignInUnavailableError();
  } catch (error) {
    if (error instanceof GoogleSignInUnavailableError) {
      throw error;
    }
    console.warn("[googleAuth] sign-in failed", error);
    throw new GoogleSignInUnavailableError(error);
  }
}
