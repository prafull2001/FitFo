import React, {
  createContext,
  useContext,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react";
import Constants from "expo-constants";
import { Modal, Platform, StatusBar, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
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

/** Where safe-area chrome is applied — set by AppScreenFrame / FitFoModal / Screen. */
export type ScreenChromeMode = "shell" | "modal" | "edgeToEdge";

type ScreenChromeState = {
  mode: ScreenChromeMode;
  /** Android status/nav bars already consumed by an ancestor SafeAreaView. */
  reserved: boolean;
};

const DEFAULT_CHROME: ScreenChromeState = { mode: "shell", reserved: false };

const ScreenChromeContext = createContext<ScreenChromeState>(DEFAULT_CHROME);

const ANDROID_SYSTEM_EDGES = ["top", "bottom", "left", "right"] as const;

/**
 * Mount **outside** the root SafeAreaView so window insets are captured before
 * the shell consumes them. Edge-to-edge screens use useDeviceInsets() for raw
 * window metrics (Modal layers, absolute overlays).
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

export function useScreenChromeMode(): ScreenChromeMode {
  return useContext(ScreenChromeContext).mode;
}

function useScreenChromeState(): ScreenChromeState {
  return useContext(ScreenChromeContext);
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

/**
 * Global app-shell frame. Mount once around all in-app screens (App.tsx).
 * Android status + nav bars are reserved by the root SafeAreaView; this frame
 * marks descendants as shell-hosted so Screen / inset hooks stay consistent.
 */
export function AppScreenFrame({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <ScreenChromeContext.Provider
      value={{
        mode: "shell",
        reserved: Platform.OS === "android",
      }}
    >
      <View style={[styles.screenFrame, style]}>{children}</View>
    </ScreenChromeContext.Provider>
  );
}

type ScreenProps = {
  children: ReactNode;
  /** Override inferred chrome mode (default: from ScreenChromeContext). */
  mode?: ScreenChromeMode;
  style?: StyleProp<ViewStyle>;
};

/**
 * Standard root for every full-screen surface. Use instead of a bare flex View.
 *
 * - **shell** (default in App): Android chrome comes from the root SafeAreaView.
 * - **modal**: Android reserves status + nav bars (Modal layers).
 * - **edgeToEdge**: Opt out — rare immersive flows only (e.g. active workout).
 */
export function Screen({ children, mode, style }: ScreenProps) {
  const inherited = useScreenChromeState();
  const resolvedMode = mode ?? inherited.mode;

  if (resolvedMode === "edgeToEdge") {
    return (
      <ScreenChromeContext.Provider value={{ mode: "edgeToEdge", reserved: false }}>
        <View style={[styles.screen, style]}>{children}</View>
      </ScreenChromeContext.Provider>
    );
  }

  if (Platform.OS === "android" && resolvedMode === "modal") {
    return (
      <ScreenChromeContext.Provider value={{ mode: "modal", reserved: true }}>
        <SafeAreaView edges={[...ANDROID_SYSTEM_EDGES]} style={[styles.screen, style]}>
          {children}
        </SafeAreaView>
      </ScreenChromeContext.Provider>
    );
  }

  return <View style={[styles.screen, style]}>{children}</View>;
}

/** Real window insets — use inside RN <Modal> content or edge-to-edge layouts. */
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

function isAndroidChromeReserved(state: ScreenChromeState): boolean {
  return Platform.OS === "android" && state.reserved;
}

/**
 * Top padding below the status bar for headers / scroll content.
 * On Android when chrome is reserved globally, returns only the visual gap.
 */
export function useScreenTopInset(gap = 4): number {
  const chrome = useScreenChromeState();
  const statusBarInset = useStatusBarInset();
  if (isAndroidChromeReserved(chrome)) {
    return gap;
  }
  return statusBarInset + gap;
}

/** Hook-free top inset for App.tsx code above the hook tree (iOS only). */
export function resolveShellTopInset(gap = 0): number {
  if (Platform.OS === "android") {
    return gap;
  }
  return resolveStatusBarInset(initialWindowMetrics?.insets.top ?? 0) + gap;
}

/** Hook-free bottom inset for App shell code that renders above SafeAreaProvider. */
export function resolveScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  if (Platform.OS === "android") {
    return gap;
  }
  const deviceBottom = initialWindowMetrics?.insets.bottom ?? 0;
  return Math.max(deviceBottom, gap);
}

/**
 * Bottom padding for sticky footers / scroll end spacing.
 * On Android inside shell or modal chrome, returns only the visual gap.
 */
export function useScreenBottomInset(gap = DEFAULT_SCREEN_BOTTOM_GAP): number {
  const chrome = useScreenChromeState();
  if (isAndroidChromeReserved(chrome)) {
    return gap;
  }
  const deviceBottom = useDeviceInsets().bottom;
  const shellInsets = useContext(SafeAreaInsetsContext);
  const shellBottom = shellInsets?.bottom ?? 0;
  return Math.max(shellBottom, deviceBottom, gap);
}

/** Convenience bundle for screen layout padding. Prefer useScreenTopInset etc. */
export function useScreenInsets(contentGap = 4, footerGap = DEFAULT_SCREEN_BOTTOM_GAP): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  const chrome = useScreenChromeState();
  const device = useDeviceInsets();
  const top = useScreenTopInset(contentGap);
  const bottom = useScreenBottomInset(footerGap);
  if (isAndroidChromeReserved(chrome)) {
    return { top: contentGap, bottom: footerGap, left: 0, right: 0 };
  }
  return {
    top,
    bottom,
    left: device.left,
    right: device.right,
  };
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
  return (
    <Screen mode="modal" style={style}>
      {children}
    </Screen>
  );
}

type FitFoModalProps = ComponentProps<typeof Modal> & {
  /**
   * When true (default), Android full-screen/page modals reserve status + nav
   * bars via Screen. Set false for bottom sheets that manage their own insets.
   */
  reserveSystemChrome?: boolean;
};

/**
 * Drop-in Modal replacement. Full-screen Android modals automatically reserve
 * system chrome so new flows inherit safe-area margins without extra setup.
 */
export function FitFoModal({
  children,
  reserveSystemChrome = true,
  transparent,
  presentationStyle,
  ...rest
}: FitFoModalProps) {
  const wrapChrome =
    reserveSystemChrome &&
    Platform.OS === "android" &&
    (presentationStyle === "fullScreen" ||
      presentationStyle === "pageSheet" ||
      presentationStyle === "formSheet" ||
      (!transparent && presentationStyle == null));

  return (
    <Modal
      presentationStyle={presentationStyle}
      transparent={transparent}
      {...rest}
    >
      <ScreenChromeContext.Provider
        value={{
          mode: "modal",
          reserved: wrapChrome,
        }}
      >
        {wrapChrome ? (
          <Screen
            mode="modal"
            style={transparent ? styles.modalTransparentChrome : undefined}
          >
            {children}
          </Screen>
        ) : (
          children
        )}
      </ScreenChromeContext.Provider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screenFrame: {
    flex: 1,
  },
  screen: {
    flex: 1,
  },
  modalTransparentChrome: {
    backgroundColor: "transparent",
  },
});
