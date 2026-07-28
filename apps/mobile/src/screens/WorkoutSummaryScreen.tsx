import { type RefObject, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { WorkoutMuscleSplitCard } from "../components/workout/WorkoutMuscleSplitCard";
import { WorkoutSessionProgressCard } from "../components/workout/WorkoutSessionProgressCard";
import { WorkoutSessionStatsCard } from "../components/workout/WorkoutSessionStatsCard";
import { WorkoutStatsCarousel } from "../components/workout/WorkoutStatsCarousel";
import { PersonalizedRecoveryTipsSheet } from "../components/workout/PersonalizedRecoveryTipsSheet";
import { InlineEditableText } from "../components/InlineEditableText";
import {
  LogDateEditModal,
  type WorkoutTimingResult,
} from "../components/LogDateEditModal";
import { WorkoutExercisesModal } from "../components/workout/WorkoutExercisesModal";
import {
  ShareCustomizerModal,
  type ShareCustomizerSelection,
  shareSelectedWorkoutCard,
} from "../components/workout/ShareCustomizerModal";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutDurationSeconds,
  getCreatorDisplayLabel,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import { buildSessionProgressInsights } from "../lib/workoutProgressInsights";
import {
  buildWorkoutShareStats,
  sessionPersonalRecordCountFromPriorWorkouts,
} from "../lib/workoutShareStats";
import { buildWorkoutMuscleSplitRows } from "../lib/workoutShareMuscleData";
import { resolveFitFoWorkoutScoreFromRecord } from "../lib/fitfoWorkoutScore";
import { buildPostWorkoutRecoveryPlan, buildPersonalizedRecoveryPlan } from "../lib/workoutRecoveryTips";
import { energySummaryFromStoredCalories } from "../lib/workoutEnergyEstimate";
import { formatStoredWorkoutGrade } from "../lib/workoutGrades";
import { isInstagramStoriesShareAvailable } from "../lib/shareToInstagramStories";
import { useEntitlements } from "../context/EntitlementsContext";
import {
  getImportSourceIconColor,
  getImportSourceLinkIconName,
  getImportSourcePlatform,
} from "../lib/importSource";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, CompletedWorkoutUpdateRequest, LiftLatestSetSnapshot, UserProfile } from "../types";

interface WorkoutSummaryScreenProps {
  onBack: () => void;
  onScheduleAgain?: () => void;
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
  /** Open the lift/set log immediately (e.g. Community Wins → View). */
  initiallyShowExercises?: boolean;
  /** When viewing someone else's session, show who finished it. */
  completedByName?: string | null;
  /** Read-only peek (Community / profile) — hide “you”-centric highlight cards. */
  viewOnly?: boolean;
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

function getPriorWorkoutsBefore(
  workout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
): CompletedWorkoutRecord[] {
  const currentTime = new Date(workout.completed_at).getTime();
  if (!Number.isFinite(currentTime)) {
    return [...priorWorkouts];
  }

  return priorWorkouts.filter((record) => {
    if (record.id === workout.id) {
      return false;
    }
    const time = new Date(record.completed_at).getTime();
    return Number.isFinite(time) && time < currentTime;
  });
}

export function WorkoutSummaryScreen({
  onBack,
  onScheduleAgain,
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
  initiallyShowExercises = false,
  completedByName = null,
  viewOnly = false,
}: WorkoutSummaryScreenProps) {
  const [isDateEditorVisible, setIsDateEditorVisible] = useState(false);
  const [isDeleteConfirmVisible, setIsDeleteConfirmVisible] = useState(false);
  const [isScoreBreakdownVisible, setIsScoreBreakdownVisible] = useState(false);
  const [isPersonalizedRecoveryVisible, setIsPersonalizedRecoveryVisible] = useState(false);
  const [isExercisesVisible, setIsExercisesVisible] = useState(
    () => initiallyShowExercises && workout.exercises.length > 0,
  );
  const [isSharing, setIsSharing] = useState(false);
  const [isShareCustomizerVisible, setIsShareCustomizerVisible] = useState(false);
  const { isPro, promptUpgrade } = useEntitlements();
  const posthog = usePostHog();
  const instagramShareAvailable = isInstagramStoriesShareAvailable();
  const topInset = useScreenTopInset(12);
  const tabBarScrollPad = useTabBarScrollPadding();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const durationSec = getCompletedWorkoutDurationSeconds(workout) ?? 0;
  const priorWorkoutsBefore = useMemo(
    () => getPriorWorkoutsBefore(workout, priorWorkouts),
    [priorWorkouts, workout],
  );
  const sessionStats = useMemo(() => {
    const stats = buildWorkoutShareStats(workout, durationSec, liftSnapshots);
    const prCount = sessionPersonalRecordCountFromPriorWorkouts(
      workout.exercises,
      priorWorkoutsBefore,
    );
    return {
      ...stats,
      hasPersonalRecord: prCount > 0,
      prCount,
    };
  }, [durationSec, liftSnapshots, priorWorkoutsBefore, workout]);
  const muscleSplitRows = useMemo(
    () => buildWorkoutMuscleSplitRows(workout.exercises),
    [workout.exercises],
  );
  const sessionProgressInsights = useMemo(
    () =>
      buildSessionProgressInsights({
        workout,
        priorWorkouts: priorWorkoutsBefore,
      }),
    [priorWorkoutsBefore, workout],
  );
  const displayTitle = getRoutineDisplayTitle({
    sourceUrl: workout.source_url,
    title: workout.title,
    workoutPlan: workout.workout_plan,
  });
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
      resolveFitFoWorkoutScoreFromRecord(
        workout,
        priorWorkouts,
        liftSnapshots,
        getCompletedWorkoutDurationSeconds(workout) ?? undefined,
        profile,
      ),
    [liftSnapshots, priorWorkouts, profile, workout],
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

  const handleSaveNotes = async (nextNotes: string) => {
    if (!onUpdateWorkout) {
      return;
    }
    const normalized = nextNotes.trim() || null;
    if ((workout.notes ?? null) === normalized) {
      return;
    }
    try {
      await onUpdateWorkout({ notes: normalized });
      posthog.capture("completed_workout_notes_updated", {
        workout_id: workout.id,
      });
    } catch (error) {
      Alert.alert(
        "Could not save notes",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    }
  };

  const handleSaveWorkoutTiming = async (result: WorkoutTimingResult) => {
    if (!onUpdateWorkout) {
      setIsDateEditorVisible(false);
      return;
    }
    const completedChanged = result.completedAtIso !== workout.completed_at;
    const startedChanged =
      Boolean(result.startedAtIso) && result.startedAtIso !== workout.started_at;
    if (!completedChanged && !startedChanged) {
      setIsDateEditorVisible(false);
      return;
    }
    try {
      await onUpdateWorkout({
        completed_at: result.completedAtIso,
        ...(result.startedAtIso ? { started_at: result.startedAtIso } : {}),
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

  const handleShare = async (
    captureRef: RefObject<View | null>,
    selection: ShareCustomizerSelection,
  ) => {
    if (isSharing || !instagramShareAvailable) {
      return;
    }

    setIsSharing(true);

    posthog.capture("workout_share_started", {
      workout_id: workout.id,
      source: "workout_summary",
      has_top_lift: Boolean(sessionStats.topLift),
      has_pr: sessionStats.hasPersonalRecord,
      template_id: selection.templateId,
      selected_metrics: selection.visibleFields,
      has_highlighted_set: Boolean(selection.highlightedSetId),
      is_pro: isPro,
    });

    const result = await shareSelectedWorkoutCard(captureRef);
    setIsSharing(false);

    if (result.ok) {
      setIsShareCustomizerVisible(false);
      posthog.capture("workout_share_completed", {
        workout_id: workout.id,
        source: "workout_summary",
        destination: "instagram_stories",
        template_id: selection.templateId,
        selected_metrics: selection.visibleFields,
        has_highlighted_set: Boolean(selection.highlightedSetId),
      });
      return;
    }

    posthog.capture("workout_share_failed", {
      workout_id: workout.id,
      source: "workout_summary",
      reason: "share_failed",
    });

    Alert.alert("Could not share", result.message);
  };

  return (
    <>
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: topInset, paddingBottom: tabBarScrollPad }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.headerSideButton}>
          <Ionicons color={theme.colors.textSecondary} name="chevron-back" size={18} />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.eyebrow}>Workout Summary</Text>
        </View>
        <Pressable
          accessibilityLabel={`View ${workout.exercises.length} exercises`}
          accessibilityRole="button"
          disabled={workout.exercises.length === 0}
          onPress={() => {
            posthog.capture("workout_exercises_modal_opened", { workout_id: workout.id });
            setIsExercisesVisible(true);
          }}
          style={({ pressed }) => [
            styles.headerSideButton,
            workout.exercises.length === 0 ? styles.exercisesButtonDisabled : null,
            pressed && workout.exercises.length > 0 ? styles.pressed : null,
          ]}
        >
          <Ionicons color={theme.colors.textSecondary} name="barbell-outline" size={18} />
          {workout.exercises.length > 0 ? (
            <View style={styles.exercisesBadge}>
              <Text style={styles.exercisesBadgeText}>{workout.exercises.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      <View style={styles.heroSection}>
        <View style={styles.heroHeader}>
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
          {completedByName?.trim() ? (
            <Text style={styles.completedBy} numberOfLines={1} translate={false}>
              {`Completed by ${completedByName.trim()}`}
            </Text>
          ) : null}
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
            <Text style={styles.completedAt} translate={false}>
              {completedByName?.trim()
                ? formatCompletedWorkoutDate(workout.completed_at)
                : `Completed ${formatCompletedWorkoutDate(workout.completed_at)}`}
            </Text>
          </Pressable>
        </View>

        <View style={styles.heroStatsRow}>
          <WorkoutSessionStatsCard stats={sessionStats} themeMode={themeMode} />
        </View>

        {onUpdateWorkout || workout.notes?.trim() ? (
          <View style={styles.notesCard}>
            <Text style={styles.notesLabel}>Notes</Text>
            {onUpdateWorkout ? (
              <InlineEditableText
                commitOnUnmount
                containerStyle={styles.notesEditor}
                disabled={isUpdating}
                emptyFallback={
                  <Text style={styles.notesPlaceholder}>
                    Different gym, equipment change…
                  </Text>
                }
                hideHint
                maxLength={5000}
                multiline
                onSave={(next) => {
                  void handleSaveNotes(next);
                }}
                placeholder="Different gym, equipment change…"
                placeholderStyle={styles.notesPlaceholder}
                textStyle={styles.notesBody}
                themeMode={themeMode}
                value={workout.notes ?? ""}
              />
            ) : (
              <Text style={styles.notesBody}>{workout.notes?.trim()}</Text>
            )}
          </View>
        ) : null}
      </View>

      <WorkoutMuscleSplitCard rows={muscleSplitRows} themeMode={themeMode} />

      {!viewOnly ? (
        <WorkoutSessionProgressCard
          insights={sessionProgressInsights}
          themeMode={themeMode}
        />
      ) : null}

      {onScheduleAgain ? (
          <Pressable
            accessibilityHint="Opens the schedule picker for this workout"
            accessibilityLabel="Schedule again"
            onPress={() => {
              posthog.capture("workout_summary_schedule_again_tapped", {
                workout_id: workout.id,
              });
              onScheduleAgain();
            }}
            style={({ pressed }) => [
              styles.startWorkoutButton,
              pressed ? styles.startWorkoutButtonPressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="calendar-outline" size={18} />
            <Text style={styles.startWorkoutButtonText}>Schedule again</Text>
          </Pressable>
      ) : null}

      {!viewOnly ? (
        <Pressable
          accessibilityLabel="Share to Instagram"
          accessibilityRole="button"
          disabled={isSharing || !instagramShareAvailable}
          onPress={() => setIsShareCustomizerVisible(true)}
          style={({ pressed }) => [
            styles.shareButton,
            pressed ? styles.shareButtonPressed : null,
            isSharing || !instagramShareAvailable ? styles.shareButtonDisabled : null,
          ]}
        >
          {isSharing ? (
            <ActivityIndicator color={theme.colors.primary} size="small" />
          ) : (
            <>
              <Ionicons
                color={theme.colors.primary}
                name="logo-instagram"
                size={18}
              />
              <Text style={styles.shareButtonText}>
                {instagramShareAvailable
                  ? "Share to Instagram"
                  : "Share (dev build only)"}
              </Text>
            </>
          )}
        </Pressable>
      ) : null}

      {!viewOnly && !instagramShareAvailable ? (
        <Text style={styles.shareUnavailableHint}>
          Instagram Stories sharing requires a native Fitfo build, not Expo Go.
        </Text>
      ) : null}

      {onDeleteWorkout || onEditWorkout ? (
        <View style={styles.manageCard}>
          {onEditWorkout ? (
            <Pressable
              accessibilityRole="button"
              onPress={onEditWorkout}
              style={({ pressed }) => [
                styles.manageRow,
                !onDeleteWorkout ? styles.manageRowDanger : null,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={theme.colors.textMuted} name="create-outline" size={16} />
              <View style={styles.manageCopy}>
                <Text style={styles.manageTitle}>Edit workout</Text>
              </View>
              <Ionicons color={theme.colors.borderSoft} name="chevron-forward" size={14} />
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
              <Ionicons color={theme.colors.textMuted} name="trash-outline" size={16} />
              <View style={styles.manageCopy}>
                <Text style={styles.manageTitle}>Delete workout</Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <WorkoutStatsCarousel
        energySummary={energySummary}
        fitfoScore={fitfoScore}
        isPro={isPro}
        onOpenBreakdown={() => setIsScoreBreakdownVisible(true)}
        onPromptUpgrade={() => promptUpgrade("workout_score")}
        onSeePersonalizedTips={() => setIsPersonalizedRecoveryVisible(true)}
        recoveryPlan={recoveryPlan}
        selfGrade={workout.difficulty}
        showPersonalizedTipsLock={!isPro}
        themeMode={themeMode}
      />

    </ScrollView>

    <LogDateEditModal
      initialCompletedAtIso={workout.completed_at}
      initialStartedAtIso={workout.started_at}
      isSaving={isUpdating}
      onCancel={() => setIsDateEditorVisible(false)}
      onSave={handleSaveWorkoutTiming}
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

    {!viewOnly ? (
      <ShareCustomizerModal
        exercises={workout.exercises}
        isPro={isPro}
        isSharing={isSharing}
        onClose={() => {
          if (!isSharing) {
            setIsShareCustomizerVisible(false);
          }
        }}
        onPromptUpgrade={() => promptUpgrade("workout_share")}
        onShare={handleShare}
        stats={sessionStats}
        username={profile?.username ?? null}
        visible={isShareCustomizerVisible}
      />
    ) : null}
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
      gap: 8,
    },
    headerSideButton: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
      flexShrink: 0,
    },
    headerCenter: {
      flex: 1,
      minWidth: 0,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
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
    },
    heroSection: {
      gap: 16,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      letterSpacing: 0.8,
      textTransform: "uppercase",
      textAlign: "center",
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
    completedBy: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: F.semiBold,
      marginTop: 4,
      letterSpacing: -0.2,
    },
    completedAtRow: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
      marginTop: 2,
    },
    completedAt: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: F.medium,
    },
    heroStatsRow: {
      alignSelf: "stretch",
    },
    notesCard: {
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    notesLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: F.bold,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    notesEditor: {
      alignSelf: "stretch",
    },
    notesBody: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: F.medium,
    },
    notesPlaceholder: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: F.medium,
    },
    manageCard: {
      borderRadius: 12,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    manageRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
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
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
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
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      letterSpacing: 0.1,
    },
    shareButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      minHeight: 52,
      borderRadius: 12,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 20,
    },
    shareButtonPressed: {
      opacity: 0.88,
    },
    shareButtonDisabled: {
      opacity: 0.5,
    },
    shareButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      letterSpacing: 0.1,
    },
    shareUnavailableHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      textAlign: "center",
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




















