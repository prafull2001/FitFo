import { InteractionManager } from "react-native";

type ExpoWebBrowserModule = typeof import("expo-web-browser");

let moduleRef: ExpoWebBrowserModule | null | undefined;
let completeSessionQueued = false;

/** Lazy-load ExpoWebBrowser so we don't touch native modules before RN is ready. */
export function getExpoWebBrowser(): ExpoWebBrowserModule | null {
  if (moduleRef !== undefined) {
    return moduleRef;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    moduleRef = require("expo-web-browser") as ExpoWebBrowserModule;
  } catch {
    moduleRef = null;
  }
  return moduleRef;
}

export function requireExpoWebBrowser(): ExpoWebBrowserModule {
  const mod = getExpoWebBrowser();
  if (!mod) {
    throw new Error(
      "In-app browser is unavailable in this build. Reinstall the app from a fresh iOS build (expo run:ios).",
    );
  }
  return mod;
}

/** Call once after the app shell mounts (Google / WHOOP OAuth redirect completion). */
export function completeOAuthBrowserSessionIfNeeded(): void {
  if (completeSessionQueued) {
    return;
  }
  completeSessionQueued = true;
  InteractionManager.runAfterInteractions(() => {
    getExpoWebBrowser()?.maybeCompleteAuthSession();
  });
}
