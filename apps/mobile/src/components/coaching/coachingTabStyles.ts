import { StyleSheet } from "react-native";

import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

export const COACHING_PAGE = {
  padH: 16,
  padTop: 8,
  /** Space between the Hub/Plan/Discover nav and the page header. */
  navBottom: 10,
  /** Space between the page header and the first card. */
  headerBottom: 14,
  gap: 10,
  cardRadius: 24,
  cardPad: 14,
  iconSize: 42,
  iconRadius: 14,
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

export function createCoachingPageStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    pageContent: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
    },
    header: {
      gap: 6,
      marginBottom: COACHING_PAGE.headerBottom,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 28,
      lineHeight: 32,
      letterSpacing: -0.8,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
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
      gap: 9,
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
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 9,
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
