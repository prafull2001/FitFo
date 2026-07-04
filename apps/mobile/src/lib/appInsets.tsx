import React, { createContext, useContext, useMemo } from "react";
import { Platform } from "react-native";
import {
  EdgeInsets,
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

const DeviceInsetsContext = createContext<EdgeInsets | null>(null);

/**
 * Mounts inside the root SafeAreaView (which consumes the bottom inset on
 * Android so the system navigation bar is dead space). Descendants that call
 * useSafeAreaInsets() see bottom: 0 on Android — the shell already cleared the
 * nav bar, so per-screen bottom compensation must not be applied twice.
 *
 * The untouched window insets stay available through useDeviceInsets() for
 * content that renders in its own native window (RN <Modal>), which is always
 * edge-to-edge on Android and never covered by the shell's padding.
 */
export function AppShellInsets({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const shellInsets = useMemo<EdgeInsets>(
    () => (Platform.OS === "android" ? { ...insets, bottom: 0 } : insets),
    [insets],
  );
  return (
    <DeviceInsetsContext.Provider value={insets}>
      <SafeAreaInsetsContext.Provider value={shellInsets}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </DeviceInsetsContext.Provider>
  );
}

/** Real window insets — use instead of useSafeAreaInsets() inside RN <Modal> content. */
export function useDeviceInsets(): EdgeInsets {
  const device = useContext(DeviceInsetsContext);
  const fallback = useSafeAreaInsets();
  return device ?? fallback;
}
