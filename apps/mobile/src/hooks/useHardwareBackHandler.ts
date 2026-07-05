import { useEffect } from "react";
import { BackHandler, Platform } from "react-native";

/** Registers an Android system back handler. Return true to consume the event. */
export function useHardwareBackHandler(
  handler: () => boolean,
  enabled = true,
): void {
  useEffect(() => {
    if (Platform.OS !== "android" || !enabled) {
      return;
    }

    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      handler,
    );
    return () => subscription.remove();
  }, [enabled, handler]);
}
