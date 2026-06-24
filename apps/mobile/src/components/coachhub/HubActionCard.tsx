import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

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
  body: string;
  badge?: { label: string; tone?: HubBadgeTone };
  primary?: HubCta;
  secondary?: { label: string; onPress: () => void };
  /** The check-in card — slightly larger, gradient surface. */
  prominent?: boolean;
  /** Live-now — urgent orange glow. */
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
  const s = createStyles(themeMode);

  const Card = ({ children }: { children: React.ReactNode }) =>
    prominent || urgent ? (
      <LinearGradient
        colors={
          urgent
            ? [theme.colors.primary, theme.colors.primaryBright]
            : [theme.colors.surfaceStrong, theme.colors.surface]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[s.card, urgent ? s.cardUrgent : s.cardProminent]}
      >
        {children}
      </LinearGradient>
    ) : (
      <View style={s.card}>{children}</View>
    );

  return (
    <Card>
      <View style={s.headerRow}>
        <View style={[s.iconWrap, urgent ? s.iconWrapUrgent : null]}>
          <Ionicons
            name={icon}
            size={20}
            color={urgent ? "#fff" : theme.colors.primary}
          />
        </View>
        {badge ? <Badge themeMode={themeMode} label={badge.label} tone={badge.tone ?? "neutral"} /> : null}
      </View>

      <Text style={[s.title, urgent ? s.titleUrgent : null]} numberOfLines={2}>
        {title}
      </Text>
      <Text style={[s.body, urgent ? s.bodyUrgent : null]} numberOfLines={3}>
        {body}
      </Text>

      {primary || secondary ? (
        <View style={s.ctaRow}>
          {primary ? (
            <Pressable
              accessibilityRole="button"
              disabled={primary.disabled || primary.loading}
              onPress={primary.onPress}
              style={({ pressed }) => [
                s.primaryBtn,
                urgent ? s.primaryBtnUrgent : null,
                primary.disabled ? s.primaryBtnDisabled : null,
                pressed ? s.pressed : null,
              ]}
            >
              <Text style={[s.primaryBtnText, urgent ? s.primaryBtnTextUrgent : null]}>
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
    </Card>
  );
}

function Badge({
  themeMode,
  label,
  tone,
}: {
  themeMode: ThemeMode;
  label: string;
  tone: HubBadgeTone;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const toneStyle =
    tone === "live"
      ? s.badgeLive
      : tone === "success"
        ? s.badgeSuccess
        : tone === "due"
          ? s.badgeDue
          : s.badgeNeutral;
  const dotColor =
    tone === "live"
      ? "#fff"
      : tone === "success"
        ? theme.colors.success
        : tone === "due"
          ? theme.colors.primary
          : theme.colors.textMuted;
  return (
    <View style={[s.badge, toneStyle]}>
      {tone === "live" ? <View style={[s.badgeDot, { backgroundColor: dotColor }]} /> : null}
      <Text style={[s.badgeText, tone === "live" ? s.badgeTextLive : null]}>{label}</Text>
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
      padding: 18,
      gap: 10,
    },
    cardProminent: {
      padding: 20,
      borderColor: c.border,
    },
    cardUrgent: {
      borderColor: "transparent",
      ...theme.shadows.primary,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    iconWrapUrgent: {
      backgroundColor: "rgba(255,255,255,0.18)",
    },
    title: {
      fontFamily: F.display,
      fontSize: 19,
      color: c.textPrimary,
    },
    titleUrgent: { color: "#fff" },
    body: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
    },
    bodyUrgent: { color: "rgba(255,255,255,0.92)" },
    ctaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 4,
    },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 999,
      alignItems: "center",
    },
    primaryBtnUrgent: { backgroundColor: "#fff" },
    primaryBtnDisabled: { opacity: 0.5 },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    primaryBtnTextUrgent: { color: c.primary },
    secondaryBtn: {
      paddingVertical: 12,
      paddingHorizontal: 8,
    },
    secondaryBtnText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.primary,
    },
    secondaryBtnTextUrgent: { color: "#fff" },
    pressed: { opacity: 0.85 },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
    },
    badgeNeutral: { backgroundColor: c.surfaceMuted },
    badgeDue: { backgroundColor: mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)" },
    badgeSuccess: { backgroundColor: c.successSoft },
    badgeLive: { backgroundColor: "rgba(255,255,255,0.22)" },
    badgeDot: { width: 7, height: 7, borderRadius: 999 },
    badgeText: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textSecondary,
    },
    badgeTextLive: { color: "#fff" },
  });
}
