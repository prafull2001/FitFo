import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";

import { getTheme, type ThemeMode } from "../theme";

interface NotificationBellButtonProps {
  unreadCount?: number;
  onPress: () => void;
  themeMode?: ThemeMode;
  compact?: boolean;
  glass?: boolean;
}

export function NotificationBellButton({
  unreadCount = 0,
  onPress,
  themeMode = "light",
  compact = false,
  glass = false,
}: NotificationBellButtonProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, compact, glass);
  const badgeLabel =
    unreadCount > 99 ? "99+" : unreadCount > 0 ? String(unreadCount) : null;

  return (
    <Pressable
      accessibilityHint={
        unreadCount > 0
          ? `${unreadCount} unread notifications`
          : "Open notifications"
      }
      accessibilityLabel="Notifications"
      accessibilityRole="button"
      testID="open-notifications"
      hitSlop={10}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      {glass ? (
        <BlurView
          intensity={Platform.OS === "ios" ? 55 : 35}
          tint={theme.mode === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFillObject}
          {...(Platform.OS === "android"
            ? { experimentalBlurMethod: "dimezisBlurView" as const }
            : null)}
        />
      ) : null}
      {glass ? <View pointerEvents="none" style={styles.glassTint} /> : null}
      <Ionicons
        color={theme.colors.textPrimary}
        name="notifications-outline"
        size={compact ? 22 : 24}
      />
      {badgeLabel ? (
        <View style={styles.badge}>
          <View style={styles.badgeInner}>
            {/* Count is conveyed via accessibilityHint; dot-only keeps the header clean. */}
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  compact: boolean,
  glass: boolean,
) =>
  StyleSheet.create({
    button: {
      width: compact ? 42 : 44,
      height: compact ? 42 : 44,
      borderRadius: compact ? 12 : 13,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: glass ? "transparent" : theme.colors.surface,
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? glass
            ? "rgba(255, 255, 255, 0.30)"
            : "rgba(255, 255, 255, 0.18)"
          : "rgba(20, 32, 85, 0.16)",
      ...theme.shadows.softCard,
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.11)"
          : "rgba(255, 255, 255, 0.58)",
    },
    pressed: {
      opacity: 0.72,
    },
    badge: {
      position: "absolute",
      top: compact ? 5 : 6,
      right: compact ? 5 : 6,
      width: compact ? 13 : 14,
      height: compact ? 13 : 14,
      borderRadius: 999,
      // Surface-colored ring separates the dot from the bell glyph so the
      // orange reads clearly against either theme.
      backgroundColor: theme.colors.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeInner: {
      width: compact ? 9 : 10,
      height: compact ? 9 : 10,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
  });
