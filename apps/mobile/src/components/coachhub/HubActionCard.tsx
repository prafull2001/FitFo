import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  coachingCardGlowColors,
  createCoachingPageStyles,
} from "../coaching/coachingTabStyles";

export type HubBadgeTone = "neutral" | "live" | "success" | "due";

export interface HubCta {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}

interface HubActionCardProps {
  themeMode: ThemeMode;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  badge?: { label: string; tone?: HubBadgeTone };
  primary?: HubCta;
  secondary?: { label: string; onPress: () => void };
  prominent?: boolean;
  urgent?: boolean;
}

export function HubActionCard({
  themeMode,
  icon,
  title,
  body,
  badge,
  primary,
  secondary,
  prominent = false,
  urgent = false,
}: HubActionCardProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);

  const showGlow = prominent && !urgent;
  const iconOnPrimary = prominent && !urgent;

  return (
    <View style={[shared.card, urgent ? s.cardUrgent : null, !prominent && !urgent ? shared.cardMuted : null]}>
      {showGlow ? (
        <LinearGradient
          colors={coachingCardGlowColors(themeMode)}
          pointerEvents="none"
          style={StyleSheet.absoluteFillObject}
        />
      ) : null}
      {urgent ? (
        <LinearGradient
          colors={[theme.colors.primary, theme.colors.primaryBright]}
          pointerEvents="none"
          style={StyleSheet.absoluteFillObject}
        />
      ) : null}

      <View style={s.topRow}>
        <View style={[s.icon, !iconOnPrimary && !urgent ? s.iconMuted : null, urgent ? s.iconUrgent : null]}>
          <Ionicons
            name={icon}
            size={19}
            color={iconOnPrimary || urgent ? theme.colors.surface : theme.colors.primary}
          />
        </View>
        <Text style={[s.title, urgent ? s.textOnUrgent : null]} numberOfLines={1}>
          {title}
        </Text>
        {badge ? <Badge themeMode={themeMode} label={badge.label} tone={badge.tone ?? "neutral"} urgent={urgent} /> : null}
      </View>

      {body ? (
        <Text style={[s.body, urgent ? s.bodyOnUrgent : null]} numberOfLines={2}>
          {body}
        </Text>
      ) : null}

      {primary || secondary ? (
        <View style={s.ctaRow}>
          {primary ? (
            <Pressable
              accessibilityRole="button"
              disabled={primary.disabled || primary.loading}
              onPress={primary.onPress}
              style={({ pressed }) => [
                shared.primaryBtn,
                urgent ? s.primaryBtnUrgent : null,
                primary.disabled ? s.btnDisabled : null,
                pressed ? s.pressed : null,
              ]}
            >
              <Text style={[shared.primaryBtnText, urgent ? s.primaryBtnTextUrgent : null]}>
                {primary.label}
              </Text>
            </Pressable>
          ) : null}
          {secondary ? (
            <Pressable
              accessibilityRole="button"
              onPress={secondary.onPress}
              style={({ pressed }) => [s.secondaryBtn, pressed ? s.pressed : null]}
            >
              <Text style={[s.secondaryBtnText, urgent ? s.secondaryBtnTextUrgent : null]}>
                {secondary.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Badge({
  themeMode,
  label,
  tone,
  urgent,
}: {
  themeMode: ThemeMode;
  label: string;
  tone: HubBadgeTone;
  urgent: boolean;
}) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);
  const toneStyle =
    tone === "live"
      ? s.badgeLive
      : tone === "success"
        ? s.badgeSuccess
        : tone === "due"
          ? s.badgeDue
          : s.badgeNeutral;
  return (
    <View style={[shared.pill, toneStyle, urgent ? s.badgeOnUrgent : null]}>
      {tone === "live" || tone === "due" ? (
        <View
          style={[
            shared.pillDot,
            tone === "live" && urgent ? { backgroundColor: "#fff" } : null,
          ]}
        />
      ) : null}
      <Text style={[shared.pillText, tone === "due" ? s.pillTextDue : null, urgent ? s.pillTextUrgent : null]}>
        {label}
      </Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    icon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    iconMuted: {
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    iconUrgent: {
      backgroundColor: "rgba(255,255,255,0.22)",
    },
    title: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.4,
      color: c.textPrimary,
    },
    body: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    cardUrgent: {
      borderColor: "transparent",
      ...theme.shadows.primary,
    },
    textOnUrgent: { color: "#fff" },
    bodyOnUrgent: { color: "rgba(255,255,255,0.92)" },
    ctaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 2,
    },
    primaryBtnUrgent: { backgroundColor: "#fff" },
    primaryBtnTextUrgent: { color: c.primary },
    btnDisabled: { opacity: 0.5 },
    secondaryBtn: { paddingVertical: 9, paddingHorizontal: 4 },
    secondaryBtnText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.primary,
    },
    secondaryBtnTextUrgent: { color: "#fff" },
    pressed: { opacity: 0.88 },
    badgeNeutral: {},
    badgeDue: {
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)",
    },
    badgeSuccess: { backgroundColor: c.successSoft },
    badgeLive: { backgroundColor: "rgba(255,255,255,0.22)" },
    badgeOnUrgent: { backgroundColor: "rgba(255,255,255,0.18)" },
    pillTextDue: { color: c.primaryBright },
    pillTextUrgent: { color: "#fff" },
  });
}
