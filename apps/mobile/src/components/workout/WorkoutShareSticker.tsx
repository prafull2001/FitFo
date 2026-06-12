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
    const volumeValue = stats.volumeLabel ?? stats.setsLabel;

    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <View style={styles.overlay}>
          <View style={styles.overlayScrim} />

          <View style={styles.overlayContent}>
            <Image
              resizeMode="contain"
              source={require("../../../assets/vector-no-bg.png")}
              style={styles.logo}
            />

            <Text numberOfLines={2} style={styles.liftName}>
              {stats.title}
            </Text>

            <View style={styles.volumeBlock}>
              <Text style={styles.volumeEyebrow}>TOTAL VOLUME LIFTED</Text>
              <Text style={styles.volumeValue}>{volumeValue}</Text>
            </View>

            <Text style={styles.trackedWith}>tracked with fitfo</Text>
          </View>
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  canvas: {
    width: STICKER_WIDTH,
    backgroundColor: "transparent",
    padding: 8,
  },
  overlay: {
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.4)",
  },
  overlayScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(8, 8, 8, 0.82)",
  },
  overlayContent: {
    paddingHorizontal: 20,
    paddingVertical: 18,
    gap: 10,
    alignItems: "flex-start",
  },
  logo: {
    width: 88,
    height: 28,
  },
  liftName: {
    fontFamily: F.display,
    fontSize: 22,
    lineHeight: 26,
    color: "#FFF8F5",
    letterSpacing: -0.4,
    maxWidth: 340,
  },
  volumeBlock: {
    gap: 2,
    marginTop: 2,
  },
  volumeEyebrow: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.3,
    color: "#FF8238",
  },
  volumeValue: {
    fontFamily: F.black,
    fontSize: 36,
    lineHeight: 40,
    color: "#FFF8F5",
    letterSpacing: -0.8,
  },
  trackedWith: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(196, 184, 178, 0.9)",
    letterSpacing: 0.3,
    marginTop: 2,
  },
});

export default WorkoutShareSticker;
