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
import { FitFoScoreCard } from "../components/workout/FitFoScoreCard";
import { PostWorkoutRecoveryCard } from "../components/workout/PostWorkoutRecoveryCard";
import { PersonalizedRecoveryTipsSheet } from "../components/workout/PersonalizedRecoveryTipsSheet";
import { WorkoutEnergyCard } from "../components/workout/WorkoutEnergyCard";
import { InlineEditableText } from "../components/InlineEditableText";
import { LogDateEditModal } from "../components/LogDateEditModal";
import { ExerciseThumb } from "../components/workout/ExerciseThumb";
import { CoachNotesCard } from "../components/workout/CoachNotesCard";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutDurationSeconds,
  getCompletedWorkoutMeta,
  getCreatorDisplayLabel,
  getRoutineDisplayTitle,
  canReplayCompletedSession,
  titleCase,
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
import { getTheme, type ThemeMode } from "../theme";
import type { ActiveSetPreview, CompletedWorkoutRecord, CompletedWorkoutUpdateRequest, LiftLatestSetSnapshot, UserProfile } from "../types";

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

function formatLoggedSet(set: ActiveSetPreview) {
  const parts: string[] = [];

  if (set.loggedWeight.trim()) {
    // Render the set in the unit it was logged in (default to lb for
    // legacy rows that pre-date per-set unit tracking).
    const unit = set.weightUnit ?? "lb";
    parts.push(`${set.loggedWeight} ${unit}`);
  }

  if (set.loggedReps.trim()) {
    parts.push(set.targetDurationSec != null ? `${set.loggedReps}s` : `${set.loggedReps} reps`);
  }

  if (parts.length > 0) {
    return parts.join(" • ");
  }

  if (set.targetDurationSec != null) {
    return `${set.targetDurationSec}s target`;
  }

  if (set.targetReps != null) {
    return `${set.targetReps} reps target`;
  }

  return "No set details recorded";
}

function formatSetTarget(set: ActiveSetPreview) {
  if (set.targetDurationSec != null) {
    return `${set.targetDurationSec}s hold`;
  }

  if (set.targetReps != null) {
    return `${set.targetReps} reps`;
  }

  return "No target saved";
}

function formatLoggedWeight(set: ActiveSetPreview) {
  const weight = set.loggedWeight.trim();
  if (!weight) {
    return "No weight recorded";
  }

  return `${weight} ${set.weightUnit ?? "lb"}`;
}

function formatLoggedRepsOrTime(set: ActiveSetPreview) {
  const reps = set.loggedReps.trim();
  if (!reps) {
    return set.targetDurationSec != null ? "No time recorded" : "No reps recorded";
  }

  return set.targetDurationSec != null ? `${reps}s` : `${reps} reps`;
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
  const [expandedSetIds, setExpandedSetIds] = useState<Set<string>>(() => new Set());
  const [isDateEditorVisible, setIsDateEditorVisible] = useState(false);
  const [isDeleteConfirmVisible, setIsDeleteConfirmVisible] = useState(false);
  const [isScoreBreakdownVisible, setIsScoreBreakdownVisible] = useState(false);
  const [isPersonalizedRecoveryVisible, setIsPersonalizedRecoveryVisible] = useState(false);
  const { isPro, promptUpgrade } = useEntitlements();
  const posthog = usePostHog();
  const topInset = useScreenTopInset(12);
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
  const toggleSetDetails = (setId: string) => {
    setExpandedSetIds((previous) => {
      const next = new Set(previous);
      if (next.has(setId)) {
        next.delete(setId);
      } else {
        next.add(setId);
      }
      return next;
    });
  };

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
      contentContainerStyle={[styles.content, { paddingTop: topInset }]}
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
        <View style={styles.headerSpacer} />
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

        <View style={styles.heroStatsColumn}>
          <View style={styles.heroStatBox}>
            <Text style={styles.heroStatLabel}>{meta.heroStatLeftLabel}</Text>
            <Text style={styles.heroStatValue}>{meta.metaLeft}</Text>
          </View>
          <View style={styles.heroStatBox}>
            <Text style={styles.heroStatLabel}>{meta.heroStatRightLabel}</Text>
            <Text style={styles.heroStatValue}>{meta.metaRight}</Text>
          </View>
        </View>
      </View>

      <FitFoScoreCard
        fitfoScore={fitfoScore}
        isPro={isPro}
        onOpenBreakdown={() => setIsScoreBreakdownVisible(true)}
        onPromptUpgrade={() => promptUpgrade("workout_score")}
        selfGrade={workout.difficulty}
        themeMode={themeMode}
      />

      {energySummary ? (
        <WorkoutEnergyCard energy={energySummary} themeMode={themeMode} />
      ) : null}

      <PostWorkoutRecoveryCard
        onOpenRecovery={onOpenRecovery}
        onSeePersonalizedTips={() => setIsPersonalizedRecoveryVisible(true)}
        plan={recoveryPlan}
        showPersonalizedTipsLock={!isPro}
        themeMode={themeMode}
      />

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

      {null}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionAccent} />
          <Text style={styles.sectionTitle}>Exercises</Text>
        </View>

        {workout.exercises.length > 0 ? (
          <View style={styles.exerciseList}>
            {workout.exercises.map((exercise, index) => (
              <View key={exercise.id} style={styles.exerciseCard}>
                <View style={styles.exerciseHeader}>
                  <ExerciseThumb
                    exerciseName={exercise.name}
                    index={index}
                    size="large"
                    themeMode={themeMode}
                  />
                  <View style={styles.exerciseCopy}>
                    <Text style={styles.exerciseName}>
                      {titleCase(exercise.name) || exercise.name}
                    </Text>
                    <Text style={styles.exerciseSubtitle}>{exercise.subtitle}</Text>
                    {null}
                  </View>
                </View>

                <CoachNotesCard
                  exerciseName={exercise.name}
                  exerciseNotes={exercise.notes}
                  sets={exercise.sets}
                  themeMode={themeMode}
                />

                <View style={styles.setList}>
                  {exercise.sets.map((set) => {
                    const setNote = set.notes?.trim();
                    const setDetailsId = `${exercise.id}:${set.id}`;
                    const isExpanded = expandedSetIds.has(setDetailsId);
                    return (
                      <Pressable
                        key={set.id}
                        accessibilityRole="button"
                        accessibilityLabel={`${set.label}. ${
                          isExpanded ? "Hide" : "Show"
                        } logged set details.`}
                        onPress={() => toggleSetDetails(setDetailsId)}
                        style={({ pressed }) => [
                          styles.setCard,
                          isExpanded ? styles.setCardExpanded : null,
                          pressed ? styles.setCardPressed : null,
                        ]}
                      >
                        <View style={styles.setCardRow}>
                          <View style={styles.setCardCopy}>
                            <Text style={styles.setLabel}>{set.label}</Text>
                            <Text style={styles.setValue}>
                              {formatLoggedSet(set)}
                            </Text>
                          </View>
                          <View style={styles.setBadgeRow}>
                            <View style={styles.setBadge}>
                              <Ionicons
                                color={theme.colors.success}
                                name="checkmark-circle"
                                size={14}
                              />
                              <Text style={styles.setBadgeText}>Saved</Text>
                            </View>
                            <Ionicons
                              color={theme.colors.textSecondary}
                              name={isExpanded ? "chevron-up" : "chevron-down"}
                              size={18}
                            />
                          </View>
                        </View>

                        {isExpanded ? (
                          <View style={styles.setDetails}>
                            <View style={styles.setDetailGrid}>
                              <View style={styles.setDetailCell}>
                                <Text style={styles.setDetailLabel}>Logged Weight</Text>
                                <Text style={styles.setDetailValue}>
                                  {formatLoggedWeight(set)}
                                </Text>
                              </View>
                              <View style={styles.setDetailCell}>
                                <Text style={styles.setDetailLabel}>
                                  {set.targetDurationSec != null ? "Logged Time" : "Logged Reps"}
                                </Text>
                                <Text style={styles.setDetailValue}>
                                  {formatLoggedRepsOrTime(set)}
                                </Text>
                              </View>
                              <View style={styles.setDetailCell}>
                                <Text style={styles.setDetailLabel}>Target</Text>
                                <Text style={styles.setDetailValue}>
                                  {formatSetTarget(set)}
                                </Text>
                              </View>
                            </View>
                            {setNote ? (
                              <View style={styles.setNote}>
                                <Ionicons
                                  color={theme.colors.primary}
                                  name="document-text-outline"
                                  size={12}
                                />
                                <Text style={styles.setNoteText}>{setNote}</Text>
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Ionicons color={theme.colors.primary} name="reader-outline" size={20} />
            <Text style={styles.emptyTitle}>No exercise details</Text>
            <Text style={styles.emptyBody}>
              Workout saved without a breakdown.
            </Text>
          </View>
        )}
      </View>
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
      paddingBottom: 132,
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
    headerSpacer: {
      width: 36,
      height: 36,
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
    heroStatsColumn: {
      gap: 8,
    },
    heroStatBox: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    heroStatLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.5,
      textTransform: "uppercase",
    },
    heroStatValue: {
      color: theme.colors.textPrimary,
      fontSize: 16,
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
    section: {
      gap: 16,
    },
    sectionHeader: {
      gap: 8,
    },
    sectionAccent: {
      height: 1,
      width: "100%",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.08)",
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.4,
    },
    detailCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 8,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    detailLabel: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    detailValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    detailBody: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    detailChip: {
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    detailChipText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    tagChip: {
      borderRadius: 999,
      backgroundColor: theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "rgba(79, 117, 231, 0.16)",
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    tagChipText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sourceButton: {
      marginTop: 4,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    sourceButtonPressed: {
      opacity: 0.85,
    },
    sourceButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    exerciseList: {
      gap: 16,
    },
    exerciseCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 16,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    exerciseHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
    },
    exerciseCopy: {
      flex: 1,
      gap: 4,
    },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    exerciseSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    exerciseMeta: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    setList: {
      gap: 10,
    },
    setCard: {
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.successSoft,
      padding: 14,
      gap: 10,
    },
    setCardExpanded: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(35, 142, 99, 0.18)" : theme.colors.successSoft,
    },
    setCardPressed: {
      opacity: 0.86,
    },
    setCardRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    setCardCopy: {
      flex: 1,
      minWidth: 0,
    },
    setDetails: {
      gap: 10,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.08)",
    },
    setDetailGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    setDetailCell: {
      flexGrow: 1,
      flexBasis: "30%",
      minWidth: 118,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 3,
    },
    setDetailLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.7,
      textTransform: "uppercase",
    },
    setDetailValue: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    setNote: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    setNoteText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Regular",
    },
    setLabel: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    setValue: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    setBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    setBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexShrink: 0,
    },
    setBadgeText: {
      color: theme.colors.success,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    emptyCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 24,
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
  });
