import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { resolveStatusBarInset, useDeviceInsets } from "./appInsets";

/** Visual gap below the status bar on the Workouts hub header. */
const HUB_HEADER_TOP_GAP = 12;

/**
 * Workouts hub header sits below the status bar. Android's root SafeAreaView
 * already reserves the top chrome — only the visual gap is added here.
 */
export function useHubHeaderLayout(): {
  headerPaddingTop: number;
} {
  const deviceInsets = useDeviceInsets();
  const statusBarInset =
    Platform.OS === "ios" ? resolveStatusBarInset(deviceInsets.top) : 0;
  return {
    headerPaddingTop: statusBarInset + HUB_HEADER_TOP_GAP,
  };
}

/** FAB minY on the Workouts hub tab. */
export function useHubTopContentInset(): number {
  return useHubHeaderLayout().headerPaddingTop;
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
 * Height of the in-flow `CoachingBottomNav` (icon row + home-indicator pad).
 * Keep in sync with `CoachingBottomNav` styles.
 */
export function useCoachingBottomNavHeight(): number {
  const insets = useSafeAreaInsets();
  // paddingTop 6 + item (paddingVertical 4*2 + iconWrap 36) + paddingBottom
  return 6 + 44 + Math.max(insets.bottom, 8);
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
 * Sticky footer clearance above the floating `BottomNav` pill (composer bars,
 * fixed CTAs). Tighter than `useTabBarScrollPadding` — that one is for list
 * end-spacing and intentionally leaves comfortable empty room.
 */
export function useBottomNavFooterInset(gap = 8): number {
  const insets = useSafeAreaInsets();
  return bottomNavBottomInset(insets) + BOTTOM_NAV_PILL_HEIGHT + gap;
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
  const gapAboveNav = 4;
  /** Resting spot above the hub bottom panel curve — drag still snaps to maxY. */
  const defaultLift = 6;

  // FAB lives in the tab shell. Vertical bounds account for status + nav bars on
  // Android edge-to-edge; iOS only subtracts the home-indicator inset here.
  const containerHeight =
    windowHeight -
    (Platform.OS === "android"
      ? deviceInsets.top + deviceInsets.bottom
      : 0);
  const maxY =
    containerHeight - bottomInset - BOTTOM_NAV_PILL_HEIGHT - gapAboveNav - fabSize;
  const minY = 8;
  const defaultY = Math.max(minY, maxY - defaultLift);

  return { minY, maxY, defaultY };
}
