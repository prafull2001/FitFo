import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { ProfileSection } from "./ProfileSection";
import type { ContributionGraph } from "../../lib/stats";
import { getTheme, type ThemeMode } from "../../theme";

interface WorkoutContributionGraphProps {
  graph: ContributionGraph;
  themeMode?: ThemeMode;
  /** Plain layout for tabbed profile views — no outer card chrome. */
  variant?: "card" | "plain";
}

const GAP = 3;
const WEEKDAY_COL_WIDTH = 14;
const WEEKDAY_LABELS = ["", "M", "", "W", "", "F", ""];

/** GitHub-style contribution grid of completed-workout days. Columns = weeks, rows = weekdays. */
export function WorkoutContributionGraph({
  graph,
  themeMode = "dark",
  variant = "card",
}: WorkoutContributionGraphProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const emptyColor = theme.mode === "dark" ? theme.colors.surfaceMuted : theme.colors.track;
  const activeColor = theme.colors.primary;

  const columns = useMemo(() => graph.weeks, [graph.weeks]);

  const body = (
    <>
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
                const active = day.count > 0;
                return (
                  <View
                    key={day.date}
                    style={[
                      styles.cell,
                      day.isFuture
                        ? styles.cellFuture
                        : active
                          ? { backgroundColor: activeColor }
                          : { backgroundColor: emptyColor },
                    ]}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </View>

      <View style={styles.legendRow}>
        <View style={[styles.legendCell, { backgroundColor: emptyColor }]} />
        <View style={[styles.legendCell, { backgroundColor: activeColor }]} />
      </View>
    </>
  );

  if (variant === "plain") {
    return <View style={styles.plainWrap}>{body}</View>;
  }

  return (
    <ProfileSection
      subtitle={`${graph.totalDays} active ${graph.totalDays === 1 ? "day" : "days"}`}
      themeMode={themeMode}
      title="Activity"
    >
      {body}
    </ProfileSection>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    plainWrap: {
      gap: 10,
      paddingTop: 4,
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
    legendCell: {
      width: 11,
      height: 11,
      borderRadius: 3,
    },
  });
