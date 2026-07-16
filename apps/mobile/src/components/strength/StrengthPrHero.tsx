import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { getTheme, type ThemeMode } from "../../theme";
import type { ExercisePrStats } from "../../lib/strengthPrStats";
import {
  lbsToKg,
  weightUnitForSystem,
  type MeasurementUnitSystem,
  type WeightUnit,
} from "../../lib/measurementUnits";

type StrengthPrHeroProps = {
  exerciseName: string;
  stats: ExercisePrStats;
  themeMode?: ThemeMode;
  unitSystem?: MeasurementUnitSystem;
};

function formatWeight(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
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

export function StrengthPrHero({
  exerciseName,
  stats,
  themeMode = "dark",
  unitSystem = "imperial",
}: StrengthPrHeroProps) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const accent = theme.colors.primary;
  const accentBright = theme.colors.primaryBright ?? accent;
  const weightUnit = weightUnitForSystem(unitSystem);
  const unitLabel = weightUnitLabel(weightUnit, true);
  const { latest, lifetimePoint, sessionCount, growthPct, isNewPr, isFirstLog, prDeltaLbs, lifetimeE1rm } =
    stats;
  const latestWeight = displayWeightFromLbs(latest.weight, weightUnit);
  const latestE1rm = displayWeightFromLbs(latest.e1rm, weightUnit);
  const lifetimeWeight = displayWeightFromLbs(lifetimePoint.weight, weightUnit);
  const lifetimeE1rmDisplay = displayWeightFromLbs(lifetimeE1rm, weightUnit);
  const prDelta = displayWeightFromLbs(prDeltaLbs, weightUnit);

  const badgeLabel = isNewPr
    ? isFirstLog
      ? "FIRST LOG"
      : "NEW PR"
    : "PERSONAL BEST";
  const badgeIcon = isNewPr ? "trophy" : "barbell-outline";
  const showCelebration = isNewPr;
  const showBoldCelebration = isNewPr && !isFirstLog;

  const heroColors = showBoldCelebration
    ? isDark
      ? (["rgba(255, 92, 40, 0.18)", "rgba(255, 92, 40, 0.05)", "#14110f"] as const)
      : (["rgba(255, 92, 40, 0.1)", "rgba(255, 92, 40, 0.03)", "#fff"] as const)
    : showCelebration
      ? isDark
        ? (["rgba(255, 92, 40, 0.12)", "rgba(255, 92, 40, 0.03)", "#14110f"] as const)
        : (["rgba(255, 92, 40, 0.07)", "rgba(255, 92, 40, 0.02)", "#fff"] as const)
      : isDark
        ? (["#1c1917", "#14110f", "#14110f"] as const)
        : (["#fff", "#fff", "#fff"] as const);

  const styles = createStyles(theme, isDark, showCelebration, showBoldCelebration, accent);

  return (
    <View style={styles.outer}>
      <LinearGradient
        colors={heroColors}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={styles.hero}
      >
        <View style={styles.topRow}>
          <View style={[styles.badge, showCelebration && styles.badgeCelebration]}>
            <Ionicons
              color={showCelebration ? accent : theme.colors.textSecondary}
              name={badgeIcon}
              size={12}
            />
            <Text style={[styles.badgeText, showCelebration && styles.badgeTextCelebration]}>
              {badgeLabel}
            </Text>
          </View>
          <Text style={styles.dateLabel}>{latest.label}</Text>
        </View>

        <View style={styles.liftBlock}>
          <View style={styles.weightRow}>
            <Text style={styles.weightValue}>{formatWeight(latestWeight)}</Text>
            <Text style={styles.weightUnit}>{unitLabel}</Text>
          </View>
          <Text style={styles.repLine}>
            {latest.reps} {latest.reps === 1 ? "rep" : "reps"}
            <Text style={styles.repDot}> · </Text>
            {exerciseName}
          </Text>
          {showCelebration && !isFirstLog && prDelta > 0 ? (
            <Text style={styles.deltaLine}>
              +{formatWeight(prDelta)} {unitLabel} above your previous best
            </Text>
          ) : null}
          {isFirstLog ? (
            <Text style={styles.deltaLine}>Baseline set. Keep logging to track growth.</Text>
          ) : null}
        </View>

        <View style={styles.metricsRow}>
          <MetricCell
            label="Est. 1RM"
            styles={styles}
            value={`${Math.round(latestE1rm)}`}
            valueSuffix={unitLabel}
          />
          <View style={styles.metricDivider} />
          <MetricCell
            label="All-time peak"
            styles={styles}
            value={`${formatWeight(lifetimeWeight)}`}
            valueSuffix={`× ${lifetimePoint.reps}`}
          />
          <View style={styles.metricDivider} />
          <MetricCell
            label="Growth"
            styles={styles}
            tone={growthPct >= 0 ? "positive" : "negative"}
            value={`${growthPct >= 0 ? "+" : ""}${Math.round(growthPct)}`}
            valueSuffix="%"
          />
          <View style={styles.metricDivider} />
          <MetricCell
            label="Sessions"
            styles={styles}
            value={`${sessionCount}`}
          />
        </View>

        {showCelebration ? (
          <View
            pointerEvents="none"
            style={[styles.glowOrb, showBoldCelebration && styles.glowOrbBold]}
          >
            <LinearGradient
              colors={
                showBoldCelebration
                  ? [`${accentBright}44`, `${accent}18`, "transparent"]
                  : [`${accentBright}30`, `${accent}10`, "transparent"]
              }
              end={{ x: 1, y: 1 }}
              start={{ x: 0, y: 0 }}
              style={styles.glowFill}
            />
          </View>
        ) : null}
      </LinearGradient>

      {!showCelebration && lifetimeE1rm > latest.e1rm + 0.5 ? (
        <Text style={styles.peakNote}>
          Peak est. 1RM is {Math.round(lifetimeE1rmDisplay)} {unitLabel} from{" "}
          {lifetimePoint.label}.
        </Text>
      ) : null}
    </View>
  );
}

function MetricCell({
  label,
  styles,
  tone = "default",
  value,
  valueSuffix,
}: {
  label: string;
  styles: ReturnType<typeof createStyles>;
  tone?: "default" | "positive" | "negative";
  value: string;
  valueSuffix?: string;
}) {
  return (
    <View style={styles.metricCell}>
      <View style={styles.metricValueRow}>
        <Text
          style={[
            styles.metricValue,
            tone === "positive" && styles.metricValuePositive,
            tone === "negative" && styles.metricValueNegative,
          ]}
        >
          {value}
        </Text>
        {valueSuffix ? <Text style={styles.metricSuffix}>{valueSuffix}</Text> : null}
      </View>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  isDark: boolean,
  celebrating: boolean,
  boldCelebration: boolean,
  accent: string,
) {
  return StyleSheet.create({
    outer: {
      gap: 8,
    },
    hero: {
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 14,
      borderWidth: 1,
      borderColor: boldCelebration
        ? isDark
          ? "rgba(255, 120, 60, 0.35)"
          : "rgba(255, 92, 40, 0.25)"
        : celebrating
          ? isDark
            ? "rgba(255, 111, 34, 0.22)"
            : "rgba(255, 111, 34, 0.18)"
          : theme.colors.borderSoft,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 14,
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    badgeCelebration: {
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.1)"
        : "rgba(255, 111, 34, 0.06)",
      borderColor: isDark
        ? "rgba(255, 111, 34, 0.28)"
        : "rgba(255, 111, 34, 0.2)",
    },
    badgeText: {
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      color: theme.colors.textSecondary,
    },
    badgeTextCelebration: {
      color: accent,
    },
    dateLabel: {
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      color: theme.colors.textMuted,
    },
    liftBlock: {
      marginBottom: 16,
      gap: 4,
    },
    weightRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 6,
    },
    weightValue: {
      fontSize: 52,
      lineHeight: 54,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      color: theme.colors.textPrimary,
      letterSpacing: -2,
    },
    weightUnit: {
      fontSize: 18,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textMuted,
      marginBottom: 4,
    },
    repLine: {
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      color: theme.colors.textSecondary,
    },
    repDot: {
      color: theme.colors.textMuted,
    },
    deltaLine: {
      marginTop: 2,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      color: celebrating ? accent : theme.colors.textMuted,
    },
    metricsRow: {
      flexDirection: "row",
      alignItems: "stretch",
      borderRadius: 16,
      paddingVertical: 12,
      paddingHorizontal: 8,
      backgroundColor: isDark ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.03)",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,255,255,0.06)" : theme.colors.borderSoft,
    },
    metricCell: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      minWidth: 0,
    },
    metricValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 2,
    },
    metricValue: {
      fontSize: 16,
      lineHeight: 18,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      color: theme.colors.textPrimary,
      textAlign: "center",
    },
    metricValuePositive: {
      color: theme.colors.success,
    },
    metricValueNegative: {
      color: theme.colors.error,
    },
    metricSuffix: {
      fontSize: 10,
      lineHeight: 14,
      fontFamily: "Satoshi-Bold",
      color: theme.colors.textMuted,
      marginBottom: 1,
    },
    metricLabel: {
      fontSize: 9,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.5,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    metricDivider: {
      width: 1,
      alignSelf: "stretch",
      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : theme.colors.borderSoft,
      marginVertical: 2,
    },
    glowOrb: {
      position: "absolute",
      top: -24,
      right: -16,
      width: 128,
      height: 128,
      borderRadius: 64,
      overflow: "hidden",
    },
    glowOrbBold: {
      top: -30,
      right: -20,
      width: 148,
      height: 148,
      borderRadius: 74,
    },
    glowFill: {
      flex: 1,
    },
    peakNote: {
      fontSize: 11,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      color: theme.colors.textMuted,
      paddingHorizontal: 4,
    },
  });
}
