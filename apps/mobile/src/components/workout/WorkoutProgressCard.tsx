import React from "react";
import {
  View,
  StyleSheet,
} from "react-native";
import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";

const C = darkColors;

interface WorkoutProgressCardProps {
  title: string;
  elapsed: number;
  isPaused: boolean;
  done: number;
  total: number;
}

export default function WorkoutProgressCard({
  title,
  elapsed,
  isPaused,
  done,
  total,
}: WorkoutProgressCardProps) {
  const ratio = total > 0 ? done / total : 0;
  const percent = Math.round(ratio * 100);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text style={[styles.eyebrow, isPaused && styles.eyebrowPaused]}>
            {formatClock(elapsed)} · {isPaused ? "PAUSED" : "IN PROGRESS"}
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <Text style={styles.setsCounter}>
          {done}/{total} SETS
        </Text>
      </View>

      <View style={styles.progressRow}>
        <Text style={styles.setsLine}>
          <Text style={styles.setsAccent}>
            {done} of {total}
          </Text>
          <Text style={styles.setsMuted}> sets completed</Text>
        </Text>
        <Text style={styles.percent}>{percent}%</Text>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.max(0, percent)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: C.surfaceStrong,
    borderWidth: 1,
    borderColor: C.borderSoft,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
  },
  eyebrowPaused: {
    color: C.textMuted,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
    color: C.textPrimary,
    marginTop: 2,
  },
  setsCounter: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1,
    color: C.textMuted,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  setsLine: {
    fontFamily: F.medium,
    fontSize: 14,
  },
  setsAccent: {
    fontFamily: F.bold,
    color: C.primary,
  },
  setsMuted: {
    fontFamily: F.medium,
    color: C.textSecondary,
  },
  percent: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
  },
  track: {
    height: 4,
    borderRadius: 999,
    backgroundColor: C.borderSoft,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: C.primary,
  },
});
