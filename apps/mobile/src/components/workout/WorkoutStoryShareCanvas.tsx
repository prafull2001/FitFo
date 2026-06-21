import { forwardRef, useMemo } from "react";
import {
  Image,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../../lib/storyShareLayout";
import {
  getWorkoutShareMetricDisplay,
  type ShareMetricKey,
  type UnlockedShareMetricKey,
  type WorkoutShareStats,
} from "../../lib/workoutShareStats";

/** Logical layout size - captured at 1080x1920 for Instagram Stories. */
export { STORY_LAYOUT_HEIGHT, STORY_LAYOUT_WIDTH } from "../../lib/storyShareLayout";

const BLUE_TOP = "#2E4D7B";
const BLUE_BOT = "#0E1B30";
const ORANGE = "#FF6B2C";

const METRIC_ICONS: Record<ShareMetricKey, keyof typeof Ionicons.glyphMap> = {
  volume: "barbell-outline",
  duration: "time-outline",
  calories: "flame-outline",
  prs: "trophy-outline",
  sets: "checkbox-outline",
  bpm: "heart-outline",
};

interface WorkoutStoryShareCanvasProps {
  stats: WorkoutShareStats;
  selectedMetricKeys: readonly UnlockedShareMetricKey[];
  heroMetricKey: UnlockedShareMetricKey | null;
  highlightedSetId?: string | null;
}

const WorkoutStoryShareCanvas = forwardRef<View, WorkoutStoryShareCanvasProps>(
  function WorkoutStoryShareCanvas(
    { stats, selectedMetricKeys, heroMetricKey, highlightedSetId = null },
    ref,
  ) {
    const selectedMetrics = useMemo(
      () =>
        selectedMetricKeys
          .map((key) => getWorkoutShareMetricDisplay(stats, key))
          .filter((metric) => metric.available && !metric.locked),
      [selectedMetricKeys, stats],
    );
    const heroMetric =
      selectedMetrics.find((metric) => metric.key === heroMetricKey) ??
      selectedMetrics[0] ??
      null;
    const chipMetrics = selectedMetrics.filter((metric) => metric.key !== heroMetric?.key);
    const highlightedSet =
      highlightedSetId
        ? stats.highlightSets.find((set) => set.id === highlightedSetId) ?? null
        : null;
    const hasMetrics = selectedMetrics.length > 0;

    return (
      <View ref={ref} collapsable={false} style={styles.canvas}>
        <LinearGradient
          colors={[BLUE_TOP, BLUE_BOT]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.background}
        />

        <View style={styles.content}>
          <View style={styles.brandBlock}>
            <Image
              resizeMode="contain"
              source={require("../../../assets/vector-no-bg.png")}
              style={styles.logo}
            />
            <Text style={styles.trackedWith}>tracked with fitfo</Text>
          </View>

          {hasMetrics && heroMetric ? (
            <View style={styles.metricBlock}>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.66}
                numberOfLines={1}
                style={styles.heroValue}
              >
                {heroMetric.value}
              </Text>
              <Text numberOfLines={1} style={styles.heroLabel}>
                {heroMetric.label}
              </Text>

              {chipMetrics.length > 0 ? (
                <View style={styles.chipWrap}>
                  {chipMetrics.map((metric) => (
                    <View key={metric.key} style={styles.metricChip}>
                      <Ionicons
                        color="rgba(255, 248, 245, 0.9)"
                        name={METRIC_ICONS[metric.key]}
                        size={14}
                      />
                      <Text numberOfLines={1} style={styles.metricChipText}>
                        {metric.value}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {highlightedSet ? (
                <View style={styles.setCard}>
                  <Text style={styles.setEyebrow}>★ SET OF THE DAY</Text>
                  <Text numberOfLines={1} style={styles.setName}>
                    {highlightedSet.exerciseName}
                  </Text>
                  <Text numberOfLines={1} style={styles.setDetail}>
                    {highlightedSet.valueLabel}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.emptyBlock}>
              <Ionicons color={ORANGE} name="sparkles-outline" size={26} />
              <Text style={styles.emptyText}>Pick at least one metric below</Text>
            </View>
          )}

          <View style={styles.storePill}>
            <Text style={styles.storePillText}>get fitfo</Text>
          </View>
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  canvas: {
    width: STORY_LAYOUT_WIDTH,
    height: STORY_LAYOUT_HEIGHT,
    overflow: "hidden",
    backgroundColor: BLUE_BOT,
  },
  background: {
    ...StyleSheet.absoluteFillObject,
  },
  content: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    paddingHorizontal: 28,
    paddingTop: 82,
    paddingBottom: 96,
  },
  brandBlock: {
    alignItems: "center",
    gap: 12,
  },
  logo: {
    width: 32,
    height: 32,
  },
  trackedWith: {
    fontFamily: F.medium,
    fontSize: 18,
    lineHeight: 22,
    color: "rgba(255, 248, 245, 0.88)",
    textAlign: "center",
  },
  metricBlock: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingBottom: 8,
  },
  heroValue: {
    width: "100%",
    fontFamily: F.condensedBlack,
    fontSize: 78,
    lineHeight: 86,
    color: "#FFF8F5",
    textAlign: "center",
  },
  heroLabel: {
    marginTop: -18,
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 3,
    color: ORANGE,
    textAlign: "center",
    textTransform: "uppercase",
  },
  chipWrap: {
    width: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 2,
  },
  metricChip: {
    minHeight: 34,
    maxWidth: 132,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 248, 245, 0.24)",
    backgroundColor: "rgba(255, 255, 255, 0.12)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
  },
  metricChipText: {
    fontFamily: F.bold,
    fontSize: 13,
    color: "#FFF8F5",
    maxWidth: 96,
  },
  setCard: {
    width: "78%",
    minHeight: 110,
    borderRadius: 18,
    borderWidth: 1.4,
    borderColor: ORANGE,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 6,
  },
  setEyebrow: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 2.4,
    color: ORANGE,
    textTransform: "uppercase",
  },
  setName: {
    width: "100%",
    fontFamily: F.bold,
    fontSize: 20,
    color: "#FFF8F5",
    textAlign: "center",
  },
  setDetail: {
    width: "100%",
    fontFamily: F.medium,
    fontSize: 17,
    color: "rgba(255, 248, 245, 0.78)",
    textAlign: "center",
  },
  emptyBlock: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  emptyText: {
    maxWidth: 230,
    fontFamily: F.bold,
    fontSize: 20,
    lineHeight: 26,
    color: "#FFF8F5",
    textAlign: "center",
  },
  storePill: {
    minWidth: 158,
    minHeight: 56,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: ORANGE,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  storePillText: {
    fontFamily: F.bold,
    fontSize: 20,
    color: ORANGE,
    letterSpacing: 0.2,
    textAlign: "center",
  },
});

export default WorkoutStoryShareCanvas;
