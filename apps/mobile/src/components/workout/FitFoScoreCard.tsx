import { Pressable, StyleSheet, View } from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { FitFoWorkoutScore } from "../../lib/fitfoWorkoutScore";
import {
  normalizeWorkoutSelfGrade,
  WORKOUT_SELF_GRADE_META,
  type WorkoutSelfGrade,
} from "../../lib/workoutGrades";
import { getTheme, type ThemeMode } from "../../theme";

interface FitFoScoreCardProps {
  selfGrade?: string | null;
  fitfoScore: FitFoWorkoutScore;
  isPro: boolean;
  onPromptUpgrade: () => void;
  onOpenBreakdown?: () => void;
  themeMode?: ThemeMode;
}

export function FitFoScoreCard({
  selfGrade,
  fitfoScore,
  isPro,
  onPromptUpgrade,
  onOpenBreakdown,
  themeMode = "dark",
}: FitFoScoreCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const normalizedGrade = normalizeWorkoutSelfGrade(selfGrade);

  return (
    <View style={styles.card}>
      {normalizedGrade ? (
        <View style={styles.selfGradeBlock}>
          <Text style={styles.blockEyebrow}>YOUR GRADE</Text>
          <View style={styles.selfGradeRow}>
            <SelfGradeBadge grade={normalizedGrade} />
            <Text style={styles.selfGradeHint}>
              {WORKOUT_SELF_GRADE_META[normalizedGrade].hint}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={[styles.fitfoScoreBlock, normalizedGrade ? styles.fitfoScoreBlockBorder : null]}>
        <View style={styles.fitfoHeader}>
          <Text style={styles.blockEyebrow}>FITFO SCORE</Text>
          {isPro && onOpenBreakdown ? (
            <Pressable
              accessibilityLabel="View FitFo Score breakdown"
              hitSlop={8}
              onPress={onOpenBreakdown}
              style={styles.infoButton}
            >
              <Ionicons color={theme.colors.textMuted} name="information-circle-outline" size={18} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.scoreShell}>
          <View style={styles.scoreValueWrap}>
            <Text style={styles.scoreValue}>{fitfoScore.score}</Text>
            <Text style={styles.scoreSuffix}>/100</Text>
          </View>
          <Text style={styles.scoreLetter}>Algorithmic grade · {fitfoScore.letterGrade}</Text>
        </View>

        {!isPro ? (
          <Pressable accessibilityRole="button" onPress={onPromptUpgrade} style={styles.lockOverlay}>
            <BlurView
              intensity={22}
              tint={theme.mode === "dark" ? "dark" : "light"}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.lockBadge}>
              <Ionicons color={theme.colors.primary} name="lock-closed" size={24} />
            </View>
            <Text style={styles.lockText}>Unlock FitFo Score with Pro</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={styles.disclaimer}>{fitfoScore.disclaimer}</Text>
    </View>
  );
}

function SelfGradeBadge({ grade }: { grade: WorkoutSelfGrade }) {
  const meta = WORKOUT_SELF_GRADE_META[grade];
  return (
    <View style={[badgeStyles.badge, { borderColor: meta.color }]}>
      <Text style={[badgeStyles.badgeText, { color: meta.color }]}>{grade}</Text>
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  badge: {
    width: 54,
    height: 54,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  badgeText: {
    fontFamily: F.black,
    fontSize: 28,
    lineHeight: 30,
    letterSpacing: -0.5,
  },
});

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 16,
      gap: 14,
    },
    selfGradeBlock: {
      gap: 8,
    },
    selfGradeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    selfGradeHint: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 19,
      color: theme.colors.textSecondary,
    },
    fitfoScoreBlock: {
      position: "relative",
      gap: 8,
      overflow: "hidden",
      borderRadius: 14,
    },
    fitfoScoreBlockBorder: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
      paddingTop: 14,
    },
    fitfoHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    blockEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.5,
      color: theme.colors.textMuted,
    },
    infoButton: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    scoreShell: {
      alignItems: "center",
      gap: 4,
      paddingVertical: 6,
    },
    scoreValueWrap: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 4,
    },
    scoreValue: {
      fontFamily: F.black,
      fontSize: 52,
      lineHeight: 54,
      letterSpacing: -1.5,
      color: theme.colors.textPrimary,
    },
    scoreSuffix: {
      fontFamily: F.medium,
      fontSize: 16,
      color: theme.colors.textMuted,
      paddingBottom: 8,
    },
    scoreLetter: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
    },
    lockOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    lockBadge: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 107, 44, 0.16)",
      borderWidth: 1.5,
      borderColor: "rgba(255, 107, 44, 0.45)",
    },
    lockText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    disclaimer: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
  });
