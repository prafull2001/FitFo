import React, { createContext, useContext, useMemo } from "react";
import { Platform } from "react-native";
import {
  EdgeInsets,
  initialWindowMetrics,
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

const DeviceInsetsContext = createContext<EdgeInsets | null>(null);

/**
 * Mount **outside** the root SafeAreaView so window insets are captured before
 * the shell consumes them. Edge-to-edge screens (hub header, auth, hero
 * images) use useDeviceInsets() for full top/bottom values.
 */
function resolveDeviceInsets(insets: EdgeInsets): EdgeInsets {
  if (insets.top > 0 || insets.bottom > 0 || insets.left > 0 || insets.right > 0) {
    return insets;
  }
  return initialWindowMetrics?.insets ?? insets;
}

export function DeviceInsetsProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const deviceInsets = useMemo(() => resolveDeviceInsets(insets), [insets]);
  return (
    <DeviceInsetsContext.Provider value={deviceInsets}>{children}</DeviceInsetsContext.Provider>
  );
}

/**
 * Mount **inside** the root SafeAreaView. Descendants that call
 * useSafeAreaInsets() see bottom: 0 on Android — the shell already cleared the
 * nav bar, so per-screen bottom compensation must not be applied twice.
 */
export function AppShellInsetsProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const shellInsets = useMemo<EdgeInsets>(
    () =>
      Platform.OS === "android"
        ? { ...insets, top: 0, bottom: 0 }
        : insets,
    [insets],
  );
  return (
    <SafeAreaInsetsContext.Provider value={shellInsets}>
      {children}
    </SafeAreaInsetsContext.Provider>
  );
}

/** @deprecated Use DeviceInsetsProvider + AppShellInsetsProvider separately. */
export function AppShellInsets({ children }: { children: React.ReactNode }) {
  return <AppShellInsetsProvider>{children}</AppShellInsetsProvider>;
}

/** Real window insets — use instead of useSafeAreaInsets() inside RN <Modal> content. */
export function useDeviceInsets(): EdgeInsets {
  const device = useContext(DeviceInsetsContext);
  const fallback = useSafeAreaInsets();
  return device ?? fallback;
}
