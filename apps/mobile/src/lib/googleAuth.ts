import Constants, { ExecutionEnvironment } from "expo-constants";
import { NativeModules, Platform } from "react-native";

/**
 * Flip to `false` to hide "Continue with Google" everywhere (kill switch).
 * Requires the backend `POST /auth/google` endpoint AND a native build with
 * the google-signin module linked. Mirrors the Apple plumbing in appleAuth.ts.
 */
export const GOOGLE_SIGN_IN_ENABLED = true;

/** Shown whenever the Google flow fails for any reason other than the user cancelling. */
export const GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE =
  "Google sign-in is temporarily unavailable. Please try again later or use a different sign-in method.";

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

// Web client ID is the verification anchor — the backend checks incoming ID
// tokens against this `aud`, and the native SDK needs it to mint an ID token.
const WEB_CLIENT_ID =
  "142191410615-fuehr91sa96vafueuq7goa4e8q4us9ad.apps.googleusercontent.com";
const IOS_CLIENT_ID =
  "142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u.apps.googleusercontent.com";

export interface GoogleCredentialPayload {
  idToken: string;
}

/**
 * True when this binary was compiled with the google-signin config plugin, so
 * the iOS URL scheme is present in Info.plist. Starting the native flow
 * without it raises an uncatchable NSException (hard crash) — never call
 * signIn on a binary whose embedded config predates the plugin.
 */
function binaryHasGoogleSignInConfig(): boolean {
  if (Platform.OS !== "ios") {
    return true;
  }
  const plugins = Constants.expoConfig?.plugins;
  if (!Array.isArray(plugins)) {
    return false;
  }
  return plugins.some((plugin) => {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    return name === "@react-native-google-signin/google-signin";
  });
}

/** True when the native RNGoogleSignin module is linked in this binary. */
export function isGoogleSignInAvailable(): boolean {
  if (!GOOGLE_SIGN_IN_ENABLED) {
    return false;
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return false;
  }
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return false;
  }
  try {
    return Boolean(NativeModules.RNGoogleSignin) && binaryHasGoogleSignInConfig();
  } catch {
    return false;
  }
}

let googleSignInModule: GoogleSignInModule | null | undefined;
let configured = false;

async function loadGoogleSignIn(): Promise<GoogleSignInModule | null> {
  if (googleSignInModule !== undefined) {
    return googleSignInModule;
  }
  if (!isGoogleSignInAvailable()) {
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
  });
  configured = true;
}

/**
 * Trigger the native Google sign-in flow. Returns the ID token if the user
 * completes sign-in, or null if they cancel. Every other failure — module
 * missing, Play Services unavailable, config errors, SDK throws — surfaces as
 * GoogleSignInUnavailableError so the UI shows one friendly message instead
 * of crashing or leaking raw SDK errors.
 */
export async function signInWithGoogle(): Promise<GoogleCredentialPayload | null> {
  const mod = await loadGoogleSignIn();
  if (!mod) {
    throw new GoogleSignInUnavailableError();
  }

  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = mod;

  try {
    ensureConfigured(mod);

    // Android-only; skip on iOS so we never call Play Services APIs there.
    if (Constants.platform?.android) {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }
    const response = await GoogleSignin.signIn();

    if (!isSuccessResponse(response)) {
      return null;
    }

    const idToken = response.data.idToken;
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
    console.warn("[googleAuth] sign-in failed", error);
    throw new GoogleSignInUnavailableError(error);
  }
}
