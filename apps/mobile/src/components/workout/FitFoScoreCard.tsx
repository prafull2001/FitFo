import { Pressable, StyleSheet, View } from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { FitFoWorkoutScore } from "../../lib/fitfoWorkoutScore";
import {
  normalizeWorkoutSelfGrade,
  WORKOUT_SELF_GRADE_META,
  type WorkoutSelfGrade,
} from "../../lib/workoutGrades";
import { getTheme, type ThemeMode } from "../../theme";
import {
  WORKOUT_STAT_HERO_SIZE,
  WORKOUT_STAT_PILL_HEIGHT,
} from "./workoutStatCardLayout";

interface FitFoScoreCardProps {
  selfGrade?: string | null;
  fitfoScore: FitFoWorkoutScore;
  isPro: boolean;
  onPromptUpgrade: () => void;
  onOpenBreakdown?: () => void;
  themeMode?: ThemeMode;
  fullWidth?: boolean;
  inCarousel?: boolean;
}

function ScoreRing({
  progress,
  size,
  stroke,
  trackColor,
  fillColor,
}: {
  progress: number;
  size: number;
  stroke: number;
  trackColor: string;
  fillColor: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = circumference * (1 - clamped);

  return (
    <Svg height={size} width={size}>
      <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={trackColor} strokeWidth={stroke} />
      <Circle
        cx={size / 2}
        cy={size / 2}
        fill="none"
        r={radius}
        stroke={fillColor}
        strokeDasharray={`${circumference} ${circumference}`}
        strokeDashoffset={offset}
        strokeLinecap="round"
        strokeWidth={stroke}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  );
}

export function FitFoScoreCard({
  selfGrade,
  fitfoScore,
  isPro,
  onPromptUpgrade,
  onOpenBreakdown,
  themeMode = "dark",
  fullWidth = false,
  inCarousel = false,
}: FitFoScoreCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, fullWidth, inCarousel);
  const normalizedGrade = normalizeWorkoutSelfGrade(selfGrade);
  const gradeMeta = WORKOUT_SELF_GRADE_META[fitfoScore.letterGrade];
  const ringTrack = theme.mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  const ringSize = WORKOUT_STAT_HERO_SIZE;
  const ringStroke = 8;

  const scoreBody = (
    <View style={styles.scoreBody}>
      <View style={styles.ringWrap}>
        <ScoreRing
          fillColor={gradeMeta.color}
          progress={fitfoScore.score / 100}
          size={ringSize}
          stroke={ringStroke}
          trackColor={ringTrack}
        />
        <View style={styles.ringCenter}>
          <Text style={styles.ringScore}>{fitfoScore.score}</Text>
          <Text style={styles.ringScale}>/100</Text>
        </View>
      </View>
      <View style={[styles.gradePill, { borderColor: `${gradeMeta.color}66` }]}>
        <Text style={[styles.gradePillText, { color: gradeMeta.color }]}>{fitfoScore.letterGrade}</Text>
      </View>
    </View>
  );

  return (
    <View style={styles.card}>
      {!inCarousel && normalizedGrade ? (
        <View style={styles.selfGradeRow}>
          <View style={styles.selfGradeLeft}>
            <Text style={styles.blockEyebrow}>Your grade</Text>
            <SelfGradeBadge grade={normalizedGrade} />
          </View>
          <Text numberOfLines={2} style={styles.selfGradeHint}>
            {WORKOUT_SELF_GRADE_META[normalizedGrade].hint}
          </Text>
        </View>
      ) : null}

      <View style={[styles.fitfoScoreBlock, normalizedGrade ? styles.fitfoScoreBlockBorder : null]}>
        <View style={styles.fitfoHeader}>
          <Text style={styles.blockEyebrow}>FitFo Score</Text>
          {isPro && onOpenBreakdown ? (
            <Pressable
              accessibilityLabel="View FitFo Score breakdown"
              hitSlop={8}
              onPress={onOpenBreakdown}
              style={styles.infoButton}
            >
              <Ionicons color={theme.colors.textMuted} name="information-circle-outline" size={17} />
            </Pressable>
          ) : null}
        </View>

        <View style={inCarousel ? styles.carouselScoreSlot : null}>
          {isPro && onOpenBreakdown ? (
            <Pressable accessibilityRole="button" onPress={onOpenBreakdown} style={styles.scorePressable}>
              {scoreBody}
            </Pressable>
          ) : (
            scoreBody
          )}
        </View>

        {!isPro ? (
          <Pressable accessibilityRole="button" onPress={onPromptUpgrade} style={styles.lockOverlay}>
            <BlurView
              intensity={22}
              tint={theme.mode === "dark" ? "dark" : "light"}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.lockBadge}>
              <Ionicons color={theme.colors.primary} name="lock-closed" size={20} />
            </View>
            <Text style={styles.lockText}>Unlock with Pro</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SelfGradeBadge({ grade }: { grade: WorkoutSelfGrade }) {
  const meta = WORKOUT_SELF_GRADE_META[grade];
  return (
    <View style={[badgeStyles.badge, { borderColor: `${meta.color}88` }]}>
      <Text style={[badgeStyles.badgeText, { color: meta.color }]}>{grade}</Text>
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  badge: {
    width: 40,
    height: 40,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  badgeText: {
    fontFamily: F.black,
    fontSize: 22,
    lineHeight: 24,
    letterSpacing: -0.5,
  },
});

const createStyles = (theme: ReturnType<typeof getTheme>, fullWidth: boolean, inCarousel: boolean) =>
  StyleSheet.create({
    card: {
      width: "100%",
      ...(fullWidth ? null : { maxWidth: 360 }),
      ...(inCarousel ? { flex: 1 } : null),
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingTop: inCarousel ? 12 : 14,
      paddingBottom: inCarousel ? 12 : 14,
      gap: 12,
    },
    selfGradeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    selfGradeLeft: {
      alignItems: "center",
      gap: 6,
      minWidth: 72,
    },
    selfGradeHint: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    fitfoScoreBlock: {
      position: "relative",
      flex: inCarousel ? 1 : undefined,
      minHeight: inCarousel ? 0 : undefined,
      gap: inCarousel ? 0 : 10,
      overflow: inCarousel ? "visible" : "hidden",
      borderRadius: 8,
    },
    fitfoScoreBlockBorder: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
      paddingTop: 12,
    },
    fitfoHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      flexShrink: 0,
    },
    carouselScoreSlot: {
      flex: 1,
      minHeight: 0,
      justifyContent: "center",
      alignItems: "center",
    },
    blockEyebrow: {
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.4,
      color: theme.colors.textMuted,
    },
    infoButton: {
      width: 26,
      height: 26,
      alignItems: "center",
      justifyContent: "center",
    },
    scorePressable: {
      alignItems: "center",
    },
    scoreBody: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 2,
    },
    ringWrap: {
      width: WORKOUT_STAT_HERO_SIZE,
      height: WORKOUT_STAT_HERO_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    ringCenter: {
      position: "absolute",
      alignItems: "center",
    },
    ringScore: {
      fontFamily: F.black,
      fontSize: 36,
      lineHeight: 38,
      letterSpacing: -1,
      color: theme.colors.textPrimary,
    },
    ringScale: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textMuted,
      marginTop: -2,
    },
    gradePill: {
      minWidth: 36,
      height: WORKOUT_STAT_PILL_HEIGHT,
      paddingHorizontal: 10,
      borderRadius: 6,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.02)",
    },
    gradePillText: {
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: 0.2,
    },
    lockOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    lockBadge: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 107, 44, 0.14)",
      borderWidth: 1,
      borderColor: "rgba(255, 107, 44, 0.35)",
    },
    lockText: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: theme.colors.textPrimary,
    },
  });
