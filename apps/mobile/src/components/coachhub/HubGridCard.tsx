import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface HubGridCardProps {
  themeMode: ThemeMode;
  title: string;
  subtitle: string;
  primaryLabel: string;
  onPrimaryPress: () => void;
  /** When set, renders a progress ring instead of a square icon. */
  ringProgress?: number;
  ringComplete?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  primaryVariant?: "primary" | "secondary";
}

export function HubGridCard({
  themeMode,
  title,
  subtitle,
  primaryLabel,
  onPrimaryPress,
  ringProgress,
  ringComplete = false,
  icon = "videocam-outline",
  primaryVariant = "secondary",
}: HubGridCardProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const showRing = ringProgress !== undefined || ringComplete;

  return (
    <View style={s.card}>
      {showRing ? (
        <CheckInRing
          themeMode={themeMode}
          progress={ringComplete ? 100 : (ringProgress ?? 72)}
          complete={ringComplete}
        />
      ) : (
        <View style={s.iconBox}>
          <Ionicons name={icon} size={20} color={c.textSecondary} />
        </View>
      )}

      <Text style={s.title} numberOfLines={1}>
        {title}
      </Text>
      <Text style={s.subtitle} numberOfLines={2}>
        {subtitle}
      </Text>

      <Pressable
        accessibilityRole="button"
        onPress={onPrimaryPress}
        style={({ pressed }) => [
          primaryVariant === "primary" ? s.btnPrimary : s.btnSecondary,
          pressed ? s.pressed : null,
        ]}
      >
        <Text style={primaryVariant === "primary" ? s.btnPrimaryText : s.btnSecondaryText}>
          {primaryLabel}
        </Text>
      </Pressable>
    </View>
  );
}

function CheckInRing({
  themeMode,
  progress,
  complete,
}: {
  themeMode: ThemeMode;
  progress: number;
  complete: boolean;
}) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const size = 48;
  const stroke = 4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, progress));
  const offset = circumference - (clamped / 100) * circumference;
  const track = theme.mode === "dark" ? "rgba(255,255,255,0.10)" : "rgba(18,18,18,0.08)";

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFillObject}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={track}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={c.primary}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={offset}
          strokeLinecap="round"
          rotation={-90}
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      {complete ? (
        <Ionicons name="checkmark" size={18} color={c.primary} />
      ) : (
        <Ionicons name="checkmark" size={16} color={c.textMuted} />
      )}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      flex: 1,
      borderRadius: COACHING_PAGE.cardRadius,
      padding: 16,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      ...theme.shadows.card,
    },
    iconBox: {
      width: 48,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    title: {
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.35,
      color: c.textPrimary,
      marginTop: 2,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 17,
      color: c.textSecondary,
      flex: 1,
      minHeight: 34,
    },
    btnPrimary: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      paddingVertical: 11,
      backgroundColor: c.primary,
      marginTop: 4,
    },
    btnPrimaryText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    btnSecondary: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      paddingVertical: 11,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(18,18,18,0.06)",
      marginTop: 4,
    },
    btnSecondaryText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    pressed: { opacity: 0.88 },
  });
}
