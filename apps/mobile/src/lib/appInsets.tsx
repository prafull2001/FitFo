import React, { createContext, useContext, useMemo, type ReactNode } from "react";
import Constants from "expo-constants";
import { Platform, StatusBar, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import {
  EdgeInsets,
  initialWindowMetrics,
  SafeAreaInsetsContext,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

const DeviceInsetsContext = createContext<EdgeInsets | null>(null);
const DEFAULT_SCREEN_BOTTOM_GAP = 16;
const ZERO_INSETS: EdgeInsets = { top: 0, bottom: 0, left: 0, right: 0 };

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

/** Status bar height with fallbacks when SafeAreaProvider reports 0. */
export function resolveStatusBarInset(deviceTop: number): number {
  return Math.max(
    deviceTop,
    initialWindowMetrics?.insets.top ?? 0,
    Platform.OS === "ios"
      ? Constants.statusBarHeight ?? 44
      : StatusBar.currentHeight ?? 24,
  );
}

export function DeviceInsetsProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const deviceInsets = useMemo(() => resolveDeviceInsets(insets), [insets]);
  return (
    <DeviceInsetsContext.Provider value={deviceInsets}>{children}</DeviceInsetsContext.Provider>
  );
}

/**
 * Mount **inside** the root SafeAreaView. On Android the root view consumes
 * status + nav bars so content is compressed below a permanent top margin;
 * shell insets are zeroed vertically so per-screen padding is not doubled.
 *
 * On iOS the root SafeAreaView omits the top edge, so shell insets.top is
 * patched from device metrics — otherwise every screen would see top: 0.
 */
export function AppShellInsetsProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const deviceInsets = useContext(DeviceInsetsContext);

  const shellInsets = useMemo<EdgeInsets>(() => {
    if (Platform.OS === "android") {
      return { ...insets, top: 0, bottom: 0 };
    }
    const deviceTop = deviceInsets?.top ?? initialWindowMetrics?.insets.top ?? 0;
    const top = insets.top > 0 ? insets.top : resolveStatusBarInset(deviceTop);
    return { ...insets, top };
  }, [deviceInsets, insets]);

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
  if (device) {
    return device;
  }
  const providerInsets = useContext(SafeAreaInsetsContext);
  if (providerInsets) {
    return resolveDeviceInsets(providerInsets);
  }
  return initialWindowMetrics?.insets ?? ZERO_INSETS;
}

/** Raw status bar inset (no visual gap). */
export function useStatusBarInset(): number {
  return resolveStatusBarInset(useDeviceInsets().top);
}

/**
 * Top padding for pages in the app shell. Android's root SafeAreaView reserves
 * the status bar — this hook only adds a visual gap below that chrome. iOS
 * still needs status bar + gap because the root view omits the top edge.
 */
export function useScreenTopInset(gap = 4): number {
  const statusBarInset = useStatusBarInset();
  if (Platform.OS === "android") {
    return gap;
  }
  return statusBarInset + gap;
}

/** Hook-free bottom inset for App shell code that renders above SafeAreaProvider. */
export function resolveScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  const deviceBottom = initialWindowMetrics?.insets.bottom ?? 0;
  return Math.max(deviceBottom, gap);
}

/**
 * Bottom inset for sticky footers on full-screen flows (paywall, trial
 * explainer, auth). Android's root SafeAreaView reserves the nav bar — only
 * the visual gap is needed inside the shell.
 */
export function useScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  const deviceBottom = useDeviceInsets().bottom;
  const shellInsets = useContext(SafeAreaInsetsContext);
  if (Platform.OS === "android") {
    return gap;
  }
  const shellBottom = shellInsets?.bottom ?? 0;
  return Math.max(shellBottom, deviceBottom, gap);
}

/**
 * Page wrapper for full-screen flows with sticky footers.
 */
export function useFullScreenFooterLayout(gap = DEFAULT_SCREEN_BOTTOM_GAP): {
  pageStyle: { marginBottom?: number; paddingBottom?: number };
  footerGap: number;
} {
  const bottomInset = useScreenBottomInset(gap);
  return { pageStyle: {}, footerGap: bottomInset };
}

const MODAL_SCREEN_EDGES = ["top", "bottom", "left", "right"] as const;

/**
 * Wrap RN <Modal> content on Android. Modal layers sit outside the app-shell
 * SafeAreaView, so they need their own reserved status + nav bar margins.
 */
export function ModalScreenChrome({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  if (Platform.OS !== "android") {
    return <View style={[styles.modalChrome, style]}>{children}</View>;
  }
  return (
    <SafeAreaView edges={[...MODAL_SCREEN_EDGES]} style={[styles.modalChrome, style]}>
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  modalChrome: {
    flex: 1,
  },
});
