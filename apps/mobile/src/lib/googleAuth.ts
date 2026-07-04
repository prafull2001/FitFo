import Constants, { ExecutionEnvironment } from "expo-constants";
import { NativeModules, Platform } from "react-native";

/**
 * Flip to `true` once the backend `POST /auth/google` endpoint is live AND a
 * fresh native build (with the google-signin module linked) is installed.
 * While `false`, the "Continue with Google" button is hidden so the flow can't
 * half-work. Mirrors the Apple sign-in plumbing in `appleAuth.ts`.
 */
export const GOOGLE_SIGN_IN_ENABLED = false;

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
  return Boolean(NativeModules.RNGoogleSignin);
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

async function ensureConfigured(mod: GoogleSignInModule) {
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
 * completes sign-in, or null if they cancel. Throws on real errors.
 */
export async function signInWithGoogle(): Promise<GoogleCredentialPayload | null> {
  const mod = await loadGoogleSignIn();
  if (!mod) {
    throw new Error(
      "Google Sign-In is not available in this build. Update the app from TestFlight.",
    );
  }

  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = mod;
  await ensureConfigured(mod);

  try {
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
    throw error;
  }
}
