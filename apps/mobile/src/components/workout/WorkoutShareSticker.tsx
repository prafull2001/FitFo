import {
  forwardRef } from "react";
import { Image,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";

import { F } from "../../lib/fonts";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";

const STICKER_WIDTH = 360;

export const WORKOUT_SHARE_STICKER_WIDTH = STICKER_WIDTH;

interface WorkoutShareStickerProps {
  stats: WorkoutShareStats;
  stickerStat?: { value: string; label: string };
}

const WorkoutShareSticker = forwardRef<View, WorkoutShareStickerProps>(
  function WorkoutShareSticker({ stats, stickerStat }, ref) {
    const statValue = stickerStat?.value ?? (stats.volumeLabel ?? stats.setsLabel);
    const statLabel = stickerStat?.label ?? (stats.volumeLabel ? "volume lifted" : null);

    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <View style={styles.content}>
          <Image
            resizeMode="contain"
            source={require("../../../assets/vector-no-bg.png")}
            style={styles.logo}
          />

          <Text style={styles.trackedWith}>tracked with fitfo</Text>

          <Text style={styles.statValue}>{statValue}</Text>
          {statLabel ? (
            <Text style={styles.statLabel}>{statLabel}</Text>
          ) : null}

          <Text numberOfLines={2} style={styles.workoutName}>
            {stats.title}
          </Text>

          <View style={styles.storePill}>
            <Text style={styles.storePillText}>view on fitfo</Text>
          </View>
        </View>
      </View>
    );
  },
);

const stickerTextShadow = {
  textShadowColor: "rgba(0, 0, 0, 0.55)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
};

const styles = StyleSheet.create({
  canvas: {
    width: STICKER_WIDTH,
    backgroundColor: "transparent",
  },
  content: {
    alignItems: "center",
    backgroundColor: "transparent",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  logo: {
    width: 96,
    height: 30,
  },
  trackedWith: {
    fontFamily: F.medium,
    fontSize: 12,
    color: "rgba(255, 248, 245, 0.92)",
    letterSpacing: 0.4,
    textAlign: "center",
    ...stickerTextShadow,
  },
  statValue: {
    fontFamily: F.black,
    fontSize: 40,
    lineHeight: 44,
    color: "#FFF8F5",
    letterSpacing: -0.8,
    textAlign: "center",
    ...stickerTextShadow,
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.2,
    color: "#FF8238",
    textAlign: "center",
    textTransform: "uppercase",
    ...stickerTextShadow,
  },
  workoutName: {
    fontFamily: F.display,
    fontSize: 20,
    lineHeight: 24,
    color: "#FFF8F5",
    letterSpacing: -0.4,
    maxWidth: 320,
    textAlign: "center",
    ...stickerTextShadow,
  },
  storePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 130, 56, 0.7)",
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginTop: 4,
  },
  storePillText: {
    fontFamily: F.bold,
    fontSize: 11,
    color: "#FF8238",
    letterSpacing: 0.3,
    textAlign: "center",
    ...stickerTextShadow,
  },
});

export default WorkoutShareSticker;
