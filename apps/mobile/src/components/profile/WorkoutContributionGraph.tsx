import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import type { ContributionGraph } from "../../lib/stats";
import { getTheme, type ThemeMode } from "../../theme";

interface WorkoutContributionGraphProps {
  graph: ContributionGraph;
  themeMode?: ThemeMode;
}

const GAP = 3;
const WEEKDAY_COL_WIDTH = 14;
const WEEKDAY_LABELS = ["", "M", "", "W", "", "F", ""];

// Maps a day's workout count to an alpha so busier days read darker — GitHub style.
function intensityAlpha(count: number, maxCount: number): number {
  if (count <= 0) {
    return 0;
  }
  if (maxCount <= 1) {
    return 1;
  }
  const ratio = count / maxCount;
  // Three visible buckets above the empty state.
  if (ratio <= 0.34) return 0.45;
  if (ratio <= 0.67) return 0.7;
  return 1;
}

/** GitHub-style contribution grid of completed-workout days. Columns = weeks, rows = weekdays. */
export function WorkoutContributionGraph({
  graph,
  themeMode = "dark",
}: WorkoutContributionGraphProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const emptyColor = theme.mode === "dark" ? theme.colors.surfaceMuted : theme.colors.track;

  const columns = useMemo(() => graph.weeks, [graph.weeks]);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Activity</Text>
        <Text style={styles.subtitle}>
          {graph.totalDays} active {graph.totalDays === 1 ? "day" : "days"}
        </Text>
      </View>

      <View style={styles.gridRow}>
        <View style={styles.weekdayCol}>
          {WEEKDAY_LABELS.map((label, index) => (
            <View key={index} style={styles.weekdayCell}>
              <Text style={styles.weekdayText}>{label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.grid}>
          {columns.map((week, weekIndex) => (
            <View key={weekIndex} style={styles.weekCol}>
              {week.map((day) => {
                const alpha = intensityAlpha(day.count, graph.maxCount);
                return (
                  <View
                    key={day.date}
                    style={[
                      styles.cell,
                      day.isFuture
                        ? styles.cellFuture
                        : alpha === 0
                          ? { backgroundColor: emptyColor }
                          : { backgroundColor: withAlpha(theme.colors.primary, alpha) },
                    ]}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </View>

      <View style={styles.legendRow}>
        <Text style={styles.legendText}>Less</Text>
        <View style={[styles.legendCell, { backgroundColor: emptyColor }]} />
        <View style={[styles.legendCell, { backgroundColor: withAlpha(theme.colors.primary, 0.45) }]} />
        <View style={[styles.legendCell, { backgroundColor: withAlpha(theme.colors.primary, 0.7) }]} />
        <View style={[styles.legendCell, { backgroundColor: theme.colors.primary }]} />
        <Text style={styles.legendText}>More</Text>
      </View>
    </View>
  );
}

// Hex (#RRGGBB) → rgba with the given alpha.
function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    gridRow: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: GAP,
    },
    weekdayCol: {
      width: WEEKDAY_COL_WIDTH,
      gap: GAP,
      justifyContent: "space-between",
    },
    weekdayCell: {
      flex: 1,
      justifyContent: "center",
    },
    weekdayText: {
      color: theme.colors.textMuted,
      fontSize: 9,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    grid: {
      flex: 1,
      flexDirection: "row",
      gap: GAP,
      minWidth: 0,
    },
    weekCol: {
      flex: 1,
      minWidth: 0,
      gap: GAP,
    },
    cell: {
      width: "100%",
      aspectRatio: 1,
      borderRadius: 3,
    },
    cellFuture: {
      backgroundColor: "transparent",
    },
    legendRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 4,
    },
    legendText: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginHorizontal: 2,
    },
    legendCell: {
      width: 11,
      height: 11,
      borderRadius: 3,
    },
  });
