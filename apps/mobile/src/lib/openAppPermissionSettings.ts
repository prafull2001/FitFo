import { Linking, Platform } from "react-native";
import * as Application from "expo-application";

const IOS_APP_SETTINGS_URL = "app-settings:";

/**
 * Opens the OS screen where the user can flip Fitfo permissions (Location,
 * Camera, etc.).
 *
 * On iOS, must use `app-settings:` / Linking.openSettings() without a prior
 * canOpenURL check — canOpenURL returns false unless `app-settings` is in
 * LSApplicationQueriesSchemes, which previously caused a fallback that only
 * opened the Settings home screen.
 */
export async function openAppPermissionSettings(): Promise<void> {
  try {
    if (Platform.OS === "android") {
      const appId = Application.applicationId;
      if (appId) {
        try {
          await Linking.openURL(`package:${appId}`);
          return;
        } catch {
          // Fall through to openSettings.
        }
      }
      await Linking.openSettings();
      return;
    }

    try {
      await Linking.openURL(IOS_APP_SETTINGS_URL);
      return;
    } catch {
      // Fall through.
    }
    await Linking.openSettings();
  } catch (error) {
    console.warn("[permissions] failed to open app settings:", error);
  }
}
