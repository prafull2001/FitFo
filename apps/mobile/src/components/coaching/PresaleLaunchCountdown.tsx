import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  formatLaunchDate,
  getCountdownParts,
  padCountdown,
  parseLaunchAt,
} from "../../lib/presaleCountdown";
import { getTheme, type ThemeMode } from "../../theme";

interface PresaleLaunchCountdownProps {
  launchAt: string;
  coachName?: string | null;
  themeMode?: ThemeMode;
  /** Compact inline banner vs full card with headline. */
  variant?: "banner" | "card";
}

function CountdownUnit({
  label,
  value,
  themeMode = "dark",
}: {
  label: string;
  value: string;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createUnitStyles(themeMode), [themeMode]);
  return (
    <View style={s.unit}>
      <Text style={s.value} translate={false}>
        {value}
      </Text>
      <Text style={s.label} translate={false}>
        {label}
      </Text>
    </View>
  );
}

export function PresaleLaunchCountdown({
  launchAt,
  coachName = null,
  themeMode = "dark",
  variant = "card",
}: PresaleLaunchCountdownProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const target = useMemo(() => parseLaunchAt(launchAt), [launchAt]);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!target) return null;

  const parts = getCountdownParts(target, now);
  const hasStarted = parts.totalMs <= 0;
  const launchLabel = formatLaunchDate(launchAt);
  const showDays = parts.days > 0;

  if (variant === "banner") {
    return (
      <View style={s.banner}>
        <Text style={s.bannerEyebrow} translate={false}>
          {hasStarted ? "Launching now" : "Community opens in"}
        </Text>
        {!hasStarted ? (
          <Text style={s.bannerCountdown} translate={false}>
            {showDays ? `${parts.days}d ` : ""}
            {padCountdown(parts.hours)}:{padCountdown(parts.minutes)}:
            {padCountdown(parts.seconds)}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={s.card}>
      <Text style={s.eyebrow} translate={false}>
        {hasStarted ? "Launch day" : "Community opens soon"}
      </Text>
      <Text style={s.title}>
        {hasStarted
          ? "Coaching unlocks shortly"
          : launchLabel
            ? `Opens ${launchLabel}`
            : "Countdown to launch"}
      </Text>
      {coachName ? (
        <Text style={s.body}>
          {hasStarted
            ? `Your full program with ${coachName} is about to unlock.`
            : `Meet other founding members in the presale lounge while you wait.`}
        </Text>
      ) : null}
      {!hasStarted ? (
        <View style={s.unitsRow}>
          {showDays ? (
            <CountdownUnit label="Days" value={padCountdown(parts.days)} themeMode={themeMode} />
          ) : null}
          <CountdownUnit label="Hrs" value={padCountdown(parts.hours)} themeMode={themeMode} />
          <CountdownUnit label="Min" value={padCountdown(parts.minutes)} themeMode={themeMode} />
          <CountdownUnit label="Sec" value={padCountdown(parts.seconds)} themeMode={themeMode} />
        </View>
      ) : (
        <View style={s.livePill}>
          <View style={[s.liveDot, { backgroundColor: theme.colors.primary }]} />
          <Text style={s.liveText} translate={false}>
            Stand by
          </Text>
        </View>
      )}
    </View>
  );
}

function createUnitStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    unit: {
      minWidth: 54,
      alignItems: "center",
      gap: 4,
    },
    value: {
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 26,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    label: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1,
      color: c.textMuted,
      textTransform: "uppercase",
    },
  });
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.34)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(255,111,34,0.08)",
      paddingHorizontal: 18,
      paddingVertical: 18,
      gap: 8,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      color: c.primary,
      textTransform: "uppercase",
    },
    title: {
      fontFamily: F.bold,
      fontSize: 20,
      lineHeight: 26,
      color: c.textPrimary,
    },
    body: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textSecondary,
    },
    unitsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
      marginTop: 6,
    },
    livePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      alignSelf: "flex-start",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.35)",
      backgroundColor: "rgba(255,111,34,0.12)",
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginTop: 4,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    liveText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.primary,
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    banner: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.28)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.10)" : "rgba(255,111,34,0.08)",
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    bannerEyebrow: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textSecondary,
    },
    bannerCountdown: {
      fontFamily: F.bold,
      fontSize: 16,
      color: c.primary,
      fontVariant: ["tabular-nums"],
    },
  });
}
