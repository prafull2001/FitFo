import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** CoachShell floating pill: row padding + icon wrap (keep in sync with CoachShell). */
const COACH_TAB_PILL_HEIGHT = 70;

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
