import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../theme";

interface NotificationBellButtonProps {
  unreadCount?: number;
  onPress: () => void;
  themeMode?: ThemeMode;
}

export function NotificationBellButton({
  unreadCount = 0,
  onPress,
  themeMode = "light",
}: NotificationBellButtonProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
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
      hitSlop={10}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <Ionicons
        color={theme.colors.textPrimary}
        name="notifications-outline"
        size={22}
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

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    button: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.1)"
          : "rgba(20, 32, 85, 0.1)",
      ...theme.shadows.softCard,
    },
    pressed: {
      opacity: 0.72,
    },
    badge: {
      position: "absolute",
      top: 6,
      right: 6,
      width: 14,
      height: 14,
      borderRadius: 999,
      // Surface-colored ring separates the dot from the bell glyph so the
      // orange reads clearly against either theme.
      backgroundColor: theme.colors.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeInner: {
      width: 10,
      height: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
  });
