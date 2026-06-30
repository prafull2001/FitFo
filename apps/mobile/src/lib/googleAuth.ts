import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from "@react-native-google-signin/google-signin";

/**
 * Flip to `true` once the backend `POST /auth/google` endpoint is live AND a
 * fresh native build (with the google-signin module linked) is installed.
 * While `false`, the "Continue with Google" button is hidden so the flow can't
 * half-work. Mirrors the Apple sign-in plumbing in `appleAuth.ts`.
 */
export const GOOGLE_SIGN_IN_ENABLED = false;

// Web client ID is the verification anchor — the backend checks incoming ID
// tokens against this `aud`, and the native SDK needs it to mint an ID token.
const WEB_CLIENT_ID =
  "142191410615-fuehr91sa96vafueuq7goa4e8q4us9ad.apps.googleusercontent.com";
const IOS_CLIENT_ID =
  "142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u.apps.googleusercontent.com";

export interface GoogleCredentialPayload {
  idToken: string;
}

let configured = false;

// Configure lazily (not at import time) so builds without the native module
// linked don't touch native code until the user actually taps the button.
function ensureConfigured() {
  if (configured) {
    return;
  }
  GoogleSignin.configure({
    webClientId: WEB_CLIENT_ID,
    iosClientId: IOS_CLIENT_ID,
  });
  configured = true;
}

/**
 * Trigger the native Google sign-in flow. Returns the ID token if the user
 * completes sign-in, or null if they cancel. Throws on real errors.
 *
 * The server verifies the ID token's signature and audience (the Web client
 * ID), so we only need to hand it the raw `idToken`.
 */
export async function signInWithGoogle(): Promise<GoogleCredentialPayload | null> {
  ensureConfigured();

  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();

    if (!isSuccessResponse(response)) {
      // User dismissed the Google sheet — silent no-op.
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
