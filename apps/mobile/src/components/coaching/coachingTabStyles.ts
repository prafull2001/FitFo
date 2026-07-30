import { StyleSheet } from "react-native";

import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

export const COACHING_PAGE = {
  padH: 16,
  /** Space below the shared ← Workouts chip to first page content. */
  padTop: 4,
  /** Uniform spacing between major sections/cards on coaching tabs. */
  gap: 12,
  /** Space between the Hub/Plan/Discover nav and page content. */
  navBottom: 8,
  /** Space between page headers and the first card. */
  headerBottom: 10,
  /** Scroll end clearance above the in-flow CoachingBottomNav. */
  scrollBottom: 24,
  cardRadius: 14,
  cardPad: 12,
  iconSize: 40,
  iconRadius: 10,
  navRadius: 10,
  navItemRadius: 8,
  btnRadius: 10,
} as const;

export function coachingCardBorder(theme: ReturnType<typeof getTheme>) {
  return theme.mode === "dark"
    ? "rgba(255, 111, 34, 0.40)"
    : "rgba(71, 88, 240, 0.24)";
}

export function coachingCardGlowColors(mode: ThemeMode): [string, string] {
  return mode === "dark"
    ? ["rgba(255, 111, 34, 0.24)", "rgba(255, 111, 34, 0.06)"]
    : ["rgba(71, 88, 240, 0.16)", "rgba(71, 88, 240, 0.05)"];
}

const HUB_ORANGE_GRADIENT = ["#FF853D", "#FF6F22", "#E05612"] as const;
const HUB_BLUE_GRADIENT = ["#6B76F6", "#4758F0", "#3A48D6"] as const;

export function coachingHubGradientColors(
  mode: ThemeMode,
): readonly [string, string, string] {
  return mode === "dark" ? HUB_ORANGE_GRADIENT : HUB_BLUE_GRADIENT;
}

export function createCoachingPageStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    pageContent: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
    },
    header: {
      gap: 4,
      marginBottom: COACHING_PAGE.headerBottom,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 26,
      letterSpacing: -0.5,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textMuted,
      maxWidth: 300,
    },
    titleBlock: {
      gap: 2,
    },
    statusRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: theme.colors.success,
    },
    card: {
      borderRadius: COACHING_PAGE.cardRadius,
      padding: COACHING_PAGE.cardPad,
      gap: COACHING_PAGE.gap,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      backgroundColor: theme.colors.surface,
      ...theme.shadows.card,
    },
    cardMuted: {
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.card,
    },
    cardIcon: {
      width: COACHING_PAGE.iconSize,
      height: COACHING_PAGE.iconSize,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    cardIconMuted: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.14)" : "rgba(71, 88, 240, 0.10)",
      ...theme.shadows.card,
    },
    cardEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.15,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    cardTitle: {
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 25,
      letterSpacing: -0.7,
      color: theme.colors.textPrimary,
    },
    cardBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(18, 18, 18, 0.06)",
    },
    pillDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.primary,
    },
    pillText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.75,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: COACHING_PAGE.btnRadius,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: theme.colors.primary,
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.surface,
    },
    textLink: {
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.primary,
    },
  });
}
