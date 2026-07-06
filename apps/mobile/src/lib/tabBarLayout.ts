import Constants from "expo-constants";
import { Platform, StatusBar, useWindowDimensions } from "react-native";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

import { useDeviceInsets } from "./appInsets";

/**
 * Top inset for tab content — mirrors how BottomNav reads `useSafeAreaInsets().bottom`
 * with fallbacks instead of relying on a shell SafeAreaView edge.
 *
 * On Android the root SafeAreaView already consumes the status bar, so this returns 0
 * for layout padding (useDeviceInsets() when you need the real window inset).
 */
export function useShellTopInset(): number {
  if (Platform.OS === "android") {
    return 0;
  }
  const insets = useSafeAreaInsets();
  const deviceInsets = useDeviceInsets();
  const measured = Math.max(
    insets.top,
    deviceInsets.top,
    initialWindowMetrics?.insets.top ?? 0,
  );
  if (measured > 0) {
    return measured;
  }
  if (Platform.OS === "ios") {
    return Constants.statusBarHeight ?? 44;
  }
  return StatusBar.currentHeight ?? 24;
}

/** Main `BottomNav` pill: row padding + icon wrap (keep in sync with BottomNav). */
export const BOTTOM_NAV_PILL_HEIGHT = 70;

/** CoachShell floating pill: row padding + icon wrap (keep in sync with CoachShell). */
const COACH_TAB_PILL_HEIGHT = BOTTOM_NAV_PILL_HEIGHT;

/**
 * Bottom offset for fixed footers (e.g. wizard nav) so they sit fully above the
 * coach floating tab bar — not under the home indicator or pill.
 */
export function useCoachTabBarFooterInset(): number {
  const insets = useSafeAreaInsets();
  const shellBottom = Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;
  return shellBottom + COACH_TAB_PILL_HEIGHT + 16;
}

/**
 * Scroll content bottom inset so lists clear the floating `BottomNav` pill on
 * all phone sizes (SE through Pro Max) and common Android aspect ratios.
 */
export function useTabBarScrollPadding(): number {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const shortest = Math.min(width, height);
  // Base visual clearance for the nav chip + comfortable scroll end.
  let pad = 120;
  if (shortest < 360) {
    pad = 112;
  } else if (shortest > 420) {
    pad = 130;
  }
  // Android's floating nav pill + system gesture/nav bar sit a touch higher than
  // on iOS, so content needs a little extra clearance to fully scroll above it.
  // (End padding only — content still slides under the blurred pill while scrolling.)
  const platformExtra = Platform.OS === "android" ? 28 : 0;
  return pad + platformExtra + Math.max(insets.bottom, 8);
}

function bottomNavBottomInset(insets: { bottom: number }): number {
  return Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;
}

/**
 * Vertical drag bounds for the streak FAB on the Workouts hub. Sits just above
 * the floating BottomNav — same bottom inset math as BottomNav itself.
 */
export function useBottomNavFabBounds(fabSize: number): {
  minY: number;
  maxY: number;
  defaultY: number;
} {
  const insets = useSafeAreaInsets();
  const deviceInsets = useDeviceInsets();
  const { height: windowHeight } = useWindowDimensions();
  const bottomInset = bottomNavBottomInset(insets);
  const gapAboveNav = 8;
  /** Resting spot above the hub bottom panel curve — drag still snaps to maxY. */
  const defaultLift = 12;
  const topInset = useShellTopInset() + 8;

  // FAB is absolutely positioned in the full-height tab shell (top inset is on
  // scroll content, not the shell), so only subtract Android's consumed bottom.
  const containerHeight =
    windowHeight -
    (Platform.OS === "android" ? deviceInsets.bottom : 0);
  const maxY =
    containerHeight - bottomInset - BOTTOM_NAV_PILL_HEIGHT - gapAboveNav - fabSize;
  const minY = topInset;
  const defaultY = Math.max(minY, maxY - defaultLift);

  return { minY, maxY, defaultY };
}
