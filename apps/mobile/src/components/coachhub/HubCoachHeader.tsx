import { Image, StyleSheet, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingHubCoach } from "../../lib/api";
import { COACHING_PAGE, coachingHubGradientColors } from "../coaching/coachingTabStyles";

interface HubCoachHeaderProps {
  coach: CoachingHubCoach;
  themeMode: ThemeMode;
  statusLabel?: string;
  onPress?: () => void;
}

function coachInitials(name: string | null | undefined): string {
  const parts = (name ?? "Coach").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

export function HubCoachHeader({
  coach,
  themeMode,
  statusLabel = "Active",
  onPress,
}: HubCoachHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const name = coach.name ?? "Your coach";

  const content = (
    <>
      {coach.avatarUrl ? (
        <Image source={{ uri: coach.avatarUrl }} style={s.avatar} />
      ) : (
        <View style={s.avatarFallback}>
          <Text style={s.avatarInitials}>{coachInitials(coach.name)}</Text>
        </View>
      )}

      <View style={s.copy}>
        <Text style={s.eyebrow}>Your coach</Text>
        <Text style={s.name} numberOfLines={1}>
          {name}
        </Text>
      </View>

      <View style={s.trailing}>
        <View style={s.statusPill}>
          <View style={[s.statusDot, { backgroundColor: theme.colors.success }]} />
          <Text style={[s.statusText, { color: theme.colors.success }]}>{statusLabel}</Text>
        </View>
        {onPress ? (
          <Ionicons color="rgba(255, 255, 255, 0.88)" name="chevron-forward" size={16} />
        ) : null}
      </View>
    </>
  );

  if (!onPress) {
    return (
      <LinearGradient
        colors={[...coachingHubGradientColors(themeMode)]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={[s.bubble, s.row]}
      >
        {content}
      </LinearGradient>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${name}'s coaching profile`}
      onPress={onPress}
      style={({ pressed }) => [pressed ? s.pressed : null]}
    >
      <LinearGradient
        colors={[...coachingHubGradientColors(themeMode)]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={[s.bubble, s.row]}
      >
        {content}
      </LinearGradient>
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    bubble: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 0,
      paddingVertical: 10,
      paddingHorizontal: COACHING_PAGE.cardPad,
      borderRadius: COACHING_PAGE.cardRadius,
      overflow: "hidden",
      ...theme.shadows.card,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    avatarFallback: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    avatarInitials: {
      fontFamily: F.bold,
      fontSize: 18,
      color: "#FFFFFF",
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: "rgba(255, 255, 255, 0.82)",
    },
    name: {
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 26,
      letterSpacing: -0.5,
      color: "#FFFFFF",
    },
    trailing: {
      alignItems: "flex-end",
      gap: 8,
    },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: "#FFFFFF",
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
    },
    statusText: {
      fontFamily: F.bold,
      fontSize: 12,
    },
    pressed: { opacity: 0.92 },
  });
}
