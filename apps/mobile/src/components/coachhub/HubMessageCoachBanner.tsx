import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { getTheme, type ThemeMode } from "../../theme";

interface HubMessageCoachBannerProps {
  coachName: string;
  onPress: () => void;
  themeMode?: ThemeMode;
  style?: StyleProp<ViewStyle>;
}

export function HubMessageCoachBanner({
  coachName,
  onPress,
  themeMode = "dark",
  style,
}: HubMessageCoachBannerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Pressable
      accessibilityHint="Opens a direct chat with your coach"
      accessibilityLabel={`Message coach, ${coachName}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.banner, pressed ? styles.bannerPressed : null, style]}
    >
      <View style={styles.iconWrap}>
        <Ionicons color={theme.colors.textMuted} name="chatbubble-outline" size={18} />
      </View>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>Your coach</Text>
        <Text numberOfLines={1} style={styles.title} translate={false}>
          Message {coachName}
        </Text>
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
  });
}
