import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { getTheme, type ThemeMode } from "../../theme";
import type { WorkoutMuscleSplitRow } from "../../lib/workoutShareMuscleData";

interface WorkoutMuscleSplitCardProps {
  rows: readonly WorkoutMuscleSplitRow[];
  themeMode?: ThemeMode;
}

export function WorkoutMuscleSplitCard({
  rows,
  themeMode = "light",
}: WorkoutMuscleSplitCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (rows.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Muscle Split</Text>
      <View style={styles.rows}>
        {rows.map((row) => (
          <View key={row.group} style={styles.row}>
            <View style={styles.rowHeader}>
              <Text numberOfLines={1} style={styles.groupLabel}>
                {row.group}
              </Text>
              <Text style={styles.percentLabel}>{row.percent}%</Text>
            </View>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  {
                    width: `${Math.max(4, row.percent)}%`,
                  },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "700",
    },
    rows: {
      gap: 10,
    },
    row: {
      gap: 6,
    },
    rowHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 8,
    },
    groupLabel: {
      color: theme.colors.textSecondary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "600",
    },
    percentLabel: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "700",
    },
    track: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.surfaceMuted,
      borderRadius: 999,
      height: 6,
      overflow: "hidden",
    },
    fill: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      height: "100%",
    },
  });
