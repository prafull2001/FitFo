import { Image, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingHubCoach } from "../../lib/api";

interface CoachProfileMiniCardProps {
  themeMode: ThemeMode;
  coach: CoachingHubCoach;
  onViewProfile?: () => void;
}

export function CoachProfileMiniCard({ themeMode, coach, onViewProfile }: CoachProfileMiniCardProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const handle = coach.handle?.replace(/^@/, "");
  return (
    <View style={s.card}>
      <View style={s.row}>
        {coach.avatarUrl ? (
          <Image source={{ uri: coach.avatarUrl }} style={s.avatar} />
        ) : (
          <View style={[s.avatar, s.avatarFallback]}>
            <Ionicons name="barbell" size={20} color="#fff" />
          </View>
        )}
        <View style={s.info}>
          <Text style={s.eyebrow}>Your Coach</Text>
          <Text style={s.name} numberOfLines={1}>
            {coach.name ?? "Your coach"}
          </Text>
          {handle ? <Text style={s.handle}>@{handle}</Text> : null}
        </View>
      </View>
      {onViewProfile ? (
        <Pressable style={s.link} onPress={onViewProfile} accessibilityRole="button">
          <Text style={s.linkText}>View coaching profile</Text>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 16,
      gap: 12,
    },
    row: { flexDirection: "row", alignItems: "center", gap: 14 },
    avatar: { width: 52, height: 52, borderRadius: 999, backgroundColor: c.surfaceMuted },
    avatarFallback: { backgroundColor: c.primary, alignItems: "center", justifyContent: "center" },
    info: { flex: 1, gap: 2 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    name: { fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    handle: { fontFamily: F.regular, fontSize: 13, color: c.textSecondary },
    link: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      paddingTop: 12,
    },
    linkText: { fontFamily: F.semiBold, fontSize: 14, color: c.primary },
  });
}
