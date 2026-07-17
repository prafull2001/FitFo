import { useMemo, useState } from "react";
import { LayoutChangeEvent, Pressable, StyleSheet, View, ActivityIndicator } from "react-native";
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
  buildWeightTrendSeries,
  formatBmi,
  formatWeightLbs,
  getGoalByMetric,
  type MetricTrendSeries,
  workoutsUntilNextCheckin,
} from "../../lib/bodyProgress";
import {
  lbsToKg,
  weightUnitForSystem,
  type MeasurementUnitSystem,
  type WeightUnit,
} from "../../lib/measurementUnits";
import { getTheme, type ThemeMode } from "../../theme";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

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
  unitSystem?: MeasurementUnitSystem;
}

function displayWeightFromLbs(lbs: number, unit: WeightUnit): number {
  if (unit === "kg") {
    return Number(lbsToKg(lbs).toFixed(1));
  }
  return Math.round(lbs * 10) / 10;
}

function weightUnitLabel(unit: WeightUnit, plural = false): string {
  if (unit === "kg") {
    return "kg";
  }
  return plural ? "lbs" : "lb";
}

const METRIC_OPTIONS: Array<{
  key: BodyProgressMetric;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "weight", label: "Weight", icon: "scale-outline" },
  { key: "bmi", label: "BMI", icon: "analytics-outline" },
];

function formatDelta(
  metric: BodyProgressMetric,
  delta: number | null,
  unitSystem: MeasurementUnitSystem,
): string {
  if (delta == null) {
    return "No 30-day change yet";
  }
  const sign = delta <= 0 ? "▼" : "▲";
  const abs = Math.abs(delta);
  if (metric === "weight") {
    const unit = weightUnitForSystem(unitSystem);
    const display = displayWeightFromLbs(abs, unit);
    return `${sign} ${formatWeightLbs(display)} ${weightUnitLabel(unit, true)} (30d)`;
  }
  return `${sign} ${formatBmi(abs)} (30d)`;
}

function formatCurrent(
  metric: BodyProgressMetric,
  value: number | null,
  unitSystem: MeasurementUnitSystem,
): string {
  if (value == null) {
    return "—";
  }
  if (metric === "weight") {
    const unit = weightUnitForSystem(unitSystem);
    return formatWeightLbs(displayWeightFromLbs(value, unit));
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
  const height = 168;

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  };

  const chart = useMemo(() => {
    const seriesPoints = series?.points ?? [];
    if (!width || seriesPoints.length === 0) {
      return null;
    }

    const values = seriesPoints.map((point) => point.value);
    const ticks = buildChartTicks(values);
    const yMin = ticks[0] ?? Math.min(...values);
    const yMax = ticks[ticks.length - 1] ?? Math.max(...values);
    const yRange = yMax - yMin || 1;
    const padX = 8;
    const padY = 12;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    const coords = seriesPoints.map((point, index) => {
      const x =
        seriesPoints.length === 1
          ? padX + plotW / 2
          : padX + (index / (seriesPoints.length - 1)) * plotW;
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
  }, [height, series?.points, width]);

  if (!(series?.points?.length)) {
    return (
      <View style={[styles.emptyChart, { borderColor: theme.colors.borderSoft }]}>
        <View
          style={[
            styles.emptyChartIcon,
            {
              borderColor:
                theme.mode === "dark"
                  ? "rgba(255, 111, 34, 0.28)"
                  : "rgba(255, 111, 34, 0.22)",
            },
          ]}
        >
          <Ionicons color={theme.colors.primary} name="pulse-outline" size={22} />
        </View>
        <Text style={[styles.emptyChartText, { color: theme.colors.textSecondary }]}>
          Log your first measurement to start the trend.
        </Text>
      </View>
    );
  }

  return (
    <View onLayout={onLayout} style={styles.chartWrap}>
      {!chart || width <= 0 ? (
        <View style={styles.chartLoading}>
          <ActivityIndicator color={theme.colors.primary} size="small" />
        </View>
      ) : (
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
      )}
    </View>
  );
}

export function BodyProgressSection({
  weightEntries,
  waistEntries: _waistEntries,
  goals,
  profile = null,
  heightInches = null,
  completedWorkoutCount,
  isSubmitting = false,
  onLogPress,
  themeMode = "light",
  unitSystem = "imperial",
}: BodyProgressSectionProps) {
  const theme = getTheme(themeMode);
  const [selectedMetric, setSelectedMetric] = useState<BodyProgressMetric>("weight");
  const weightUnit = weightUnitForSystem(unitSystem);
  const weightUnitText = weightUnitLabel(weightUnit, true);

  const resolvedHeightInches = resolveAthleteHeightInches(profile) ?? heightInches;
  const safeWeightEntries = weightEntries ?? [];
  const safeGoals = goals ?? [];

  const effectiveWeightEntries = useMemo(
    () => augmentWeightEntriesWithProfile(safeWeightEntries, profile),
    [profile, safeWeightEntries],
  );
  const profileMetrics = useMemo(
    () => resolveAthleteBodyMetrics(profile, safeWeightEntries),
    [profile, safeWeightEntries],
  );

  const weightSeries = useMemo(
    () => buildWeightTrendSeries(effectiveWeightEntries),
    [effectiveWeightEntries],
  );
  const bmiSeries = useMemo(
    () => buildBmiTrendSeries(effectiveWeightEntries, resolvedHeightInches),
    [effectiveWeightEntries, resolvedHeightInches],
  );

  const activeSeriesLbs = selectedMetric === "weight" ? weightSeries : bmiSeries;

  const activeCurrent =
    selectedMetric === "bmi" && activeSeriesLbs.current == null
      ? profileMetrics.bmi
      : activeSeriesLbs.current;

  // MetricTrendSeries only has `points` (not `values`). Convert lbs → display unit
  // for the chart when the athlete uses kg.
  const chartSeries = useMemo((): MetricTrendSeries => {
    const points = activeSeriesLbs.points ?? [];
    if (selectedMetric !== "weight" || weightUnit === "lb") {
      return {
        points,
        current: activeSeriesLbs.current ?? null,
        delta30d: activeSeriesLbs.delta30d ?? null,
      };
    }
    return {
      points: points.map((point) => ({
        ...point,
        value: displayWeightFromLbs(point.value, weightUnit),
      })),
      current:
        activeSeriesLbs.current == null
          ? null
          : displayWeightFromLbs(activeSeriesLbs.current, weightUnit),
      delta30d:
        activeSeriesLbs.delta30d == null
          ? null
          : displayWeightFromLbs(activeSeriesLbs.delta30d, weightUnit),
    };
  }, [activeSeriesLbs, selectedMetric, weightUnit]);

  const goalProgress = buildGoalProgress(
    selectedMetric,
    activeCurrent,
    getGoalByMetric(safeGoals, selectedMetric),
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
        {profileMetrics.weightSource === "profile" && safeWeightEntries.length === 0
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
                {formatCurrent(selectedMetric, activeCurrent, unitSystem)}
              </Text>
              {selectedMetric !== "bmi" ? (
                <Text style={cardStyles.heroUnit}>{weightUnitText}</Text>
              ) : null}
            </View>
          </View>
          <View style={cardStyles.deltaPill}>
            <Text style={cardStyles.deltaPillText}>
              {formatDelta(selectedMetric, activeSeriesLbs.delta30d, unitSystem)}
            </Text>
          </View>
        </View>

        <MiniTrendChart
          fillColor={theme.colors.primary}
          lineColor={theme.colors.primary}
          series={chartSeries}
          themeMode={themeMode}
        />
      </View>

      {goalProgress ? (
        <View style={cardStyles.goalCard}>
          <View style={cardStyles.goalHeader}>
            <Text style={cardStyles.goalTitle}>{goalProgress.label} goal</Text>
            <Text style={cardStyles.goalTarget}>
              Target {formatCurrent(selectedMetric, goalProgress.target, unitSystem)}
              {selectedMetric === "weight" ? ` ${weightUnitText}` : ""}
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
          <Text style={cardStyles.goalHint}>
            {selectedMetric === "weight" &&
            goalProgress.current != null &&
            Math.abs(goalProgress.current - goalProgress.target) >= 0.1
              ? `${formatCurrent(
                  "weight",
                  Math.abs(goalProgress.current - goalProgress.target),
                  unitSystem,
                )} ${weightUnitText} to go`
              : goalProgress.remainingLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  emptyChart: {
    minHeight: 168,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  emptyChartIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
  },
  emptyChartText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
    maxWidth: 240,
  },
  chartWrap: {
    width: "100%",
    minHeight: 168,
  },
  chartLoading: {
    minHeight: 168,
    alignItems: "center",
    justifyContent: "center",
  },
});

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    section: {
      gap: 18,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 14,
    },
    headerCopy: {
      flex: 1,
      gap: 6,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      lineHeight: 28,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: -4,
    },
    logButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: COACHING_PAGE.btnRadius,
    },
    logButtonPressed: {
      opacity: 0.85,
    },
    logButtonText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    metricTabs: {
      flexDirection: "row",
      gap: 8,
      marginTop: 2,
    },
    metricTab: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: COACHING_PAGE.btnRadius,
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
      padding: 18,
      gap: 16,
    },
    heroTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 14,
    },
    heroLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    heroValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 4,
    },
    heroValue: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
      lineHeight: 36,
    },
    heroUnit: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      paddingBottom: 5,
    },
    deltaPill: {
      maxWidth: "46%",
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: COACHING_PAGE.btnRadius,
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
      padding: 16,
      gap: 10,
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
  });
