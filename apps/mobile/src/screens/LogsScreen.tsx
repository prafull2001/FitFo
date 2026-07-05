import {
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  canReplayCompletedSession,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import {
  getImportSourceIconColor,
  getImportSourceIconName,
  getImportSourcePlatform,
  getImportSourceShortLabel,
} from "../lib/importSource";
import {
  LOGS_PREVIEW_ENABLED,
  LOGS_PREVIEW_WORKOUTS,
} from "../lib/logsPreviewFixtures";
import { DeleteHistoryWorkoutConfirmModal } from "../components/DeleteHistoryWorkoutConfirmModal";
import { HubDetailBackNav } from "../components/HubDetailBackNav";
import { ProLock } from "../components/ProLock";
import { ExerciseThumb } from "../components/workout/ExerciseThumb";
import { useEntitlements } from "../context/EntitlementsContext";
import { FREE_HISTORY_SESSIONS } from "../lib/freemium";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StrengthProgressionSection } from "./ProgressChartsScreen";
import { getTheme, type ThemeMode } from "../theme";
import type { ActiveSessionPreview, CompletedWorkoutRecord } from "../types";
import {
  getWorkoutElapsedReferenceMs,
  getWorkoutElapsedSeconds,
  isWorkoutTimerPaused,
} from "../lib/workoutTimer";

interface LogsScreenProps {
  activeWorkout: ActiveSessionPreview | null;
  error: string | null;
  isLoading: boolean;
  onBack?: () => void;
  onOpenWorkout: (workout: CompletedWorkoutRecord) => void;
  onResumeWorkout: () => void;
  onRetry: () => void;
  onScheduleAgain?: (workout: CompletedWorkoutRecord) => void;
  /** Quick-start practice from hub log row (does not navigate to summary first). */
  onStartFromCompleted?: (workout: CompletedWorkoutRecord) => void;
  schedulingWorkoutId?: string | null;
  /** Permanently remove a logged session after confirmation. */
  onDeleteCompletedSession?: (workout: CompletedWorkoutRecord) => Promise<void>;
  /** Opens the AI coach chat from History. */
  onOpenCoach?: () => void;
  /** Row id matching an in-flight delete (shows spinner instead of trash). */
  deletingCompletedWorkoutId?: string | null;
  workouts: CompletedWorkoutRecord[];
  onStartWorkout?: () => void;
  themeMode?: ThemeMode;
  /** Hub modal: title + coach icon header, charts only. */
  variant?: "default" | "modal";
}

function completedWorkoutSourceLabel(
  url: string | null | undefined,
): string | null {
  return getImportSourceShortLabel(getImportSourcePlatform(url));
}

function formatElapsedSeconds(elapsedSeconds: number) {
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }

  return `${seconds}s`;
}

function completedWorkoutDayShort(completedAt: string): string {
  const parsed = new Date(completedAt);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function LogsScreen({
  activeWorkout,
  deletingCompletedWorkoutId = null,
  error,
  isLoading,
  onBack,
  onDeleteCompletedSession,
  onOpenCoach,
  onOpenWorkout,
  onResumeWorkout,
  onRetry,
  onScheduleAgain,
  onStartFromCompleted,
  onStartWorkout,
  schedulingWorkoutId = null,
  workouts,
  themeMode = "light",
  variant = "default",
}: LogsScreenProps) {
  const isModalVariant = variant === "modal";
  const { isPro, promptUpgrade } = useEntitlements();
  const insets = useSafeAreaInsets();
  const tabBarScrollPad = useTabBarScrollPadding();
  const scrollBottomPad = onBack ? Math.max(insets.bottom, 24) : tabBarScrollPad;
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [pendingDeleteWorkout, setPendingDeleteWorkout] =
    useState<CompletedWorkoutRecord | null>(null);
  const headlineBreath = useRef(new Animated.Value(0)).current;

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const headlineAnimatedStyle = useMemo(
    () => ({
      opacity: headlineBreath.interpolate({
        inputRange: [0, 1],
        outputRange: [0.92, 1],
      }),
      transform: [
        {
          translateY: headlineBreath.interpolate({
            inputRange: [0, 1],
            outputRange: [2, -2],
          }),
        },
      ],
    }),
    [headlineBreath],
  );

  const activeWorkoutSetCount = activeWorkout
    ? activeWorkout.exercises.reduce((count, exercise) => count + exercise.sets.length, 0)
    : 0;
  const loggedSetCount = activeWorkout
    ? activeWorkout.exercises.reduce(
        (count, exercise) => count + exercise.sets.filter((set) => set.completed).length,
        0,
      )
    : 0;

  useEffect(() => {
    if (!activeWorkout) {
      return;
    }

    if (
      activeWorkout.hubTimerFrozenWallMs != null ||
      isWorkoutTimerPaused(activeWorkout)
    ) {
      return;
    }

    const intervalId = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => clearInterval(intervalId);
  }, [
    activeWorkout,
    activeWorkout?.hubTimerFrozenWallMs,
    activeWorkout?.workoutPausedAtWallMs,
  ]);

  useEffect(() => {
    if (!activeWorkout) {
      return;
    }

    if (
      activeWorkout.hubTimerFrozenWallMs == null &&
      !isWorkoutTimerPaused(activeWorkout)
    ) {
      return;
    }

    setNowTick(getWorkoutElapsedReferenceMs(activeWorkout));
    return undefined;
  }, [
    activeWorkout,
    activeWorkout?.hubTimerFrozenWallMs,
    activeWorkout?.workoutPausedAtWallMs,
    activeWorkout?.workoutPausedAccumulatorMs,
  ]);

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(headlineBreath, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(headlineBreath, {
          toValue: 0,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => {
      anim.stop();
    };
  }, [headlineBreath]);

  const elapsedSeconds = activeWorkout
    ? getWorkoutElapsedSeconds(activeWorkout, nowTick)
    : 0;
  const isHubWorkoutPaused = activeWorkout
    ? activeWorkout.hubTimerFrozenWallMs != null ||
      isWorkoutTimerPaused(activeWorkout)
    : false;
  // Live vs paused get distinct accent colors so the state pops at a glance:
  // green = in progress, amber/orange = paused.
  const workoutStateColor = isHubWorkoutPaused
    ? theme.colors.primary
    : theme.colors.success;
  const usingPreviewCharts =
    LOGS_PREVIEW_ENABLED && !isLoading && !error && workouts.length === 0;
  const chartWorkouts = usingPreviewCharts ? LOGS_PREVIEW_WORKOUTS : workouts;
  const showStartWorkoutEmpty =
    workouts.length === 0 && !usingPreviewCharts && !isLoading;
  // Freemium: free users see only their most recent sessions; the rest of their
  // history (and the strength charts) are locked behind Pro.
  const visibleSessions = isPro
    ? workouts
    : workouts.slice(0, FREE_HISTORY_SESSIONS);
  const lockedSessionCount = isPro
    ? 0
    : Math.max(0, workouts.length - FREE_HISTORY_SESSIONS);

  const pendingDeleteTitle = pendingDeleteWorkout
    ? getRoutineDisplayTitle({
        sourceUrl: pendingDeleteWorkout.source_url,
        title: pendingDeleteWorkout.title,
        workoutPlan: pendingDeleteWorkout.workout_plan,
      })
    : "";

  const handleConfirmDeletePastSession = async () => {
    if (!pendingDeleteWorkout || !onDeleteCompletedSession) return;
    const workout = pendingDeleteWorkout;
    try {
      await onDeleteCompletedSession(workout);
      setPendingDeleteWorkout(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Try again.";
      Alert.alert("Couldn't delete", msg);
    }
  };

  return (
    <>
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: scrollBottomPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {onBack ? (
        isModalVariant ? (
          <View style={styles.modalHeaderRow}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onBack}
              style={({ pressed }) => [
                styles.modalHeaderSide,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
            </Pressable>
            <Text style={styles.modalTitle}>Progress</Text>
            {onOpenCoach ? (
              <Pressable
                accessibilityLabel="Talk to Coach"
                accessibilityRole="button"
                hitSlop={10}
                onPress={onOpenCoach}
                style={({ pressed }) => [
                  styles.modalHeaderSide,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons color={theme.colors.primary} name="chatbubbles-outline" size={22} />
              </Pressable>
            ) : (
              <View style={styles.modalHeaderSide} />
            )}
          </View>
        ) : (
          <HubDetailBackNav onBack={onBack} themeMode={themeMode} variant="close" />
        )
      ) : null}

      {isModalVariant ? (
        <ProLock
          locked={!isPro}
          themeMode={themeMode}
          onUnlock={() => promptUpgrade("history")}
          title="Unlock your strength charts"
          subtitle="Go Pro for strength charts and volume trends. See your full training history."
          minHeight={240}
        >
          <StrengthProgressionSection
            completedWorkouts={chartWorkouts}
            themeMode={themeMode}
          />
        </ProLock>
      ) : (
        <>
      <View style={styles.titleBlock}>
        <Text style={styles.eyebrow}>Your History</Text>
        <Text style={styles.title}>Progress</Text>
      </View>

      <View style={styles.progressStack}>
      {onOpenCoach ? (
        <Pressable
          accessibilityLabel="Talk to your coach"
          accessibilityRole="button"
          onPress={onOpenCoach}
          style={({ pressed }) => [
            styles.coachLinkCard,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons color={theme.colors.primary} name="chatbubbles-outline" size={20} />
          <View style={styles.coachLinkCopy}>
            <Text numberOfLines={1} style={styles.coachLinkTitle}>
              Talk to Coach
            </Text>
            <Text numberOfLines={1} style={styles.coachLinkSub}>
              Training advice and chat
            </Text>
          </View>
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
        </Pressable>
      ) : null}

      {activeWorkout ? (
        <View
          style={[
            styles.activeWorkoutCard,
            { borderColor: workoutStateColor, borderWidth: StyleSheet.hairlineWidth },
          ]}
        >
          <View style={styles.activeWorkoutHeader}>
            <View>
              <Text style={[styles.activeWorkoutEyebrow, { color: workoutStateColor }]}>
              {isHubWorkoutPaused ? "Paused workout" : "Active Workout"}
            </Text>
              <Text style={styles.activeWorkoutTitle}>{activeWorkout.title}</Text>
            </View>
          </View>

          <Text style={styles.activeWorkoutBody}>
            {isHubWorkoutPaused ? "Paused for" : "In progress for"}{" "}
            {formatElapsedSeconds(elapsedSeconds)} with{" "}
            {loggedSetCount} of {activeWorkoutSetCount} sets logged.
          </Text>

          <View style={styles.activeWorkoutMetrics}>
            <View style={styles.activeWorkoutMetric}>
              <Text style={styles.activeWorkoutMetricLabel}>Exercises</Text>
              <Text style={styles.activeWorkoutMetricValue}>
                {activeWorkout.exercises.length}
              </Text>
            </View>
            <View style={styles.activeWorkoutMetric}>
              <Text style={styles.activeWorkoutMetricLabel}>Sets Logged</Text>
              <Text style={styles.activeWorkoutMetricValue}>
                {loggedSetCount}/{activeWorkoutSetCount}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={onResumeWorkout}
            style={[
              styles.resumeButton,
              { backgroundColor: workoutStateColor, borderWidth: 0 },
            ]}
          >
            <Ionicons color="#FFFFFF" name="play" size={16} />
            <Text style={[styles.resumeButtonText, { color: "#FFFFFF" }]}>
              Resume Workout
            </Text>
          </Pressable>
        </View>
      ) : null}

      {showStartWorkoutEmpty ? (
        <View style={styles.feedbackCard}>
          <View style={styles.startWorkoutIconWrap}>
            <Ionicons color={theme.colors.primary} name="barbell-outline" size={30} />
          </View>
          <Text style={styles.feedbackTitle}>
            {activeWorkout ? "Finish your first workout" : "Start your first workout"}
          </Text>
          <Text style={styles.feedbackBody}>
            {activeWorkout
              ? "Complete your session and your strength charts, trends, and history will show up here."
              : "Log a session to unlock strength charts, volume trends, and workout history."}
          </Text>
          {activeWorkout ? (
            <Pressable onPress={onResumeWorkout} style={styles.retryButton}>
              <Text style={styles.retryButtonText}>Resume workout</Text>
              <Ionicons color={theme.colors.surface} name="chevron-forward" size={16} />
            </Pressable>
          ) : onStartWorkout ? (
            <Pressable onPress={onStartWorkout} style={styles.retryButton}>
              <Text style={styles.retryButtonText}>Start workout</Text>
              <Ionicons color={theme.colors.surface} name="chevron-forward" size={16} />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <ProLock
          locked={!isPro}
          themeMode={themeMode}
          onUnlock={() => promptUpgrade("history")}
          title="Unlock your strength charts"
          subtitle="Go Pro for strength charts and volume trends. See your full training history."
          minHeight={240}
        >
          <StrengthProgressionSection
            completedWorkouts={chartWorkouts}
            themeMode={themeMode}
          />
        </ProLock>
      )}
      </View>

      {workouts.length > 0 ? (
      <View style={styles.recentSessionsSection}>
        <Text style={styles.pastSessionsLabel}>Past sessions</Text>

        <View style={styles.sessionList}>
            {visibleSessions.map((item) => {
              const displayTitle = getRoutineDisplayTitle({
                sourceUrl: item.source_url,
                title: item.title,
                workoutPlan: item.workout_plan,
              });

              const confirmDeletePastSession = () => {
                if (!onDeleteCompletedSession) return;
                setPendingDeleteWorkout(item);
              };

              const isSchedulingThis = schedulingWorkoutId === item.id;
              const sourcePlatform = getImportSourcePlatform(item.source_url);
              const sourceTag = completedWorkoutSourceLabel(item.source_url);
              const dayShort = completedWorkoutDayShort(item.completed_at);
              const metaLine = [dayShort, sourceTag].filter(Boolean).join(" · ");
              const sessionIconName = getImportSourceIconName(sourcePlatform);
              const sessionIconColor = getImportSourceIconColor(
                sourcePlatform,
                theme.colors.primary,
              );
              const leadExercise = item.exercises[0];
              const exerciseCount = item.exercises.length;
              const previewExercises = item.exercises.slice(0, 3);

              return (
                <View key={item.id} style={styles.sessionCard}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open workout log: ${displayTitle}`}
                    onPress={() => onOpenWorkout(item)}
                    style={({ pressed }) => [
                      styles.sessionMainPressable,
                      pressed && styles.pressed,
                    ]}
                  >
                    {previewExercises.length > 0 ? (
                      <View style={styles.sessionExercisePreview}>
                        {previewExercises.map((exercise, index) => (
                          <ExerciseThumb
                            key={exercise.id}
                            exerciseName={exercise.name}
                            index={index}
                            size="compact"
                            themeMode={themeMode}
                          />
                        ))}
                        {exerciseCount > 3 ? (
                          <View style={styles.sessionExerciseMore}>
                            <Text style={styles.sessionExerciseMoreText}>
                              +{exerciseCount - 3}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : (
                      <View style={styles.sessionIcon}>
                        <Ionicons color={sessionIconColor} name={sessionIconName} size={17} />
                      </View>
                    )}
                    <View style={styles.sessionCopy}>
                      <Text numberOfLines={1} style={styles.sessionTitle}>
                        {displayTitle}
                      </Text>
                      {metaLine ? (
                        <Text style={styles.sessionMeta}>{metaLine}</Text>
                      ) : null}
                      {leadExercise ? (
                        <Text numberOfLines={1} style={styles.sessionExerciseHint}>
                          {exerciseCount}{" "}
                          {exerciseCount === 1 ? "exercise" : "exercises"} ·{" "}
                          {leadExercise.name}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>

                  {onStartFromCompleted ? (
                    <Pressable
                      disabled={!canReplayCompletedSession(item)}
                      onPress={() => onStartFromCompleted(item)}
                      style={({ pressed }) => [
                        styles.startBtn,
                        !canReplayCompletedSession(item) && styles.startBtnMuted,
                        pressed && canReplayCompletedSession(item) && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Start ${displayTitle}`}
                    >
                      <Ionicons color="#fff" name="play" size={11} />
                      <Text style={styles.startBtnText}>Start</Text>
                    </Pressable>
                  ) : null}

                  {onScheduleAgain ? (
                    <Pressable
                      disabled={isSchedulingThis}
                      onPress={() => onScheduleAgain(item)}
                      style={({ pressed }) => [
                        styles.iconCircleBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Schedule ${displayTitle} again`}
                    >
                      {isSchedulingThis ? (
                        <ActivityIndicator color={theme.colors.primary} size="small" />
                      ) : (
                        <Ionicons
                          color={theme.colors.primary}
                          name="calendar-outline"
                          size={15}
                        />
                      )}
                    </Pressable>
                  ) : null}

                  {onDeleteCompletedSession ? (
                    <Pressable
                      disabled={deletingCompletedWorkoutId === item.id}
                      hitSlop={8}
                      onPress={confirmDeletePastSession}
                      style={({ pressed }) => [
                        styles.closeBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${displayTitle}`}
                    >
                      {deletingCompletedWorkoutId === item.id ? (
                        <ActivityIndicator color={theme.colors.textMuted} size="small" />
                      ) : (
                        <Ionicons
                          color={theme.colors.textMuted}
                          name="close"
                          size={16}
                        />
                      )}
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
        </View>

        {lockedSessionCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Unlock your full history with Fitfo Pro"
            onPress={() => promptUpgrade("history")}
            style={({ pressed }) => [
              styles.historyLockCard,
              pressed ? styles.pressed : null,
            ]}
          >
            <View style={styles.historyLockIcon}>
              <Ionicons
                color={theme.colors.primary}
                name="lock-closed"
                size={18}
              />
            </View>
            <View style={styles.coachLinkCopy}>
              <Text numberOfLines={1} style={styles.coachLinkTitle}>
                {lockedSessionCount} more{" "}
                {lockedSessionCount === 1 ? "session" : "sessions"} locked
              </Text>
              <Text numberOfLines={1} style={styles.coachLinkSub}>
                Unlock your full history with Pro
              </Text>
            </View>
            <Ionicons
              color={theme.colors.primary}
              name="chevron-forward"
              size={16}
            />
          </Pressable>
        ) : null}
      </View>
      ) : null}
        </>
      )}
    </ScrollView>

    <DeleteHistoryWorkoutConfirmModal
      isDeleting={
        pendingDeleteWorkout != null &&
        deletingCompletedWorkoutId === pendingDeleteWorkout.id
      }
      onCancel={() => setPendingDeleteWorkout(null)}
      onConfirm={() => {
        void handleConfirmDeletePastSession();
      }}
      themeMode={themeMode}
      visible={pendingDeleteWorkout != null}
      workoutTitle={pendingDeleteTitle}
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
      paddingHorizontal: 20,
      paddingTop: 24,
      gap: 24,
    },
    modalHeaderRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    modalHeaderSide: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 17,
      fontWeight: "800",
      letterSpacing: -0.2,
      textAlign: "center",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    brandRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    brandBadge: {
      width: 18,
      height: 18,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    brandBadgeText: {
      color: theme.colors.surface,
      fontSize: 9,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    brandText: {
      color: theme.colors.primary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    headerIcons: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    avatarShell: {
      width: 24,
      height: 24,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    titleBlock: {
      gap: 4,
      paddingHorizontal: 2,
      marginTop: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      lineHeight: 38,
      letterSpacing: -1.3,
    },
    subtitle: {
      marginTop: 8,
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    progressStack: {
      gap: 8,
    },
    coachLinkCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    historyLockCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: theme.radii.large,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(71, 88, 240, 0.06)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(71, 88, 240, 0.2)",
    },
    historyLockIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.1)",
    },
    coachLinkCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    coachLinkTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
      lineHeight: 19,
    },
    coachLinkSub: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    totalLiftCard: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 14,
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 16,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    totalLiftIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    totalLiftCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    totalLiftLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    totalLiftValue: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
      lineHeight: 32,
    },
    totalLiftCaption: {
      marginTop: 2,
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    analysisCard: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: 12,
      width: "100%",
    },
    activeWorkoutCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 12,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    activeWorkoutHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    activeWorkoutEyebrow: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    activeWorkoutTitle: {
      marginTop: 4,
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
      lineHeight: 28,
    },
    activeWorkoutBody: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 14,
      lineHeight: 21,
    },
    activeWorkoutMetrics: {
      flexDirection: "row",
      gap: 10,
    },
    activeWorkoutMetric: {
      flex: 1,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
      gap: 4,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    activeWorkoutMetricLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    activeWorkoutMetricValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    resumeButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(255, 111, 34, 0.08)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(255, 111, 34, 0.22)",
      paddingVertical: 12,
    },
    resumeButtonText: {
      color: theme.colors.primary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statTile: {
      flex: 1,
      flexBasis: 0,
      minWidth: 0,
      minHeight: 132,
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    statTileIcon: {
      width: 28,
      height: 28,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
    statTileValue: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 30,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
      marginBottom: 4,
    },
    statTileLabel: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statTileCaption: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 2,
    },
    metricPill: {
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    metricPillText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sectionHeader: {
      marginTop: 4,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    recentSessionsSection: {
      gap: 8,
    },
    sectionTitle: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.15,
      textTransform: "uppercase",
      lineHeight: 16,
    },
    feedbackCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 24,
      paddingVertical: 36,
      alignItems: "center",
      gap: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    feedbackTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
      textAlign: "center",
    },
    feedbackBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: -6,
      textAlign: "center",
      maxWidth: 300,
    },
    startWorkoutIconWrap: {
      width: 80,
      height: 80,
      borderRadius: 40,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(255, 111, 34, 0.22)",
      marginBottom: 4,
    },
    retryButton: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 28,
      paddingVertical: 15,
    },
    retryButtonText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sessionList: {
      gap: 12,
    },
    pastSessionsLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
      marginBottom: 6
    },
    sessionCard: {
      flexDirection: "row",
      alignItems: "center",
      borderRadius: theme.radii.small,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    sessionMainPressable: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    sessionIcon: {
      width: 40,
      height: 40,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor: theme.mode === "dark"
        ? "rgba(255, 111, 34, 0.12)"
        : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.mode === "dark"
        ? "rgba(255, 111, 34, 0.22)"
        : theme.colors.borderSoft,
    },
    sessionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    sessionExercisePreview: {
      alignItems: "center",
      flexDirection: "row",
      flexShrink: 0,
      gap: 4,
    },
    sessionExerciseMore: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    sessionExerciseMoreText: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 11,
      fontWeight: "700",
    },
    sessionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
      lineHeight: 19,
    },
    sessionMeta: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
      lineHeight: 15,
    },
    sessionExerciseHint: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 11,
      lineHeight: 14,
    },
    startBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      flexShrink: 0,
      shadowColor: theme.colors.primary,
      shadowOpacity: 0.35,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    startBtnMuted: { opacity: 0.45 },
    startBtnText: {
      color: "#fff",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    iconCircleBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.primary,
      flexShrink: 0,
    },
    closeBtn: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    pressed: { opacity: 0.72 },
  });
