/**
 * Shared palette for the /demo phone. `darkColors` from apps/mobile/src/theme.ts
 * verbatim. The app renders these tabs in dark mode, so this build does too.
 */
export const COLORS = {
  background: "#080808",
  surface: "#151515",
  surfaceMuted: "#1E1E1E",
  surfaceStrong: "#262626",
  border: "#3A362F",
  borderSoft: "#2D2824",
  track: "#322A23",
  textPrimary: "#FFF8F5",
  textSecondary: "#C4B8B2",
  textMuted: "#8A8078",
  primary: "#FF6F22",
  primaryBright: "#FF8238",
  primaryLight: "#FFA05C",
  success: "#31C48D",
  successSoft: "#12271E",
} as const;

/** Hero + coach-header gradients (dark mode) from TodayScreen / coachingTabStyles. */
export const HERO_GRADIENT =
  "linear-gradient(135deg, #FF8A42 0%, #FF6F22 50%, #DD5310 100%)";
export const COACH_GRADIENT =
  "linear-gradient(135deg, #FF853D 0%, #FF6F22 50%, #E05612 100%)";

/** MACRO_RING_COLORS from HubNutritionScreen. */
export const MACRO_COLORS = {
  protein: "#F87171",
  carbs: "#60A5FA",
  fat: "#FBBF24",
} as const;
