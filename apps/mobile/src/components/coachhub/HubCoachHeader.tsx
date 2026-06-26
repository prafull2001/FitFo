import { Image, StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingHubCoach } from "../../lib/api";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface HubCoachHeaderProps {
  coach: CoachingHubCoach;
  themeMode: ThemeMode;
  statusLabel?: string;
}

function coachInitials(name: string | null | undefined): string {
  const parts = (name ?? "Coach").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

export function HubCoachHeader({ coach, themeMode, statusLabel = "Active" }: HubCoachHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const name = coach.name ?? "Your coach";

  return (
    <View style={s.row}>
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

      <View style={s.statusPill}>
        <View style={s.statusDot} />
        <Text style={s.statusText}>{statusLabel}</Text>
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginBottom: COACHING_PAGE.headerBottom,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: c.surfaceMuted,
    },
    avatarFallback: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    avatarInitials: {
      fontFamily: F.bold,
      fontSize: 18,
      color: mode === "dark" ? "#1a1208" : "#fff",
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
      color: c.primary,
    },
    name: {
      fontFamily: F.bold,
      fontSize: 26,
      lineHeight: 30,
      letterSpacing: -0.6,
      color: c.textPrimary,
    },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(18,18,18,0.06)",
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: c.success,
    },
    statusText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.success,
    },
  });
}
