import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../../theme";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";

interface WorkoutSessionStatsCardProps {
  stats: WorkoutShareStats;
  themeMode?: ThemeMode;
}

function StatCell({
  label,
  value,
  icon,
  iconColor,
  styles,
}: {
  label: string;
  value: string;
  icon?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statValueRow}>
        {icon ? (
          <Ionicons color={iconColor} name={icon} size={16} style={styles.statIcon} />
        ) : null}
        <Text numberOfLines={1} style={styles.statValue}>
          {value}
        </Text>
      </View>
    </View>
  );
}

export function WorkoutSessionStatsCard({
  stats,
  themeMode = "light",
}: WorkoutSessionStatsCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const setCount = stats.setsLabel.replace(/\s*sets?$/i, "").trim();
  const caloriesValue =
    stats.caloriesLabel?.replace(/\s*cal$/i, "").trim() ?? null;

  return (
    <View style={styles.card}>
      <View style={styles.statsRow}>
        <StatCell label="Time" styles={styles} value={stats.durationLabel} />
        {stats.volumeLabel ? (
          <StatCell label="Volume" styles={styles} value={stats.volumeLabel} />
        ) : null}
        <StatCell label="Sets" styles={styles} value={setCount} />
      </View>

      <View style={styles.statsRow}>
        <StatCell
          icon="medal-outline"
          iconColor="#D4A017"
          label="Records"
          styles={styles}
          value={`${stats.prCount}`}
        />
        {caloriesValue ? (
          <StatCell
            icon="flame"
            iconColor="#FF6F22"
            label="Calories"
            styles={styles}
            value={caloriesValue}
          />
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      gap: 12,
      paddingHorizontal: 4,
    },
    statsRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    statCell: {
      flexGrow: 1,
      flexBasis: "30%",
      minWidth: 96,
      gap: 4,
    },
    statLabel: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 12,
      fontWeight: "600",
    },
    statValueRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
    },
    statIcon: {
      marginTop: 1,
    },
    statValue: {
      color: theme.colors.textPrimary,
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "700",
    },
  });
