import { forwardRef } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";

const STICKER_WIDTH = 360;
const STICKER_HEIGHT = 520;
const ORANGE = "#FF6B2C";

export const WORKOUT_SHARE_STICKER_WIDTH = STICKER_WIDTH;
export const WORKOUT_SHARE_STICKER_HEIGHT = STICKER_HEIGHT;

interface WorkoutShareStickerProps {
  stats: WorkoutShareStats;
  highlightedSetId?: string | null;
}

/**
 * A quiet, transparent Instagram Story sticker. Instagram receives the gym
 * photo as its background; this view paints only the centered workout read.
 */
const WorkoutShareSticker = forwardRef<View, WorkoutShareStickerProps>(
  function WorkoutShareSticker({ stats, highlightedSetId = null }, ref) {
    const highlightedSet = highlightedSetId
      ? stats.highlightSets.find((set) => set.id === highlightedSetId) ?? null
      : null;

    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <View style={styles.content}>
          <View style={styles.statsStack}>
            <StatRead label="TOTAL WEIGHT" value={stats.volumeLabel ?? "—"} />
            <StatRead label="TIME" value={stats.durationLabel} />

            {highlightedSet ? (
              <View style={styles.topSet}>
                <Text style={styles.topSetLabel}>★ TOP SET</Text>
                <Text numberOfLines={1} style={styles.topSetName}>
                  {highlightedSet.exerciseName}
                </Text>
                <Text numberOfLines={1} style={styles.topSetDetail}>
                  {highlightedSet.valueLabel}
                </Text>
              </View>
            ) : null}

            <Ionicons color={ORANGE} name="barbell" size={34} />
          </View>

          <View style={styles.brandLockup}>
            <Image
              resizeMode="contain"
              source={require("../../../assets/vector-no-bg.png")}
              style={styles.logo}
            />
            <Text style={styles.brandName}>fitfo</Text>
          </View>
        </View>
      </View>
    );
  },
);

function StatRead({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statRead}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={styles.statValue}>
        {value}
      </Text>
    </View>
  );
}

const textShadow = {
  textShadowColor: "rgba(0, 0, 0, 0.68)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
};

const styles = StyleSheet.create({
  canvas: {
    width: STICKER_WIDTH,
    height: STICKER_HEIGHT,
    backgroundColor: "transparent",
  },
  content: {
    flex: 1,
    alignItems: "center",
    backgroundColor: "transparent",
    paddingHorizontal: 20,
    paddingTop: 84,
    paddingBottom: 30,
  },
  statsStack: {
    width: "100%",
    alignItems: "center",
    gap: 32,
  },
  statRead: {
    alignItems: "center",
    gap: 3,
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 2.8,
    color: "rgba(255, 248, 245, 0.9)",
    textAlign: "center",
    ...textShadow,
  },
  statValue: {
    maxWidth: "100%",
    fontFamily: F.condensedBlack,
    fontSize: 58,
    lineHeight: 62,
    color: "#FFF8F5",
    letterSpacing: -1.1,
    textAlign: "center",
    ...textShadow,
  },
  topSet: {
    width: "100%",
    alignItems: "center",
    gap: 6,
    marginTop: 7,
  },
  topSetLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 3,
    color: ORANGE,
    textAlign: "center",
    ...textShadow,
  },
  topSetName: {
    width: "100%",
    fontFamily: F.condensedBlack,
    fontSize: 30,
    lineHeight: 34,
    color: "#FFF8F5",
    letterSpacing: -0.6,
    textAlign: "center",
    ...textShadow,
  },
  topSetDetail: {
    width: "100%",
    fontFamily: F.semiBold,
    fontSize: 18,
    lineHeight: 23,
    color: "rgba(255, 248, 245, 0.94)",
    textAlign: "center",
    ...textShadow,
  },
  brandLockup: {
    marginTop: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  logo: {
    width: 27,
    height: 24,
  },
  brandName: {
    fontFamily: F.displayMedium,
    fontSize: 24,
    lineHeight: 28,
    color: "#FFF8F5",
    letterSpacing: -0.3,
    ...textShadow,
  },
});

export default WorkoutShareSticker;
