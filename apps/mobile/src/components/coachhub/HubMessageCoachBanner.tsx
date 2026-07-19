import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { getTheme, type ThemeMode } from "../../theme";

interface HubMessageCoachBannerProps {
  coachName: string;
  /** When set, banner highlights an unread coach DM. */
  preview?: string | null;
  onPress: () => void;
  themeMode?: ThemeMode;
  style?: StyleProp<ViewStyle>;
}

export function HubMessageCoachBanner({
  coachName,
  preview = null,
  onPress,
  themeMode = "dark",
  style,
}: HubMessageCoachBannerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const hasUnread = Boolean(preview?.trim());

  return (
    <Pressable
      accessibilityHint="Opens a direct chat with your coach"
      accessibilityLabel={
        hasUnread
          ? `New message from ${coachName}`
          : `Message coach, ${coachName}`
      }
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.banner,
        hasUnread ? styles.bannerUnread : null,
        pressed ? styles.bannerPressed : null,
        style,
      ]}
    >
      <View style={[styles.iconWrap, hasUnread ? styles.iconWrapUnread : null]}>
        <Ionicons
          color={hasUnread ? "#fff" : theme.colors.textMuted}
          name={hasUnread ? "mail" : "chatbubble-outline"}
          size={18}
        />
      </View>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>{hasUnread ? "New coach DM" : "Your coach"}</Text>
        <Text numberOfLines={1} style={styles.title} translate={false}>
          {hasUnread ? coachName : `Message ${coachName}`}
        </Text>
        {hasUnread ? (
          <Text numberOfLines={2} style={styles.preview} translate={false}>
            {preview}
          </Text>
        ) : null}
      </View>
      <Ionicons color={theme.colors.textPrimary} name="chevron-forward" size={18} />
    </Pressable>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";

  return StyleSheet.create({
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 13,
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderWidth: 1.5,
      borderColor: isDark ? "rgba(255, 255, 255, 0.08)" : theme.colors.border,
      ...theme.shadows.softCard,
    },
    bannerUnread: {
      borderColor: theme.colors.primary,
      backgroundColor: isDark ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.08)",
    },
    bannerPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.992 }],
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : theme.colors.surfaceMuted,
      flexShrink: 0,
    },
    iconWrapUnread: {
      backgroundColor: theme.colors.primary,
    },
    copy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    title: {
      color: isDark ? "#FFFFFF" : theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      letterSpacing: -0.3,
    },
    preview: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Regular",
      marginTop: 2,
    },
  });
}
