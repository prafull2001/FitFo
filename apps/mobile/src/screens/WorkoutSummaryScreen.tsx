import { useMemo, useState } from "react";
import {
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { DeleteHistoryWorkoutConfirmModal } from "../components/DeleteHistoryWorkoutConfirmModal";
import { FitFoScoreBreakdownSheet } from "../components/workout/FitFoScoreBreakdownSheet";
import { WorkoutStatsCarousel } from "../components/workout/WorkoutStatsCarousel";
import { PersonalizedRecoveryTipsSheet } from "../components/workout/PersonalizedRecoveryTipsSheet";
import { InlineEditableText } from "../components/InlineEditableText";
import { LogDateEditModal } from "../components/LogDateEditModal";
import { WorkoutExercisesModal } from "../components/workout/WorkoutExercisesModal";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutDurationSeconds,
  getCompletedWorkoutMeta,
  getCreatorDisplayLabel,
  getRoutineDisplayTitle,
  canReplayCompletedSession,
} from "../lib/fitfo";
import { recomputeFitFoWorkoutScoreForRecord } from "../lib/fitfoWorkoutScore";
import { buildPostWorkoutRecoveryPlan, buildPersonalizedRecoveryPlan } from "../lib/workoutRecoveryTips";
import { energySummaryFromStoredCalories } from "../lib/workoutEnergyEstimate";
import { formatStoredWorkoutGrade } from "../lib/workoutGrades";
import { useEntitlements } from "../context/EntitlementsContext";
import {
  getImportSourceIconColor,
  getImportSourceLinkIconName,
  getImportSourcePlatform,
} from "../lib/importSource";
import { useScreenTopInset } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, CompletedWorkoutUpdateRequest, LiftLatestSetSnapshot, UserProfile } from "../types";

interface WorkoutSummaryScreenProps {
  onBack: () => void;
  onOpenRecovery?: () => void;
  onRepeatWorkout?: () => void;
  onDeleteWorkout?: () => Promise<void>;
  onEditWorkout?: () => void;
  onUpdateWorkout?: (patch: CompletedWorkoutUpdateRequest) => Promise<void>;
  isDeleting?: boolean;
  isUpdating?: boolean;
  workout: CompletedWorkoutRecord;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  profile?: UserProfile | null;
  themeMode?: ThemeMode;
}

function formatSeconds(totalSeconds: number) {
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (seconds === 0) {
    return `${minutes} min`;
  }

  return `${minutes}m ${seconds}s`;
}

function formatSourceUrl(sourceUrl: string) {
  try {
    const parsed = new URL(sourceUrl);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return sourceUrl;
  }
}

function shiftStartedAtForCompletedDate(
  startedAt: string | null | undefined,
  nextCompletedAt: string,
): string | undefined {
  if (!startedAt?.trim()) {
    return undefined;
  }
  const started = new Date(startedAt);
  const nextCompleted = new Date(nextCompletedAt);
  if (Number.isNaN(started.getTime()) || Number.isNaN(nextCompleted.getTime())) {
    return startedAt;
  }
  const shifted = new Date(nextCompleted);
  shifted.setHours(
    started.getHours(),
    started.getMinutes(),
    started.getSeconds(),
    started.getMilliseconds(),
  );
  return shifted.toISOString();
}

export function WorkoutSummaryScreen({
  onBack,
  onOpenRecovery,
  onRepeatWorkout,
  onDeleteWorkout,
  onEditWorkout,
  onUpdateWorkout,
  isDeleting = false,
  isUpdating = false,
  workout,
  priorWorkouts = [],
  liftSnapshots = [],
  profile = null,
  themeMode = "light",
}: WorkoutSummaryScreenProps) {
  const [isDateEditorVisible, setIsDateEditorVisible] = useState(false);
  const [isDeleteConfirmVisible, setIsDeleteConfirmVisible] = useState(false);
  const [isScoreBreakdownVisible, setIsScoreBreakdownVisible] = useState(false);
  const [isPersonalizedRecoveryVisible, setIsPersonalizedRecoveryVisible] = useState(false);
  const [isExercisesVisible, setIsExercisesVisible] = useState(false);
  const { isPro, promptUpgrade } = useEntitlements();
  const posthog = usePostHog();
  const topInset = useScreenTopInset(12);
  const tabBarScrollPad = useTabBarScrollPadding();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const meta = getCompletedWorkoutMeta(workout);
  const displayTitle = getRoutineDisplayTitle({
    sourceUrl: workout.source_url,
    title: workout.title,
    workoutPlan: workout.workout_plan,
  });
  const canReplaySession = canReplayCompletedSession(workout);
  const sourcePlatform = getImportSourcePlatform(workout.source_url);
  const sourceIconName = getImportSourceLinkIconName(sourcePlatform);
  const sourceIconColor = getImportSourceIconColor(
    sourcePlatform,
    theme.colors.primary,
  );
  const detailChips = [
    formatStoredWorkoutGrade(workout.difficulty)
      ? `Your grade: ${formatStoredWorkoutGrade(workout.difficulty)}`
      : null,
    workout.calories != null ? `${workout.calories} cal` : null,
  ].filter((value): value is string => Boolean(value));
  const fitfoScore = useMemo(
    () =>
      recomputeFitFoWorkoutScoreForRecord(
        workout,
        priorWorkouts,
        liftSnapshots,
        getCompletedWorkoutDurationSeconds(workout) ?? undefined,
      ),
    [liftSnapshots, priorWorkouts, workout],
  );
  const recoveryPlan = useMemo(() => {
    const durationSec = getCompletedWorkoutDurationSeconds(workout) ?? 45 * 60;
    return buildPostWorkoutRecoveryPlan(workout, durationSec);
  }, [workout]);
  const personalizedRecoveryPlan = useMemo(
    () =>
      buildPersonalizedRecoveryPlan({
        profile,
        completedWorkouts: [workout, ...priorWorkouts],
        latestWorkout: workout,
        latestDurationSec: getCompletedWorkoutDurationSeconds(workout) ?? 45 * 60,
      }),
    [priorWorkouts, profile, workout],
  );
  const energySummary = useMemo(
    () => energySummaryFromStoredCalories(workout.calories),
    [workout.calories],
  );

  const handleSaveTitle = async (nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed || trimmed === workout.title.trim() || !onUpdateWorkout) {
      return;
    }
    try {
      await onUpdateWorkout({ title: trimmed });
      posthog.capture("completed_workout_renamed", { workout_id: workout.id });
    } catch (error) {
      Alert.alert(
        "Could not rename workout",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    }
  };

  const handleSaveCompletedDate = async (nextCompletedAt: string) => {
    if (!onUpdateWorkout || nextCompletedAt === workout.completed_at) {
      setIsDateEditorVisible(false);
      return;
    }
    try {
      await onUpdateWorkout({
        completed_at: nextCompletedAt,
        started_at: shiftStartedAtForCompletedDate(workout.started_at, nextCompletedAt),
      });
      posthog.capture("completed_workout_date_changed", { workout_id: workout.id });
      setIsDateEditorVisible(false);
    } catch (error) {
      Alert.alert(
        "Could not change date",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteWorkout) {
      return;
    }
    try {
      await onDeleteWorkout();
      posthog.capture("completed_workout_deleted", { workout_id: workout.id });
      setIsDeleteConfirmVisible(false);
    } catch (error) {
      Alert.alert(
        "Could not delete workout",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    }
  };

  return (
    <>
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: topInset, paddingBottom: tabBarScrollPad }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Ionicons color={theme.colors.primary} name="chevron-back" size={18} />
        </Pressable>
        <Image
          resizeMode="contain"
          source={require("../../assets/vector-no-bg.png")}
          style={styles.brandLogo}
        />
        <Pressable
          accessibilityLabel={`View ${workout.exercises.length} exercises`}
          accessibilityRole="button"
          disabled={workout.exercises.length === 0}
          onPress={() => {
            posthog.capture("workout_exercises_modal_opened", { workout_id: workout.id });
            setIsExercisesVisible(true);
          }}
          style={({ pressed }) => [
            styles.exercisesButton,
            workout.exercises.length === 0 ? styles.exercisesButtonDisabled : null,
            pressed && workout.exercises.length > 0 ? styles.pressed : null,
          ]}
        >
          <Ionicons color={theme.colors.primary} name="barbell-outline" size={18} />
          {workout.exercises.length > 0 ? (
            <View style={styles.exercisesBadge}>
              <Text style={styles.exercisesBadgeText}>{workout.exercises.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      <View style={styles.heroSection}>
        <View style={styles.heroHeader}>
          <Text style={styles.eyebrow}>Workout Summary</Text>
          {onUpdateWorkout ? (
            <InlineEditableText
              containerStyle={styles.titleEditor}
              disabled={isUpdating}
              hideHint
              maxLength={200}
              onSave={(next) => {
                void handleSaveTitle(next);
              }}
              textStyle={styles.title}
              themeMode={themeMode}
              value={workout.title}
            />
          ) : (
            <Text style={styles.title}>{displayTitle}</Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change workout date"
            disabled={!onUpdateWorkout || isUpdating}
            onPress={() => setIsDateEditorVisible(true)}
            style={({ pressed }) => [
              styles.completedAtRow,
              pressed && onUpdateWorkout ? styles.pressed : null,
            ]}
          >
            <Text style={styles.completedAt}>
              Completed {formatCompletedWorkoutDate(workout.completed_at)}
            </Text>
          </Pressable>
        </View>

        <View style={styles.heroStatsRow}>
          <View style={styles.heroStatBox}>
            <Text style={styles.heroStatLabel}>{meta.heroStatLeftLabel}</Text>
            <Text numberOfLines={1} style={styles.heroStatValue}>
              {meta.metaLeft}
            </Text>
          </View>
          <View style={styles.heroStatBox}>
            <Text style={styles.heroStatLabel}>{meta.heroStatRightLabel}</Text>
            <Text numberOfLines={1} style={styles.heroStatValue}>
              {meta.metaRight}
            </Text>
          </View>
        </View>
      </View>

      {onRepeatWorkout ? (
          <Pressable
            accessibilityHint="Begins a new practice session using this workout"
            accessibilityLabel="Start this workout again"
            disabled={!canReplaySession}
            onPress={() => {
              posthog.capture("workout_repeated", { workout_id: workout.id });
              onRepeatWorkout?.();
            }}
            style={({ pressed }) => [
              styles.startWorkoutButton,
              !canReplaySession ? styles.startWorkoutButtonDisabled : null,
              pressed && canReplaySession ? styles.startWorkoutButtonPressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="play-circle" size={18} />
            <Text style={styles.startWorkoutButtonText}>Start this workout again</Text>
          </Pressable>
      ) : null}

      {onDeleteWorkout || onEditWorkout || onUpdateWorkout ? (
        <View style={styles.manageCard}>
          {onEditWorkout ? (
            <Pressable
              accessibilityRole="button"
              onPress={onEditWorkout}
              style={({ pressed }) => [
                styles.manageRow,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={theme.colors.primary} name="create-outline" size={18} />
              <View style={styles.manageCopy}>
                <Text style={styles.manageTitle}>Edit workout</Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
            </Pressable>
          ) : null}
          {onUpdateWorkout ? (
            <Pressable
              accessibilityRole="button"
              disabled={isUpdating}
              onPress={() => setIsDateEditorVisible(true)}
              style={({ pressed }) => [
                styles.manageRow,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={theme.colors.primary} name="calendar-outline" size={18} />
              <View style={styles.manageCopy}>
                <Text style={styles.manageTitle}>Move to another day</Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
            </Pressable>
          ) : null}
          {onDeleteWorkout ? (
            <Pressable
              accessibilityRole="button"
              disabled={isDeleting}
              onPress={() => setIsDeleteConfirmVisible(true)}
              style={({ pressed }) => [
                styles.manageRow,
                styles.manageRowDanger,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={theme.colors.error} name="trash-outline" size={18} />
              <View style={styles.manageCopy}>
                <Text style={[styles.manageTitle, styles.manageTitleDanger]}>
                  Delete workout
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {!canReplaySession && onRepeatWorkout ? (
        <Text style={styles.helperMuted}>
          This log has no lifts to repeat yet. Finish logging in the tracker first.
        </Text>
      ) : null}

      <WorkoutStatsCarousel
        energySummary={energySummary}
        fitfoScore={fitfoScore}
        isPro={isPro}
        onOpenBreakdown={() => setIsScoreBreakdownVisible(true)}
        onOpenRecovery={onOpenRecovery}
        onPromptUpgrade={() => promptUpgrade("workout_score")}
        onSeePersonalizedTips={() => setIsPersonalizedRecoveryVisible(true)}
        recoveryPlan={recoveryPlan}
        selfGrade={workout.difficulty}
        showPersonalizedTipsLock={!isPro}
        themeMode={themeMode}
      />

    </ScrollView>

    <LogDateEditModal
      initialIso={workout.completed_at}
      isSaving={isUpdating}
      onCancel={() => setIsDateEditorVisible(false)}
      onSave={handleSaveCompletedDate}
      themeMode={themeMode}
      visible={isDateEditorVisible}
      workoutTitle={workout.title}
    />

    <DeleteHistoryWorkoutConfirmModal
      isDeleting={isDeleting}
      onCancel={() => setIsDeleteConfirmVisible(false)}
      onConfirm={() => {
        void handleConfirmDelete();
      }}
      themeMode={themeMode}
      visible={isDeleteConfirmVisible}
      workoutTitle={workout.title}
    />

    <FitFoScoreBreakdownSheet
      onClose={() => setIsScoreBreakdownVisible(false)}
      score={fitfoScore}
      themeMode={themeMode}
      visible={isScoreBreakdownVisible}
    />

    <PersonalizedRecoveryTipsSheet
      isPro={isPro}
      onClose={() => setIsPersonalizedRecoveryVisible(false)}
      onPromptUpgrade={() => promptUpgrade("recovery_tips")}
      plan={personalizedRecoveryPlan}
      themeMode={themeMode}
      visible={isPersonalizedRecoveryVisible}
    />

    <WorkoutExercisesModal
      exercises={workout.exercises}
      onClose={() => setIsExercisesVisible(false)}
      themeMode={themeMode}
      visible={isExercisesVisible}
      workoutTitle={displayTitle}
    />
    </>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 12,
      paddingTop: 12,
      gap: 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    brandLogo: {
      width: 28,
      height: 28,
    },
    exercisesButton: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    exercisesButtonDisabled: {
      opacity: 0.35,
    },
    exercisesBadge: {
      position: "absolute",
      top: -4,
      right: -4,
      minWidth: 16,
      height: 16,
      borderRadius: 999,
      paddingHorizontal: 4,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    exercisesBadgeText: {
      color: "#000",
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    heroSection: {
      gap: 16,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    heroHeader: {
      gap: 6,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 34,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.8,
    },
    titleEditor: {
      alignSelf: "stretch",
    },
    completedAtRow: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
    },
    completedAt: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    heroStatsRow: {
      flexDirection: "row",
      gap: 8,
    },
    heroStatBox: {
      flex: 1,
      minWidth: 0,
      alignItems: "flex-start",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    heroStatLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    heroStatValue: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    manageCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    manageRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    manageRowDanger: {
      borderBottomWidth: 0,
    },
    manageCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    manageTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
    },
    manageTitleDanger: {
      color: theme.colors.error,
    },
    pressed: {
      opacity: 0.88,
    },
    startWorkoutButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      minHeight: 52,
      borderRadius: 12,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 20,
    },
    startWorkoutButtonDisabled: {
      opacity: 0.5,
    },
    startWorkoutButtonPressed: {
      opacity: 0.88,
    },
    startWorkoutButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    helperMuted: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
  });
