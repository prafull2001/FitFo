import { useMemo, useState } from "react";
import { LayoutChangeEvent, Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import type {
  BodyProgressGoalRecord,
  BodyProgressMetric,
  BodyWaistEntryRecord,
  BodyWeightEntryRecord,
  UserProfile,
} from "../../types";
import {
  augmentWeightEntriesWithProfile,
  resolveAthleteBodyMetrics,
  resolveAthleteHeightInches,
} from "../../lib/athleteBodyMetrics";
import {
  BODY_MEASUREMENT_CHECKIN_INTERVAL,
  buildBmiTrendSeries,
  buildChartTicks,
  buildGoalProgress,
  buildWaistTrendSeries,
  buildWeightTrendSeries,
  formatBmi,
  formatMetricValue,
  formatWaistIn,
  formatWeightLbs,
  getGoalByMetric,
  metricUnit,
  type MetricTrendSeries,
  workoutsUntilNextCheckin,
} from "../../lib/bodyProgress";
import { getTheme, type ThemeMode } from "../../theme";

interface BodyProgressSectionProps {
  weightEntries: BodyWeightEntryRecord[];
  waistEntries: BodyWaistEntryRecord[];
  goals: BodyProgressGoalRecord[];
  profile?: UserProfile | null;
  heightInches?: number | null;
  completedWorkoutCount: number;
  isSubmitting?: boolean;
  onLogPress: () => void;
  themeMode?: ThemeMode;
}

const METRIC_OPTIONS: Array<{
  key: BodyProgressMetric;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "weight", label: "Weight", icon: "scale-outline" },
  { key: "bmi", label: "BMI", icon: "analytics-outline" },
  { key: "waist", label: "Waist", icon: "resize-outline" },
];

function formatDelta(metric: BodyProgressMetric, delta: number | null): string {
  if (delta == null) {
    return "No 30-day change yet";
  }
  const sign = delta <= 0 ? "▼" : "▲";
  const abs = Math.abs(delta);
  if (metric === "weight") {
    return `${sign} ${formatWeightLbs(abs)} lbs (30d)`;
  }
  if (metric === "waist") {
    return `${sign} ${formatWaistIn(abs)} in (30d)`;
  }
  return `${sign} ${formatBmi(abs)} (30d)`;
}

function formatCurrent(metric: BodyProgressMetric, value: number | null): string {
  if (value == null) {
    return "—";
  }
  if (metric === "weight") {
    return formatWeightLbs(value);
  }
  if (metric === "waist") {
    return formatWaistIn(value);
  }
  return formatBmi(value);
}

function MiniTrendChart({
  series,
  lineColor,
  fillColor,
  themeMode = "light",
}: {
  series: MetricTrendSeries;
  lineColor: string;
  fillColor: string;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const [width, setWidth] = useState(0);
  const height = 140;

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  };

  const chart = useMemo(() => {
    if (!width || series.points.length === 0) {
      return null;
    }

    const values = series.points.map((point) => point.value);
    const ticks = buildChartTicks(values);
    const yMin = ticks[0] ?? Math.min(...values);
    const yMax = ticks[ticks.length - 1] ?? Math.max(...values);
    const yRange = yMax - yMin || 1;
    const padX = 8;
    const padY = 12;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    const coords = series.points.map((point, index) => {
      const x =
        series.points.length === 1
          ? padX + plotW / 2
          : padX + (index / (series.points.length - 1)) * plotW;
      const y = padY + plotH - ((point.value - yMin) / yRange) * plotH;
      return { x, y };
    });

    const linePath = coords
      .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
      .join(" ");
    const areaPath = `${linePath} L ${coords[coords.length - 1]?.x ?? padX} ${
      padY + plotH
    } L ${coords[0]?.x ?? padX} ${padY + plotH} Z`;

    return { coords, linePath, areaPath, yMin, yMax };
  }, [height, series.points, width]);

  if (!series.points.length) {
    return (
      <View style={[styles.emptyChart, { borderColor: theme.colors.borderSoft }]}>
        <Ionicons color={theme.colors.textMuted} name="pulse-outline" size={22} />
        <Text style={[styles.emptyChartText, { color: theme.colors.textSecondary }]}>
          Log your first measurement to start the trend.
        </Text>
      </View>
    );
  }

  return (
    <View onLayout={onLayout} style={styles.chartWrap}>
      {chart && width > 0 ? (
        <Svg height={height} width={width}>
          <Defs>
            <LinearGradient id="bodyProgressFill" x1="0" x2="0" y1="0" y2="1">
              <Stop offset="0%" stopColor={fillColor} stopOpacity="0.35" />
              <Stop offset="100%" stopColor={fillColor} stopOpacity="0.02" />
            </LinearGradient>
          </Defs>
          <Path d={chart.areaPath} fill="url(#bodyProgressFill)" />
          <Path
            d={chart.linePath}
            fill="none"
            stroke={lineColor}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.5}
          />
          {chart.coords.map((point, index) => (
            <Circle
              key={`${point.x}-${index}`}
              cx={point.x}
              cy={point.y}
              fill={theme.colors.surface}
              r={4}
              stroke={lineColor}
              strokeWidth={2}
            />
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

export function BodyProgressSection({
  weightEntries,
  waistEntries,
  goals,
  profile = null,
  heightInches = null,
  completedWorkoutCount,
  isSubmitting = false,
  onLogPress,
  themeMode = "light",
}: BodyProgressSectionProps) {
  const theme = getTheme(themeMode);
  const [selectedMetric, setSelectedMetric] = useState<BodyProgressMetric>("weight");

  const resolvedHeightInches = resolveAthleteHeightInches(profile) ?? heightInches;
  const effectiveWeightEntries = useMemo(
    () => augmentWeightEntriesWithProfile(weightEntries, profile),
    [profile, weightEntries],
  );
  const profileMetrics = useMemo(
    () => resolveAthleteBodyMetrics(profile, weightEntries),
    [profile, weightEntries],
  );

  const weightSeries = useMemo(
    () => buildWeightTrendSeries(effectiveWeightEntries),
    [effectiveWeightEntries],
  );
  const waistSeries = useMemo(
    () => buildWaistTrendSeries(waistEntries),
    [waistEntries],
  );
  const bmiSeries = useMemo(
    () => buildBmiTrendSeries(effectiveWeightEntries, resolvedHeightInches),
    [effectiveWeightEntries, resolvedHeightInches],
  );

  const activeSeries =
    selectedMetric === "weight"
      ? weightSeries
      : selectedMetric === "waist"
        ? waistSeries
        : bmiSeries;

  const activeCurrent =
    selectedMetric === "bmi" && activeSeries.current == null
      ? profileMetrics.bmi
      : activeSeries.current;

  const goalProgress = buildGoalProgress(
    selectedMetric,
    activeCurrent,
    getGoalByMetric(goals, selectedMetric),
  );

  const workoutsToCheckin = workoutsUntilNextCheckin(completedWorkoutCount);
  const cardStyles = createStyles(theme);

  return (
    <View style={cardStyles.section}>
      <View style={cardStyles.headerRow}>
        <View style={cardStyles.headerCopy}>
          <Text style={cardStyles.eyebrow}>BODY GOALS</Text>
          <Text style={cardStyles.title}>Measurements over time</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onLogPress}
          style={({ pressed }) => [
            cardStyles.logButton,
            pressed ? cardStyles.logButtonPressed : null,
          ]}
        >
          <Ionicons color="#FFFFFF" name="add" size={16} />
          <Text style={cardStyles.logButtonText}>
            {isSubmitting ? "Saving..." : "Log"}
          </Text>
        </Pressable>
      </View>

      <Text style={cardStyles.subtitle}>
        Next check-in in {workoutsToCheckin} workout
        {workoutsToCheckin === 1 ? "" : "s"} (every {BODY_MEASUREMENT_CHECKIN_INTERVAL}).
        {profileMetrics.weightSource === "profile" && weightEntries.length === 0
          ? " Using your fitness profile weight until you log a measurement."
          : null}
      </Text>

      <View style={cardStyles.metricTabs}>
        {METRIC_OPTIONS.map((option) => {
          const isActive = selectedMetric === option.key;
          const disabled = option.key === "bmi" && !resolvedHeightInches;
          return (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive, disabled }}
              disabled={disabled}
              onPress={() => setSelectedMetric(option.key)}
              style={[
                cardStyles.metricTab,
                isActive ? cardStyles.metricTabActive : null,
                disabled ? cardStyles.metricTabDisabled : null,
              ]}
            >
              <Ionicons
                color={isActive ? theme.colors.primary : theme.colors.textMuted}
                name={option.icon}
                size={14}
              />
              <Text
                style={[
                  cardStyles.metricTabText,
                  isActive ? cardStyles.metricTabTextActive : null,
                  disabled ? cardStyles.metricTabTextDisabled : null,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={cardStyles.heroCard}>
        <View style={cardStyles.heroTop}>
          <View>
            <Text style={cardStyles.heroLabel}>CURRENT</Text>
            <View style={cardStyles.heroValueRow}>
              <Text style={cardStyles.heroValue}>
                {formatCurrent(selectedMetric, activeCurrent)}
              </Text>
              {selectedMetric !== "bmi" ? (
                <Text style={cardStyles.heroUnit}>{metricUnit(selectedMetric)}</Text>
              ) : null}
            </View>
          </View>
          <View style={cardStyles.deltaPill}>
            <Text style={cardStyles.deltaPillText}>
              {formatDelta(selectedMetric, activeSeries.delta30d)}
            </Text>
          </View>
        </View>

        <MiniTrendChart
          fillColor={theme.colors.primary}
          lineColor={theme.colors.primary}
          series={activeSeries}
          themeMode={themeMode}
        />
      </View>

      {goalProgress ? (
        <View style={cardStyles.goalCard}>
          <View style={cardStyles.goalHeader}>
            <Text style={cardStyles.goalTitle}>{goalProgress.label} goal</Text>
            <Text style={cardStyles.goalTarget}>
              Target {formatMetricValue(selectedMetric, goalProgress.target)}
            </Text>
          </View>
          <View style={cardStyles.goalTrack}>
            <View
              style={[
                cardStyles.goalFill,
                { width: `${Math.round(goalProgress.ratio * 100)}%` },
              ]}
            />
          </View>
          <Text style={cardStyles.goalHint}>{goalProgress.remainingLabel}</Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onLogPress}
          style={({ pressed }) => [
            cardStyles.goalCard,
            cardStyles.goalCardEmpty,
            pressed ? cardStyles.logButtonPressed : null,
          ]}
        >
          <Text style={cardStyles.goalEmptyTitle}>Set a goal</Text>
          <Text style={cardStyles.goalEmptyBody}>
            Pick a target weight, waist, or BMI when you log measurements.
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  emptyChart: {
    minHeight: 140,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  emptyChartText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18,
  },
  chartWrap: {
    width: "100%",
    minHeight: 140,
  },
});

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    section: {
      gap: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    headerCopy: {
      flex: 1,
      gap: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontWeight: "700",
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
    logButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
    },
    logButtonPressed: {
      opacity: 0.85,
    },
    logButtonText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "700",
    },
    metricTabs: {
      flexDirection: "row",
      gap: 8,
    },
    metricTab: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    metricTabActive: {
      borderColor: theme.colors.primary,
      backgroundColor: `${theme.colors.primary}14`,
    },
    metricTabDisabled: {
      opacity: 0.45,
    },
    metricTabText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
    },
    metricTabTextActive: {
      color: theme.colors.primary,
    },
    metricTabTextDisabled: {
      color: theme.colors.textMuted,
    },
    heroCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 8,
    },
    heroTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 12,
    },
    heroLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.8,
    },
    heroValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 4,
    },
    heroValue: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      fontWeight: "800",
    },
    heroUnit: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontWeight: "600",
      paddingBottom: 4,
    },
    deltaPill: {
      maxWidth: "46%",
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.background,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    deltaPillText: {
      color: theme.colors.textSecondary,
      fontSize: 11,
      fontWeight: "600",
      textAlign: "right",
    },
    goalCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 8,
    },
    goalCardEmpty: {
      borderStyle: "dashed",
    },
    goalHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    goalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    goalTarget: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontWeight: "600",
    },
    goalTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.background,
      overflow: "hidden",
    },
    goalFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    goalHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
    goalEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    goalEmptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
    },
  });
