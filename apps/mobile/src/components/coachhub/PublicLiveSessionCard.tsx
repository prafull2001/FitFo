import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { COACHING_PAGE, coachingHubGradientColors } from "../coaching/coachingTabStyles";
import type { CoachingLiveSession } from "../../lib/api";

interface PublicLiveSessionCardProps {
  session: CoachingLiveSession;
  themeMode: ThemeMode;
  onPress: () => void;
  featured?: boolean;
}

export function PublicLiveSessionCard({
  session,
  themeMode,
  onPress,
  featured = false,
}: PublicLiveSessionCardProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode, featured);
  const title = session.title?.trim() || "FitFo Live";
  const description = session.description?.trim();
  const coachName =
    session.coach_name?.trim() ||
    (session.coach_handle?.trim() ? `@${session.coach_handle.trim()}` : null);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.shell, pressed ? s.pressed : null]}
    >
      <LinearGradient
        colors={coachingHubGradientColors(themeMode)}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={s.accentBar}
      />
      <LinearGradient
        colors={["rgba(255,255,255,0.10)", "transparent"]}
        pointerEvents="none"
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFillObject}
      />

      <View style={s.topRow}>
        <View style={s.livePill}>
          <View style={s.liveDot} />
          <Text style={s.livePillText}>Live</Text>
        </View>
        {featured ? (
          <Text style={s.featuredTag}>On air now</Text>
        ) : null}
      </View>

      <Text numberOfLines={2} style={s.title}>
        {title}
      </Text>
      {coachName ? (
        <Text numberOfLines={1} style={s.coach}>
          with {coachName}
        </Text>
      ) : null}
      {description ? (
        <Text numberOfLines={featured ? 3 : 2} style={s.body}>
          {description}
        </Text>
      ) : (
        <Text style={s.body}>Free for everyone — jump in while the coach is live.</Text>
      )}

      <View style={s.footer}>
        <Text style={s.footerHint}>Tap to watch</Text>
        <View style={s.watchBtn}>
          <Text style={s.watchText}>Watch</Text>
          <Ionicons color="#fff" name="arrow-forward" size={15} />
        </View>
      </View>
    </Pressable>
  );
}

function createStyles(mode: ThemeMode, featured: boolean) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    shell: {
      overflow: "hidden",
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: mode === "dark" ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.22)",
      backgroundColor: c.surface,
      paddingVertical: featured ? 16 : 14,
      paddingHorizontal: 16,
      paddingLeft: 20,
      gap: 10,
      ...theme.shadows.card,
    },
    pressed: {
      opacity: 0.92,
      transform: [{ scale: 0.992 }],
    },
    accentBar: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      width: 4,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    livePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 4,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)",
    },
    liveDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: c.error,
    },
    livePillText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      color: c.primary,
    },
    featuredTag: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    title: {
      fontFamily: F.bold,
      fontSize: featured ? 22 : 18,
      lineHeight: featured ? 26 : 22,
      letterSpacing: -0.5,
      color: c.textPrimary,
    },
    coach: {
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: -0.1,
      color: c.primary,
      marginTop: -4,
    },
    body: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginTop: 2,
    },
    footerHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textMuted,
    },
    watchBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 9,
      paddingHorizontal: 14,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.primary,
    },
    watchText: {
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: -0.1,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
  });
}
