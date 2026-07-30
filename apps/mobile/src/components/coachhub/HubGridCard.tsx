import { StyleSheet, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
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
  primaryVariant?: "primary" | "secondary" | "live";
  /** Highlights the card when coach is live now. */
  accent?: "live";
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
  accent,
}: HubGridCardProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const isLive = accent === "live";
  const showRing = ringProgress !== undefined || ringComplete;

  const btnStyle =
    primaryVariant === "live"
      ? s.btnLive
      : primaryVariant === "primary"
        ? s.btnPrimary
        : s.btnSecondary;
  const btnTextStyle =
    primaryVariant === "live"
      ? s.btnLiveText
      : primaryVariant === "primary"
        ? s.btnPrimaryText
        : s.btnSecondaryText;

  return (
    <View style={[s.card, isLive ? s.cardLive : null]}>
      {isLive ? (
        <LinearGradient
          colors={[c.primary, c.primaryBright]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          pointerEvents="none"
          style={StyleSheet.absoluteFillObject}
        />
      ) : null}
      {isLive ? (
        <LinearGradient
          colors={["rgba(255,255,255,0.14)", "transparent"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          pointerEvents="none"
          style={StyleSheet.absoluteFillObject}
        />
      ) : null}

      {showRing ? (
        <CheckInRing
          themeMode={themeMode}
          progress={ringComplete ? 100 : (ringProgress ?? 72)}
          complete={ringComplete}
        />
      ) : isLive ? (
        <View style={s.liveIconBox}>
          <Ionicons name="videocam" size={20} color="#fff" />
        </View>
      ) : (
        <View style={s.iconBox}>
          <Ionicons name={icon} size={20} color={c.textSecondary} />
        </View>
      )}

      <Text style={[s.title, isLive ? s.titleLive : null]} numberOfLines={1}>
        {title}
      </Text>
      {isLive ? (
        <View style={s.liveSubtitleRow}>
          <View style={s.liveDot} />
          <Text style={s.liveSubtitle} numberOfLines={1}>
            {subtitle.toUpperCase()}
          </Text>
        </View>
      ) : (
        <Text style={s.subtitle} numberOfLines={2}>
          {subtitle}
        </Text>
      )}

      <Pressable
        accessibilityRole="button"
        onPress={onPrimaryPress}
        style={({ pressed }) => [btnStyle, pressed ? s.pressed : null]}
      >
        <Text style={btnTextStyle}>{primaryLabel}</Text>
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
  const size = 40;
  const stroke = 3.5;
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
        <Ionicons name="checkmark" size={16} color={c.primary} />
      ) : (
        <Ionicons name="checkmark" size={15} color={c.textMuted} />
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
      minHeight: 148,
      justifyContent: "space-between",
      borderRadius: COACHING_PAGE.cardRadius,
      padding: 12,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      overflow: "hidden",
    },
    cardLive: {
      borderColor: "rgba(255,255,255,0.22)",
      shadowColor: c.primary,
      shadowOpacity: 0.28,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: 6,
    },
    iconBox: {
      width: 36,
      height: 36,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    liveIconBox: {
      width: 36,
      height: 36,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.18)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,255,255,0.28)",
    },
    title: {
      fontFamily: F.semiBold,
      fontSize: 16,
      letterSpacing: -0.3,
      color: c.textPrimary,
      marginTop: 0,
    },
    titleLive: {
      color: "#fff",
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: c.textSecondary,
      flex: 1,
      minHeight: 32,
    },
    liveSubtitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flex: 1,
      minHeight: 24,
    },
    liveDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: "#fff",
    },
    liveSubtitle: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      color: "rgba(255,255,255,0.92)",
    },
    btnPrimary: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      paddingVertical: 9,
      backgroundColor: c.primary,
      marginTop: 0,
    },
    btnPrimaryText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    btnSecondary: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      paddingVertical: 9,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(18,18,18,0.06)",
      marginTop: 0,
    },
    btnSecondaryText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    btnLive: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      paddingVertical: 9,
      backgroundColor: "#fff",
      marginTop: 0,
    },
    btnLiveText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.primary,
    },
    pressed: { opacity: 0.88 },
  });
}
