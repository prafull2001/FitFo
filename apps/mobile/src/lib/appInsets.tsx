import React, { createContext, useContext, useMemo } from "react";
import Constants from "expo-constants";
import { Platform, StatusBar } from "react-native";
import {
  EdgeInsets,
  initialWindowMetrics,
  SafeAreaInsetsContext,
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
 * Mount **inside** the root SafeAreaView. Descendants that call
 * useSafeAreaInsets() see bottom: 0 on Android — the shell already cleared the
 * nav bar, so per-screen bottom compensation must not be applied twice.
 *
 * On iOS the root SafeAreaView omits the top edge, so shell insets.top is
 * patched from device metrics — otherwise every screen would see top: 0.
 */
export function AppShellInsetsProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const deviceInsets = useContext(DeviceInsetsContext);

  const shellInsets = useMemo<EdgeInsets>(() => {
    if (Platform.OS === "android") {
      // Root SafeAreaView already consumes status + nav bars; zero shell
      // insets so per-screen padding isn't applied twice.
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
 * Top padding for pages hosted in the app shell (tab screens, full-screen
 * swaps, auth gates). The root SafeAreaView pads top on Android but leaves it
 * per-screen on iOS, so this is status bar + gap on iOS and just the gap on
 * Android — apply it unconditionally and both platforms come out right.
 * Content inside RN <Modal> escapes the shell; use useStatusBarInset() there.
 */
export function useScreenTopInset(gap = 4): number {
  const statusBarInset = useStatusBarInset();
  return (Platform.OS === "ios" ? statusBarInset : 0) + gap;
}

/** Hook-free bottom inset for App shell code that renders above SafeAreaProvider. */
export function resolveScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  const deviceBottom = initialWindowMetrics?.insets.bottom ?? 0;
  return Math.max(deviceBottom, gap);
}

/**
 * Bottom inset for sticky footers on full-screen flows (paywall, trial
 * explainer, auth). Android edge-to-edge reports real insets on
 * useDeviceInsets(); shell useSafeAreaInsets() is intentionally zeroed.
 */
export function useScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  const deviceBottom = useDeviceInsets().bottom;
  if (Platform.OS === "android") {
    return Math.max(deviceBottom, gap);
  }
  const shellInsets = useContext(SafeAreaInsetsContext);
  const shellBottom = shellInsets?.bottom ?? 0;
  return Math.max(shellBottom, gap);
}

/**
 * Page wrapper for full-screen flows with sticky footers. On Android, pulls
 * layout back to the physical bottom edge and re-applies nav-bar padding on
 * the page so footer buttons stay tappable above the system navigation bar.
 */
export function useFullScreenFooterLayout(gap = DEFAULT_SCREEN_BOTTOM_GAP): {
  pageStyle: { marginBottom?: number; paddingBottom?: number };
  footerGap: number;
} {
  const bottomInset = useScreenBottomInset(gap);
  if (Platform.OS !== "android") {
    return { pageStyle: {}, footerGap: bottomInset };
  }
  return {
    pageStyle: {
      marginBottom: -bottomInset,
      paddingBottom: bottomInset,
    },
    footerGap: gap,
  };
}
