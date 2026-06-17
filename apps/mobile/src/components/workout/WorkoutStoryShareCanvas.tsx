import {
  forwardRef } from "react";
import { Image,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { LinearGradient } from "expo-linear-gradient";

import { F } from "../../lib/fonts";
import {
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../../lib/storyShareLayout";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";

/** Logical layout size — captured at 1080×1920 for Instagram Stories. */
export { STORY_LAYOUT_HEIGHT, STORY_LAYOUT_WIDTH } from "../../lib/storyShareLayout";

interface WorkoutStoryShareCanvasProps {
  backgroundUri: string;
  stats: WorkoutShareStats;
}

const WorkoutStoryShareCanvas = forwardRef<View, WorkoutStoryShareCanvasProps>(
  function WorkoutStoryShareCanvas({ backgroundUri, stats }, ref) {
    const volumeValue = stats.volumeLabel ?? stats.setsLabel;

    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <Image
          resizeMode="cover"
          source={{ uri: backgroundUri }}
          style={styles.backgroundImage}
        />
        <LinearGradient
          colors={["rgba(0, 0, 0, 0.08)", "rgba(0, 0, 0, 0.55)"]}
          style={styles.scrim}
        />
        <View style={styles.content}>
          <Image
            resizeMode="contain"
            source={require("../../../assets/vector-no-bg.png")}
            style={styles.logo}
          />

          <Text style={styles.trackedWith}>tracked with fitfo</Text>

          <Text style={styles.statValue}>{volumeValue}</Text>
          {stats.volumeLabel ? (
            <Text style={styles.statLabel}>volume lifted</Text>
          ) : null}

          <Text numberOfLines={2} style={styles.workoutName}>
            {stats.title}
          </Text>

          <View style={styles.storePill}>
            <Text style={styles.storePillText}>get fitfo</Text>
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
    width: STORY_LAYOUT_WIDTH,
    height: STORY_LAYOUT_HEIGHT,
    overflow: "hidden",
    backgroundColor: "#0E0E0E",
  },
  backgroundImage: {
    ...StyleSheet.absoluteFillObject,
    width: STORY_LAYOUT_WIDTH,
    height: STORY_LAYOUT_HEIGHT,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
  },
  content: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 8,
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
    fontSize: 44,
    lineHeight: 48,
    color: "#FFF8F5",
    letterSpacing: -0.8,
    textAlign: "center",
    ...stickerTextShadow,
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#FF8238",
    textAlign: "center",
    textTransform: "uppercase",
    ...stickerTextShadow,
  },
  workoutName: {
    fontFamily: F.display,
    fontSize: 22,
    lineHeight: 26,
    color: "#FFF8F5",
    letterSpacing: -0.4,
    maxWidth: 300,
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

export default WorkoutStoryShareCanvas;
