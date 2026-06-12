import { forwardRef } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import { F } from "../../lib/fonts";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";

const STICKER_WIDTH = 400;

interface WorkoutShareStickerProps {
  stats: WorkoutShareStats;
}

const WorkoutShareSticker = forwardRef<View, WorkoutShareStickerProps>(
  function WorkoutShareSticker({ stats }, ref) {
    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <Image
              resizeMode="contain"
              source={require("../../../assets/vector-no-bg.png")}
              style={styles.logo}
            />
            {stats.hasPersonalRecord ? (
              <View style={styles.prBadge}>
                <Text style={styles.prBadgeText}>NEW PR</Text>
              </View>
            ) : null}
          </View>

          <Text numberOfLines={2} style={styles.title}>
            {stats.title}
          </Text>

          {stats.topLift ? (
            <View style={styles.heroBlock}>
              <Text style={styles.heroEyebrow}>TOP LIFT</Text>
              <Text style={styles.heroValue}>{stats.topLift.label}</Text>
              <Text numberOfLines={1} style={styles.heroExercise}>
                {stats.topLift.exerciseName}
              </Text>
            </View>
          ) : null}

          <View style={styles.statsRow}>
            <StickerStat label="TIME" value={stats.durationLabel} />
            {stats.volumeLabel ? (
              <StickerStat label="VOLUME" value={stats.volumeLabel} />
            ) : (
              <StickerStat label="SETS" value={stats.setsLabel} />
            )}
          </View>

          <Text style={styles.watermark}>fitfo.app</Text>
        </View>
      </View>
    );
  },
);

function StickerStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: {
    width: STICKER_WIDTH,
    backgroundColor: "transparent",
    padding: 8,
  },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.45)",
    backgroundColor: "rgba(8, 8, 8, 0.92)",
    paddingHorizontal: 22,
    paddingVertical: 20,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  logo: {
    width: 88,
    height: 28,
  },
  prBadge: {
    borderRadius: 999,
    backgroundColor: "rgba(49, 196, 141, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(49, 196, 141, 0.5)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  prBadgeText: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#31C48D",
  },
  title: {
    fontFamily: F.display,
    fontSize: 24,
    lineHeight: 28,
    color: "#FFF8F5",
    letterSpacing: -0.4,
  },
  heroBlock: {
    gap: 2,
  },
  heroEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: "#FF8238",
  },
  heroValue: {
    fontFamily: F.black,
    fontSize: 34,
    lineHeight: 38,
    color: "#FFF8F5",
    letterSpacing: -0.8,
  },
  heroExercise: {
    fontFamily: F.medium,
    fontSize: 13,
    color: "#C4B8B2",
  },
  statsRow: {
    flexDirection: "row",
    gap: 10,
  },
  statCell: {
    flex: 1,
    borderRadius: 14,
    backgroundColor: "rgba(30, 30, 30, 0.95)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.1,
    color: "#8A8078",
  },
  statValue: {
    fontFamily: F.bold,
    fontSize: 16,
    color: "#FFF8F5",
    letterSpacing: -0.2,
  },
  watermark: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(255, 130, 56, 0.85)",
    letterSpacing: 0.4,
  },
});

export default WorkoutShareSticker;
