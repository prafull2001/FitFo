import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import {
  canReplayCompletedSession,
  getCompletedWorkoutVolume,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import {
  getImportSourceIconColor,
  getImportSourceIconName,
  getImportSourcePlatform,
  getImportSourceShortLabel,
} from "../lib/importSource";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { StrengthProgressionSection } from "./ProgressChartsScreen";
import { getTheme, type ThemeMode } from "../theme";
import type { ActiveSessionPreview, CompletedWorkoutRecord } from "../types";

interface LogsScreenProps {
  activeWorkout: ActiveSessionPreview | null;
  error: string | null;
  isLoading: boolean;
  onOpenWorkout: (workout: CompletedWorkoutRecord) => void;
  onResumeWorkout: () => void;
  onRetry: () => void;
  onScheduleAgain?: (workout: CompletedWorkoutRecord) => void;
  /** Quick-start practice from hub log row (does not navigate to summary first). */
  onStartFromCompleted?: (workout: CompletedWorkoutRecord) => void;
  schedulingWorkoutId?: string | null;
  /** Permanently remove a logged session after confirmation. */
  onDeleteCompletedSession?: (workout: CompletedWorkoutRecord) => Promise<void>;
  /** Row id matching an in-flight delete (shows spinner instead of trash). */
  deletingCompletedWorkoutId?: string | null;
  workouts: CompletedWorkoutRecord[];
  themeMode?: ThemeMode;
}

function completedWorkoutSourceLabel(
  url: string | null | undefined,
): string | null {
  return getImportSourceShortLabel(getImportSourcePlatform(url));
}

function formatElapsed(startedAt: number, nowTick: number) {
  const elapsedSeconds = Math.max(0, Math.floor((nowTick - startedAt) / 1000));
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

interface WeeklyVolumeBucket {
  detailLabel: string;
  isCurrent: boolean;
  key: string;
  label: string;
  sessionCount: number;
  volume: number;
}

const WEEKLY_VOLUME_WEEKS = 3;
const WEEKLY_VOLUME_TRACK_HEIGHT = 104;
const WEEKLY_VOLUME_BASELINE_HEIGHT = 4;

function formatLocalDateKey(date: Date) {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function startOfLocalWeek(date: Date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const day = start.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diff);
  return start;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function formatWeekLabel(date: Date) {
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "numeric",
  });
}

function formatWeekDetailLabel(date: Date) {
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function formatVolume(value: number) {
  return Math.round(value).toLocaleString();
}

function formatCompactVolume(value: number) {
  const rounded = Math.round(value);
  if (rounded >= 1_000_000) {
    const millions = rounded / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (rounded >= 1_000) {
    const thousands = rounded / 1_000;
    return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return `${rounded}`;
}

function buildWeeklyVolumeBuckets(
  workouts: CompletedWorkoutRecord[],
  activeWorkout: ActiveSessionPreview | null,
  now = new Date(),
): WeeklyVolumeBucket[] {
  const currentWeekStart = startOfLocalWeek(now);
  const currentWeekKey = formatLocalDateKey(currentWeekStart);
  const weeks = Array.from({ length: WEEKLY_VOLUME_WEEKS }, (_, index) => {
    return addDays(currentWeekStart, (index - WEEKLY_VOLUME_WEEKS + 1) * 7);
  });
  const volumeByWeek = new Map<string, number>(
    weeks.map((weekStart): [string, number] => [
      formatLocalDateKey(weekStart),
      0,
    ]),
  );
  const sessionsByWeek = new Map<string, number>(
    weeks.map((weekStart): [string, number] => [
      formatLocalDateKey(weekStart),
      0,
    ]),
  );

  const addVolume = (completedAt: Date, volume: number) => {
    if (Number.isNaN(completedAt.getTime()) || volume <= 0) {
      return;
    }
    const key = formatLocalDateKey(startOfLocalWeek(completedAt));
    if (!volumeByWeek.has(key)) {
      return;
    }
    volumeByWeek.set(key, (volumeByWeek.get(key) ?? 0) + volume);
  };

  const addSession = (completedAt: Date) => {
    if (Number.isNaN(completedAt.getTime())) {
      return;
    }
    const key = formatLocalDateKey(startOfLocalWeek(completedAt));
    if (!sessionsByWeek.has(key)) {
      return;
    }
    sessionsByWeek.set(key, (sessionsByWeek.get(key) ?? 0) + 1);
  };

  for (const workout of workouts) {
    const completedAt = new Date(workout.completed_at);
    addSession(completedAt);
    addVolume(completedAt, getCompletedWorkoutVolume(workout.exercises));
  }

  if (activeWorkout) {
    addVolume(
      new Date(activeWorkout.startedAt),
      getCompletedWorkoutVolume(activeWorkout.exercises),
    );
  }

  return weeks.map((weekStart) => {
    const key = formatLocalDateKey(weekStart);
    const isCurrent = key === currentWeekKey;
    return {
      detailLabel: isCurrent
        ? "This week"
        : `Week of ${formatWeekDetailLabel(weekStart)}`,
      isCurrent,
      key,
      label: isCurrent ? "This" : formatWeekLabel(weekStart),
      sessionCount: sessionsByWeek.get(key) ?? 0,
      volume: Math.round(volumeByWeek.get(key) ?? 0),
    };
  });
}

export function LogsScreen({
  activeWorkout,
  deletingCompletedWorkoutId = null,
  error,
  isLoading,
  onDeleteCompletedSession,
  onOpenWorkout,
  onResumeWorkout,
  onRetry,
  onScheduleAgain,
  onStartFromCompleted,
  schedulingWorkoutId = null,
  workouts,
  themeMode = "light",
}: LogsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [selectedWeeklyVolumeKey, setSelectedWeeklyVolumeKey] = useState<string | null>(
    null,
  );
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

    if (activeWorkout.hubTimerFrozenWallMs != null) {
      return;
    }

    const intervalId = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => clearInterval(intervalId);
  }, [activeWorkout]);

  useEffect(() => {
    const frozenAt = activeWorkout?.hubTimerFrozenWallMs;
    if (!activeWorkout || frozenAt == null) {
      return;
    }

    const sync = Math.min(frozenAt, Date.now());
    setNowTick(sync);
    return undefined;
  }, [activeWorkout, activeWorkout?.hubTimerFrozenWallMs]);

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

  const elapsedNowMs =
    activeWorkout?.hubTimerFrozenWallMs ?? nowTick;
  const isHubWorkoutPaused = activeWorkout?.hubTimerFrozenWallMs != null;

  const weeklyVolumeBuckets = useMemo(
    () => buildWeeklyVolumeBuckets(workouts, activeWorkout),
    [workouts, activeWorkout],
  );
  const currentWeekIndex = weeklyVolumeBuckets.findIndex((bucket) => bucket.isCurrent);
  const currentWeekBucket =
    currentWeekIndex >= 0
      ? weeklyVolumeBuckets[currentWeekIndex]
      : weeklyVolumeBuckets[Math.floor(weeklyVolumeBuckets.length / 2)] ?? null;
  const selectedWeeklyVolumeIndex = weeklyVolumeBuckets.findIndex(
    (bucket) => bucket.key === selectedWeeklyVolumeKey,
  );
  const effectiveSelectedWeeklyVolumeIndex =
    selectedWeeklyVolumeIndex >= 0 ? selectedWeeklyVolumeIndex : currentWeekIndex;
  const selectedWeeklyVolumeBucket =
    effectiveSelectedWeeklyVolumeIndex >= 0
      ? weeklyVolumeBuckets[effectiveSelectedWeeklyVolumeIndex]
      : currentWeekBucket;
  const selectedWeeklyVolume =
    selectedWeeklyVolumeBucket?.volume ?? 0;
  const previousSelectedWeekVolume =
    effectiveSelectedWeeklyVolumeIndex > 0
      ? weeklyVolumeBuckets[effectiveSelectedWeeklyVolumeIndex - 1]?.volume ?? 0
      : 0;
  const maxWeeklyVolume = Math.max(
    ...weeklyVolumeBuckets.map((bucket) => bucket.volume),
    1,
  );
  const hasAnyWeeklyVolume = weeklyVolumeBuckets.some((bucket) => bucket.volume > 0);
  const totalWeeklySessions = weeklyVolumeBuckets.reduce(
    (sum, bucket) => sum + bucket.sessionCount,
    0,
  );
  const weeklyDelta = selectedWeeklyVolume - previousSelectedWeekVolume;
  let weeklyVolumePillText =
    selectedWeeklyVolumeBucket?.detailLabel ?? "This week";
  if (selectedWeeklyVolumeBucket?.isCurrent) {
    if (previousSelectedWeekVolume > 0) {
      weeklyVolumePillText = `${weeklyDelta >= 0 ? "+" : "-"}${formatCompactVolume(
        Math.abs(weeklyDelta),
      )} lb vs last week`;
    } else if (selectedWeeklyVolume > 0) {
      weeklyVolumePillText = "First logged week";
    } else {
      weeklyVolumePillText = "No volume this week";
    }
  }

  useEffect(() => {
    if (!currentWeekBucket) {
      return;
    }
    setSelectedWeeklyVolumeKey((currentKey) => {
      if (currentKey && weeklyVolumeBuckets.some((bucket) => bucket.key === currentKey)) {
        return currentKey;
      }
      return currentWeekBucket.key;
    });
  }, [currentWeekBucket, weeklyVolumeBuckets]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      

      <View style={styles.titleBlock}>
        <Text style={styles.eyebrow}>History</Text>
        <View style={styles.titleRow}>
          <Text style={styles.title}>
            Your <Text style={styles.titleAccent}>logs.</Text>
          </Text>
        </View>
      </View>

      {activeWorkout ? (
        <View style={styles.activeWorkoutCard}>
          <View style={styles.activeWorkoutHeader}>
            <View>
              <Text style={styles.activeWorkoutEyebrow}>
              {isHubWorkoutPaused ? "Paused workout" : "Active Workout"}
            </Text>
              <Text style={styles.activeWorkoutTitle}>{activeWorkout.title}</Text>
            </View>
          </View>

          <Text style={styles.activeWorkoutBody}>
            {isHubWorkoutPaused ? "Paused for" : "In progress for"}{" "}
            {formatElapsed(activeWorkout.startedAt, elapsedNowMs)} with{" "}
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

          <Pressable onPress={onResumeWorkout} style={styles.resumeButton}>
            <Ionicons color={theme.colors.surface} name="play" size={16} />
            <Text style={styles.resumeButtonText}>Resume Workout</Text>
          </Pressable>
        </View>
      ) : null}

      {!isLoading && !error ? (
        <View style={styles.weeklyVolumeCard}>
          <View style={styles.weeklyVolumeHeader}>
            <View style={styles.weeklyVolumeCopy}>
              <Text style={styles.weeklyVolumeEyebrow}>Weekly volume</Text>
              <View style={styles.weeklyVolumeValueRow}>
                <Text
                  adjustsFontSizeToFit
                  minimumFontScale={0.64}
                  numberOfLines={1}
                  style={styles.weeklyVolumeValue}
                >
                  {formatVolume(selectedWeeklyVolume)}
                </Text>
                <Text style={styles.weeklyVolumeUnit}>lb</Text>
              </View>
            </View>
            <View style={styles.weeklyVolumePill}>
              <Text style={styles.weeklyVolumePillText}>{weeklyVolumePillText}</Text>
            </View>
          </View>

          <View style={styles.weeklyVolumeChartSection}>
            <View style={styles.weeklyVolumeChart}>
            {weeklyVolumeBuckets.map((bucket) => {
              const isSelected = bucket.key === selectedWeeklyVolumeBucket?.key;
              const hasVolume = bucket.volume > 0;
              const barHeight = hasVolume
                ? Math.max(
                    6,
                    (bucket.volume / maxWeeklyVolume) * WEEKLY_VOLUME_TRACK_HEIGHT,
                  )
                : WEEKLY_VOLUME_BASELINE_HEIGHT;
              const columnVolumeLabel = hasVolume
                ? formatCompactVolume(bucket.volume)
                : "0";
              const columnSessionHint =
                !hasVolume && bucket.sessionCount > 0
                  ? `${bucket.sessionCount} session${bucket.sessionCount === 1 ? "" : "s"}`
                  : null;
              return (
                <Pressable
                  accessibilityLabel={`${bucket.detailLabel}: ${formatVolume(
                    bucket.volume,
                  )} pounds lifted${
                    columnSessionHint ? `, ${columnSessionHint}` : ""
                  }`}
                  accessibilityRole="button"
                  hitSlop={6}
                  key={bucket.key}
                  onPress={() => setSelectedWeeklyVolumeKey(bucket.key)}
                  style={styles.weeklyVolumeColumn}
                >
                  <View
                    style={[
                      styles.weeklyVolumeBarTrack,
                      bucket.isCurrent ? styles.weeklyVolumeBarTrackCurrent : null,
                      isSelected ? styles.weeklyVolumeBarTrackSelected : null,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.weeklyVolumeBarValue,
                        isSelected ? styles.weeklyVolumeBarValueSelected : null,
                        hasVolume ? null : styles.weeklyVolumeBarValueEmpty,
                      ]}
                    >
                      {columnVolumeLabel}
                    </Text>
                    <View
                      style={[
                        hasVolume ? styles.weeklyVolumeBar : styles.weeklyVolumeBarBaseline,
                        isSelected && hasVolume
                          ? styles.weeklyVolumeBarSelected
                          : null,
                        isSelected && !hasVolume
                          ? styles.weeklyVolumeBarBaselineSelected
                          : null,
                        { height: barHeight },
                      ]}
                    />
                  </View>
                  {columnSessionHint ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.weeklyVolumeSessionHint,
                        isSelected ? styles.weeklyVolumeSessionHintSelected : null,
                      ]}
                    >
                      {columnSessionHint}
                    </Text>
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.weeklyVolumeLabel,
                      bucket.isCurrent ? styles.weeklyVolumeLabelCurrent : null,
                      isSelected ? styles.weeklyVolumeLabelSelected : null,
                    ]}
                  >
                    {bucket.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {!hasAnyWeeklyVolume ? (
            <Text style={styles.weeklyVolumeEmptyHint}>
              {totalWeeklySessions > 0
                ? "Log weight and reps on completed sets to track volume here."
                : "Finish workouts with logged weight and reps to fill in these bars."}
            </Text>
          ) : null}
          </View>
        </View>
      ) : null}

      <StrengthProgressionSection
        completedWorkouts={workouts}
        themeMode={themeMode}
      />

      <View style={styles.recentSessionsSection}>
        <Text style={styles.pastSessionsLabel}>Past sessions</Text>

        {isLoading ? (
          <View style={styles.feedbackCard}>
            <ActivityIndicator color={theme.colors.primary} size="small" />
            <Text style={styles.feedbackTitle}>Loading workout history</Text>
            <Text style={styles.feedbackBody}>
              Syncing completed workouts from your Fitfo account.
            </Text>
          </View>
        ) : error ? (
          <View style={styles.feedbackCard}>
            <Ionicons color={theme.colors.error} name="alert-circle-outline" size={20} />
            <Text style={styles.feedbackTitle}>Couldn&apos;t load workout history</Text>
            <Text style={styles.feedbackBody}>{error}</Text>
            <Pressable onPress={onRetry} style={styles.retryButton}>
              <Text style={styles.retryButtonText}>Try Again</Text>
            </Pressable>
          </View>
        ) : workouts.length > 0 ? (
          <View style={styles.sessionList}>
            {workouts.map((item) => {
              const displayTitle = getRoutineDisplayTitle({
                sourceUrl: item.source_url,
                title: item.title,
                workoutPlan: item.workout_plan,
              });

              const confirmDeletePastSession = () => {
                if (!onDeleteCompletedSession) return;
                Alert.alert(
                  "Delete this workout?",
                  `Remove "${displayTitle}" from your history. This cannot be undone.`,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => {
                        void (async () => {
                          try {
                            await onDeleteCompletedSession(item);
                          } catch (err) {
                            const msg =
                              err instanceof Error ? err.message : "Try again.";
                            Alert.alert("Couldn't delete", msg);
                          }
                        })();
                      },
                    },
                  ],
                );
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

              return (
                <Pressable
                  key={item.id}
                  onPress={() => onOpenWorkout(item)}
                  style={styles.sessionCard}
                >
                  {/* Icon */}
                  <View style={styles.sessionIcon}>
                    <Ionicons color={sessionIconColor} name={sessionIconName} size={17} />
                  </View>

                  {/* Title + date */}
                  <View style={styles.sessionCopy}>
                    <Text numberOfLines={1} style={styles.sessionTitle}>{displayTitle}</Text>
                    {metaLine ? <Text style={styles.sessionMeta}>{metaLine}</Text> : null}
                  </View>

                  {/* Start */}
                  {onStartFromCompleted ? (
                    <Pressable
                      disabled={!canReplayCompletedSession(item)}
                      onPress={(e) => { e.stopPropagation?.(); onStartFromCompleted(item); }}
                      style={({ pressed }) => [
                        styles.startBtn,
                        !canReplayCompletedSession(item) && styles.startBtnMuted,
                        pressed && canReplayCompletedSession(item) && styles.pressed,
                      ]}
                    >
                      <Ionicons color="#fff" name="play" size={11} />
                      <Text style={styles.startBtnText}>Start</Text>
                    </Pressable>
                  ) : null}

                  {/* Schedule */}
                  {onScheduleAgain ? (
                    <Pressable
                      disabled={isSchedulingThis}
                      onPress={(e) => { e.stopPropagation?.(); onScheduleAgain(item); }}
                      style={({ pressed }) => [styles.iconCircleBtn, pressed && styles.pressed]}
                    >
                      {isSchedulingThis
                        ? <ActivityIndicator color={theme.colors.primary} size="small" />
                        : <Ionicons color={theme.colors.primary} name="calendar-outline" size={15} />}
                    </Pressable>
                  ) : null}

                  {/* Delete */}
                  {onDeleteCompletedSession ? (
                    <Pressable
                      disabled={deletingCompletedWorkoutId === item.id}
                      hitSlop={8}
                      onPress={(e) => { e.stopPropagation?.(); confirmDeletePastSession(); }}
                      style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                    >
                      {deletingCompletedWorkoutId === item.id
                        ? <ActivityIndicator color={theme.colors.textMuted} size="small" />
                        : <Ionicons color={theme.colors.textMuted} name="close" size={16} />}
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={styles.feedbackCard}>
            <Ionicons color={theme.colors.primary} name="receipt-outline" size={20} />
            <Text style={styles.feedbackTitle}>No workout logs yet</Text>
            <Text style={styles.feedbackBody}>
              Finish a workout and it will show up here with a full summary you can reopen later.
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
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
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 38,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      lineHeight: 42,
      letterSpacing: -1.4,
    },
    titleAccent: {
      color: theme.colors.primary,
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
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(255, 111, 34, 0.12)",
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
      backgroundColor: theme.colors.primary,
      padding: 18,
      gap: 12,
      ...theme.shadows.primary,
    },
    activeWorkoutHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    activeWorkoutEyebrow: {
      color: theme.colors.primarySoftText,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    activeWorkoutTitle: {
      marginTop: 4,
      color: theme.colors.surface,
      fontSize: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    activeWorkoutBody: {
      color: theme.colors.surface,
      fontFamily: "satoshi",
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
      backgroundColor: "rgba(255, 255, 255, 0.14)",
      padding: 12,
      gap: 4,
    },
    activeWorkoutMetricLabel: {
      color: theme.colors.primarySoftText,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    activeWorkoutMetricValue: {
      color: theme.colors.surface,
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
      backgroundColor: "rgba(255, 255, 255, 0.16)",
      paddingVertical: 12,
    },
    resumeButtonText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    weeklyVolumeCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    weeklyVolumeHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    weeklyVolumeCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    weeklyVolumeEyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    weeklyVolumeValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 5,
      minWidth: 0,
      paddingTop: 2,
    },
    weeklyVolumeValue: {
      flexShrink: 1,
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 42,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.7,
    },
    weeklyVolumeUnit: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      marginBottom: 6,
    },
    weeklyVolumePill: {
      maxWidth: 142,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 7,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(49, 196, 141, 0.14)"
          : "rgba(44, 182, 125, 0.12)",
    },
    weeklyVolumePillText: {
      color: theme.mode === "dark" ? "#A8E8CC" : "#16835A",
      fontSize: 10,
      lineHeight: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    weeklyVolumeChartSection: {
      gap: 4,
    },
    weeklyVolumeChart: {
      height: 132,
      flexDirection: "row",
      alignItems: "stretch",
      justifyContent: "space-between",
      gap: 14,
    },
    weeklyVolumeColumn: {
      flex: 1,
      minWidth: 0,
      alignItems: "center",
      gap: 4,
    },
    weeklyVolumeBarTrack: {
      height: WEEKLY_VOLUME_TRACK_HEIGHT,
      width: "100%",
      borderRadius: 12,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : "rgba(22, 40, 103, 0.06)",
      borderWidth: 0.5,
      borderColor: "transparent",
      justifyContent: "flex-end",
      overflow: "hidden",
      paddingHorizontal: 6,
      paddingTop: 8,
      paddingBottom: 0,
    },
    weeklyVolumeBarTrackCurrent: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.26)"
          : "rgba(255, 111, 34, 0.22)",
    },
    weeklyVolumeBarTrackSelected: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(49, 196, 141, 0.52)"
          : "rgba(44, 182, 125, 0.46)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(49, 196, 141, 0.09)"
          : "rgba(44, 182, 125, 0.08)",
    },
    weeklyVolumeBar: {
      width: "100%",
      borderTopLeftRadius: 12,
      borderTopRightRadius: 12,
      backgroundColor: theme.colors.primary,
    },
    weeklyVolumeBarBaseline: {
      width: "100%",
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(22, 40, 103, 0.14)",
    },
    weeklyVolumeBarBaselineSelected: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(49, 196, 141, 0.42)"
          : "rgba(44, 182, 125, 0.36)",
    },
    weeklyVolumeBarSelected: {
      backgroundColor: theme.mode === "dark" ? "#31C48D" : "#2CB67D",
    },
    weeklyVolumeBarValue: {
      color: theme.colors.textPrimary,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
      marginBottom: 6,
    },
    weeklyVolumeBarValueEmpty: {
      color: theme.colors.textMuted,
    },
    weeklyVolumeBarValueSelected: {
      color: theme.mode === "dark" ? "#A8E8CC" : "#16835A",
    },
    weeklyVolumeSessionHint: {
      color: theme.colors.textMuted,
      fontSize: 8,
      lineHeight: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    weeklyVolumeSessionHintSelected: {
      color: theme.mode === "dark" ? "#A8E8CC" : "#16835A",
    },
    weeklyVolumeEmptyHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      marginTop: -4,
    },
    weeklyVolumeLabel: {
      color: theme.colors.textMuted,
      fontSize: 9,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    weeklyVolumeLabelCurrent: {
      color: theme.colors.primary,
    },
    weeklyVolumeLabelSelected: {
      color: theme.mode === "dark" ? "#A8E8CC" : "#16835A",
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
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(255, 111, 34, 0.12)",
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
      color: theme.colors.primary,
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
      padding: 24,
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    feedbackTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    feedbackBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
    },
    retryButton: {
      marginTop: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    retryButtonText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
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
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    sessionIcon: {
      width: 40,
      height: 40,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor: theme.mode === "dark"
        ? "rgba(255, 111, 34, 0.12)"
        : theme.colors.surfaceMuted,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: "rgba(255, 111, 34, 0.22)",
    },
    sessionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 1,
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
      shadowOpacity: 0.4,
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
