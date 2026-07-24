import { Linking, Platform } from "react-native";
import * as Application from "expo-application";

async function tryOpenUrl(url: string): Promise<boolean> {
  try {
    const can = await Linking.canOpenURL(url);
    if (!can) return false;
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens the OS screen where the user can flip Fitfo permissions (Location,
 * Camera, etc.). iOS lands on the Fitfo section in Settings; Android opens
 * App info for this package.
 */
export async function openAppPermissionSettings(): Promise<void> {
  try {
    if (Platform.OS === "android") {
      const appId = Application.applicationId;
      if (appId && (await tryOpenUrl(`package:${appId}`))) {
        return;
      }
      await Linking.openSettings();
      return;
    }

    // iOS: app-settings: opens this app's Settings page (Location is on that screen).
    if (await tryOpenUrl("app-settings:")) {
      return;
    }
    await Linking.openSettings();
  } catch (error) {
    console.warn("[permissions] failed to open app settings:", error);
  }
}
