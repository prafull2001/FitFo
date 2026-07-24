import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { useBottomNavFabBounds } from "../lib/tabBarLayout";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CommunityFabProps {
  onPress: () => void;
  /** Numbered unread badge when > 0. */
  unreadCount?: number;
  /** Subtle dot (no number) signalling new activity when there's no count. */
  showDot?: boolean;
  /** Expanded "Community" label — shown the first few times, then icon-only. */
  showLabel?: boolean;
  themeMode?: ThemeMode;
}

const FAB_SIZE = 52;
const HORIZONTAL_INSET = 20;

/**
 * Home-screen community FAB. Bottom-right, above the bottom nav, always visible
 * while the home feed scrolls. Deliberately quiet — surface fill with an accent
 * planet icon — so it never competes with the primary "Start Workout" action. Opens
 * the free community on tap; a badge signals new activity.
 */
export function CommunityFab({
  onPress,
  unreadCount = 0,
  showDot = false,
  showLabel = false,
  themeMode = "dark",
}: CommunityFabProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { defaultY } = useBottomNavFabBounds(FAB_SIZE);
  const hasBadge = unreadCount > 0;
  const showActivityDot = showDot && !hasBadge;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        hasBadge
          ? `Open the FitFo community, ${unreadCount} new update${unreadCount === 1 ? "" : "s"}`
          : "Open the FitFo community"
      }
      accessibilityHint="Talk training, share wins, and see what's happening"
      testID="open-community"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        showLabel && styles.fabExpanded,
        { top: defaultY, right: HORIZONTAL_INSET },
        pressed && styles.fabPressed,
      ]}
    >
      <View style={styles.iconWrap}>
        <Ionicons color={theme.colors.primary} name="planet-outline" size={24} />
      </View>
      {showLabel ? (
        <Text style={styles.label} numberOfLines={1}>
          {hasBadge
            ? `${unreadCount > 9 ? "9+" : unreadCount} update${unreadCount === 1 ? "" : "s"}`
            : "Community"}
        </Text>
      ) : null}
      {hasBadge ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText} numberOfLines={1}>
            {unreadCount > 9 ? "9+" : String(unreadCount)}
          </Text>
        </View>
      ) : showActivityDot ? (
        <View style={styles.dot} />
      ) : null}
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    fab: {
      position: "absolute",
      zIndex: 45,
      minWidth: FAB_SIZE,
      height: FAB_SIZE,
      borderRadius: FAB_SIZE / 2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.16)"
          : "rgba(20, 32, 85, 0.14)",
      overflow: "visible",
      ...theme.shadows.card,
    },
    fabExpanded: {
      paddingLeft: 12,
      paddingRight: 18,
    },
    fabPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    iconWrap: {
      width: 24,
      height: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    label: {
      marginLeft: 8,
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
      letterSpacing: 0.2,
    },
    badge: {
      position: "absolute",
      top: -3,
      right: -3,
      minWidth: 20,
      height: 20,
      paddingHorizontal: 5,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: theme.colors.background,
      zIndex: 2,
    },
    badgeText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 10,
      lineHeight: 12,
    },
    dot: {
      position: "absolute",
      top: -1,
      right: -1,
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: theme.colors.background,
      zIndex: 2,
    },
  });
