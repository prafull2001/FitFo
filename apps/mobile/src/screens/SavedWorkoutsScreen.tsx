import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Alert,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { getActiveSessionSetCounts } from "../lib/activeSessionStorage";
import { getWorkoutImage } from "../lib/workoutImages";

import {
  BRAND_ORANGE,
  FeedbackCard,
  WorkoutCard,
  getBrandAccent,
} from "../components/WorkoutCard";
import { WorkoutOptionsSheet } from "../components/workout/WorkoutOptionsSheet";
import { formatClock } from "../components/workout/workoutUtils";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import {
  isRestDayWorkout,
  shouldShowLogRestDayButton,
} from "../lib/restDayWorkout";
import { getStreakDays } from "../lib/stats";
import {
  fetchClientDailyDashboard,
  getClientNutrition,
  type ClientDailyDashboard,
} from "../lib/api";
import { isCardioCompletedWorkout } from "../lib/cardio/cardioCompletedWorkout";
import { isCardioSessionLoggedOnDate } from "../lib/coachingCardio";
import { NotificationBellButton } from "../components/NotificationBellButton";
import { HubMessageCoachBanner } from "../components/coachhub/HubMessageCoachBanner";
import { PublicLiveBanner } from "../components/coachhub/PublicLiveBanner";
import { DEFAULT_SCHEDULE_TIME_MINUTES, formatScheduleTimeMinutes } from "../lib/scheduleTime";
import { scheduledWorkoutToTimestamp } from "../lib/stats";
import { useHubHeaderLayout, useTabBarScrollPadding } from "../lib/tabBarLayout";
import {
  getHubSuggestionDismissedForDay,
  setHubSuggestionDismissedForDay,
} from "../lib/hubSuggestionStorage";
import { MONTH_LABELS_LONG } from "../lib/workoutCalendarDates";
import { coachingCardBorder } from "../components/coaching/coachingTabStyles";
import { getTheme, type ThemeMode } from "../theme";
import type {
  ActiveSessionPreview,
  ClientNutrition,
  CoachingClientMe,
  CompletedWorkoutRecord,
  SavedRoutinePreview,
} from "../types";
import { getWorkoutEventContextFromRoutine } from "../lib/activationAnalytics";
import type { WorkoutEventContext } from "../lib/activationAnalytics";
import {
  recommendTodayWorkoutFocus,
  TODAY_WORKOUT_FOCUSES,
} from "../lib/generateTodayWorkout";
import {
  generateQuickStartWorkout,
  summarizeQuickStartWorkout,
  type GeneratedQuickStartWorkout,
  type QuickStartWorkoutType,
} from "../lib/quickStart/workoutGenerator";
import {
  isSwimProgram,
  resolveSwimSessionForDate,
  swimDistanceLabel,
  swimSessionSubtitle,
} from "../lib/swimProgram";

interface SavedWorkoutsScreenProps {
  activeWorkout?: ActiveSessionPreview | null;
  completedWorkouts: CompletedWorkoutRecord[];
  completedWorkoutsError: string | null;
  completedWorkoutsLoading: boolean;
  importedWorkouts: SavedRoutinePreview[];
  hasCustomProgram?: boolean;
  isScheduleLoading: boolean;
  onAddWorkout: () => void;
  onBuildCustomProgram: () => void;
  /** Opens the Progress (history + charts) screen, relocated out of the tab bar. */
  onOpenProgress?: () => void;
  /** Opens coach chat / coaching hub from the bottom Menu. */
  onOpenCoach?: () => void;
  /** Opens the free FitFo community. */
  onOpenCommunity?: () => void;
  communityUnreadCount?: number;
  /** Opens the Recovery map screen, relocated out of the tab bar. */
  onOpenRecovery?: () => void;
  /** Opens Fuel / nutrition logging (FitFo Pro or coaching). */
  onOpenNutrition?: () => void;
  /** Show a notification bubble on the matching hub quick-action icon. */
  savedHasNotif?: boolean;
  progressHasNotif?: boolean;
  recoveryHasNotif?: boolean;
  onOpenNotifications?: () => void;
  notificationUnreadCount?: number;
  onOpenCompletedSession: (workout: CompletedWorkoutRecord) => void;
  onOpenSavedList: () => void;
  /** Opens the schedule workout modal (optionally pre-filled for a calendar day). */
  onOpenScheduleWorkout: (scheduledFor?: string) => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onPullToRefresh?: () => void | Promise<void>;
  onRemoveWorkout: (savedWorkoutId: string) => void;
  onResumeWorkout: () => void;
  /** Logs a rest day to keep an active streak without counting as a workout. */
  onLogRestDay?: () => Promise<void>;
  /** Cancels the in-progress session without saving it to history. */
  onDiscardWorkout?: () => void;
  /** Opens the active workout finish flow. */
  onEndWorkout?: () => void;
  /** Replace the in-progress session with a saved workout. */
  onSwapWorkout?: (routine: SavedRoutinePreview) => void;
  /** Replace the in-progress session with a generated quick-start workout. */
  onSwapQuickStart?: (workout: GeneratedQuickStartWorkout) => void;
  /** Start a generated quick-start workout (no active session). */
  onStartQuickStart?: (workout: GeneratedQuickStartWorkout) => void;
  onRetry: () => void;
  onScheduleWorkout: (routine: SavedRoutinePreview) => void;
  onRescheduleScheduledWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine?: SavedRoutinePreview) => void;
  /** Starts a generated quick workout when nothing is scheduled for today. */
  onStartQuickWorkout?: () => void;
  /** One-tap start for the first-workout row — goes straight into the session, no preview. */
  onQuickStartWorkout?: (routine: SavedRoutinePreview) => void;
  onUnschedule: (scheduledWorkoutId: string) => void;
  onWorkoutCardViewed?: (workout: WorkoutEventContext) => void;
  scheduledError: string | null;
  scheduledWorkouts: SavedRoutinePreview[];
  onSavedWorkoutsCardMeasured?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  /** When true, re-measures the Saved Workouts bento for hub tour (layout already ran before the step existed). */
  tourSpotlightsSavedWorkoutsCard?: boolean;
  themeMode?: ThemeMode;
  /** Coach display name when today's workout is from their program. */
  assignedByCoachName?: string | null;
  accessToken?: string | null;
  /** Opens the streak leaderboard subpage. */
  onOpenLeaderboard?: () => void;
  /** Opens app settings. */
  onOpenSettings?: () => void;
  userId?: string | null;
  /** Opens the app-level public live viewer (same banner as Coaching tab). */
  onOpenPublicLives?: () => void;
  /** Opens direct coach chat from the hub (unread preview pops when set). */
  messageCoach?: {
    coachName: string;
    coachPhotoUrl?: string | null;
    preview?: string | null;
    /** Coach has an active livestream — banner becomes a join CTA. */
    isLive?: boolean;
    onPress: () => void;
  } | null;
  /** Existing coaching-plan data used to make today's prescribed work the Home focus. */
  coachingMe?: CoachingClientMe | null;
  coachingCoachId?: string | null;
  coachingHomeActive?: boolean;
  dailyCheckinRefreshKey?: number;
  onOpenCoachingSection?: (section: "today" | "plan" | "fuel") => void;
  onOpenDailyCheckin?: () => void;
  onOpenCardio?: () => void;
}

const HUB_ORANGE_GRADIENT = ["#FF9A55", "#FF6F22", "#E05612"] as const;
const HUB_BLUE_GRADIENT = ["#7B86FF", "#4758F0", "#3A48D6"] as const;
/** Completed = deeper brand shade so it’s distinct from the bright Start CTA. */
const HUB_COMPLETED_ORANGE_GRADIENT = ["#E05612", "#B8440E", "#8B340C"] as const;
const HUB_COMPLETED_BLUE_GRADIENT = ["#3A48D6", "#2E3AB8", "#24308F"] as const;
const HUB_ORANGE_LEDGE = "#B8440E";
const HUB_BLUE_LEDGE = "#2E3AB8";
const HUB_COMPLETED_ORANGE_LEDGE = "#6E3010";
const HUB_COMPLETED_BLUE_LEDGE = "#1C2670";

function hubGradientColors(
  theme: ReturnType<typeof getTheme>,
  variant: "default" | "completed" = "default",
): readonly [string, string, string] {
  if (variant === "completed") {
    return theme.mode === "dark"
      ? HUB_COMPLETED_ORANGE_GRADIENT
      : HUB_COMPLETED_BLUE_GRADIENT;
  }
  return theme.mode === "dark" ? HUB_ORANGE_GRADIENT : HUB_BLUE_GRADIENT;
}

function hubLedgeColor(
  theme: ReturnType<typeof getTheme>,
  variant: "default" | "completed" = "default",
): string {
  if (variant === "completed") {
    return theme.mode === "dark"
      ? HUB_COMPLETED_ORANGE_LEDGE
      : HUB_COMPLETED_BLUE_LEDGE;
  }
  return theme.mode === "dark" ? HUB_ORANGE_LEDGE : HUB_BLUE_LEDGE;
}

function isCoachingProgramWorkout(routine: SavedRoutinePreview): boolean {
  const meta = `${routine.metaLeft} ${routine.metaRight}`;
  return /week\s+\d+/i.test(meta);
}

function ResumeWorkoutRow({
  activeWorkout,
  onDiscardWorkout,
  onEndWorkout,
  onPress,
  onSwapQuickStart,
  onSwapWorkout,
  recommendedQuickStart,
  savedWorkouts,
  scheduledWorkouts,
  theme,
  userId = null,
}: {
  activeWorkout: ActiveSessionPreview;
  onDiscardWorkout?: () => void;
  onEndWorkout?: () => void;
  onPress: () => void;
  onSwapQuickStart?: (workout: GeneratedQuickStartWorkout) => void;
  onSwapWorkout?: (routine: SavedRoutinePreview) => void;
  recommendedQuickStart?: QuickStartWorkoutType;
  savedWorkouts: SavedRoutinePreview[];
  scheduledWorkouts: SavedRoutinePreview[];
  theme: ReturnType<typeof getTheme>;
  userId?: string | null;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const isDark = theme.mode === "dark";
  const [optionsVisible, setOptionsVisible] = useState(false);

  const { total: totalSets, logged: loggedSets } = getActiveSessionSetCounts(
    activeWorkout.exercises,
  );
  const progressRatio = totalSets > 0 ? loggedSets / totalSets : 0;

  return (
    <>
      <View style={styles.resumeWorkoutShell}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Resume current workout"
          onPress={onPress}
          style={({ pressed }) => [
            styles.resumeWorkoutCard,
            isDark
              ? {
                  borderColor: accent,
                  backgroundColor: "#1C1410",
                }
              : {
                  borderColor: accent,
                  backgroundColor: theme.colors.primarySoftText,
                },
            pressed ? styles.resumeWorkoutCardPressed : null,
          ]}
        >
          <View style={styles.resumeWorkoutBody}>
            <View style={styles.resumeWorkoutIconWrap}>
              <Ionicons
                color={isDark ? "#150803" : "#FFFFFF"}
                name="play"
                size={18}
              />
            </View>
            <View style={styles.resumeWorkoutCopy}>
              <Text style={styles.resumeWorkoutEyebrow}>In progress</Text>
              <Text numberOfLines={1} style={styles.resumeWorkoutTitle}>
                {activeWorkout.title}
              </Text>
              <Text numberOfLines={1} style={styles.resumeWorkoutMeta} translate={false}>
                {loggedSets}/{totalSets} sets logged
              </Text>
              <View
                style={[
                  styles.resumeWorkoutProgressTrack,
                  {
                    backgroundColor: isDark
                      ? "rgba(255, 111, 34, 0.28)"
                      : "rgba(71, 88, 240, 0.16)",
                  },
                ]}
              >
                <View
                  style={[
                    styles.resumeWorkoutProgressFill,
                    {
                      backgroundColor: accent,
                      width: `${Math.max(progressRatio * 100, progressRatio > 0 ? 8 : 0)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          </View>
          <Ionicons
            color={accent}
            name="chevron-forward"
            size={18}
            style={styles.resumeWorkoutChevron}
          />
        </Pressable>
        <Pressable
          accessibilityLabel="Workout options"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => setOptionsVisible(true)}
          style={({ pressed }) => [
            styles.resumeWorkoutMenuButton,
            pressed ? styles.resumeWorkoutMenuButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.textMuted} name="ellipsis-horizontal" size={18} />
        </Pressable>
      </View>

      <WorkoutOptionsSheet
        onClose={() => setOptionsVisible(false)}
        onDiscard={() => onDiscardWorkout?.()}
        onFinish={() => onEndWorkout?.()}
        onPickSwapQuickStart={(workout) => onSwapQuickStart?.(workout)}
        onPickSwapWorkout={(routine) => onSwapWorkout?.(routine)}
        recommendedQuickStart={recommendedQuickStart}
        savedWorkouts={savedWorkouts}
        scheduledWorkouts={scheduledWorkouts}
        themeMode={theme.mode}
        userId={userId}
        visible={optionsVisible}
        workoutTitle={activeWorkout.title}
      />
    </>
  );
}

function getCompletedDurationSec(record: CompletedWorkoutRecord): number | null {
  if (!record.started_at) {
    return null;
  }

  const startMs = new Date(record.started_at).getTime();
  const endMs = new Date(record.completed_at).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  return Math.floor((endMs - startMs) / 1000);
}

function restDayErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Couldn't log rest day. Try again.";
}

function CompletedTodayWorkoutRow({
  onPress,
  workout,
  theme,
}: {
  onPress: () => void;
  workout: CompletedWorkoutRecord;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const isRestDay = isRestDayWorkout(workout);
  const volume = getCompletedWorkoutVolume(workout.exercises ?? []);
  const setCount = getCompletedWorkoutSetCount(workout.exercises ?? []);
  const durationSec = getCompletedDurationSec(workout);
  const volumeLabel =
    volume > 0 ? `${Math.round(volume).toLocaleString()} lb` : "-";
  const setsLabel = `${setCount} ${setCount === 1 ? "set" : "sets"}`;
  const title = isRestDay
    ? "Rest day logged"
    : getRoutineDisplayTitle({
        sourceUrl: workout.source_url,
        title: workout.title,
        workoutPlan: workout.workout_plan,
      });
  const meta = isRestDay
    ? "Streak kept"
    : formatCompletedWorkoutDate(workout.completed_at);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isRestDay
          ? "Rest day logged, streak kept"
          : `View today's completed workout: ${title}`
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.completedTodayCard,
        pressed ? styles.bentoPressed : null,
      ]}
    >
      <Text style={styles.completedTodayEyebrow}>
        {isRestDay ? "Rest day" : "Completed today"}
      </Text>

      <View style={styles.completedTodayMainRow}>
        <View style={styles.completedTodayIconWrap}>
          <Ionicons
            color={theme.colors.textMuted}
            name={isRestDay ? "moon-outline" : "checkmark"}
            size={16}
          />
        </View>
        <View style={styles.resumeWorkoutCopy}>
          <Text numberOfLines={1} style={styles.resumeWorkoutTitle}>
            {title}
          </Text>
          <Text numberOfLines={1} style={styles.resumeWorkoutMeta}>
            {meta}
          </Text>
        </View>
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
      </View>

      {isRestDay ? null : (
        <View style={styles.completedTodayStatsRow}>
          <View style={styles.completedTodayStat}>
            <Text style={styles.completedTodayStatLabel}>Volume</Text>
            <Text style={styles.completedTodayStatValue} numberOfLines={1}>
              {volumeLabel}
            </Text>
          </View>
          <View style={styles.completedTodayStatDivider} />
          <View style={styles.completedTodayStat}>
            <Text style={styles.completedTodayStatLabel}>Sets</Text>
            <Text style={styles.completedTodayStatValue} numberOfLines={1}>
              {setsLabel}
            </Text>
          </View>
          {durationSec != null ? (
            <>
              <View style={styles.completedTodayStatDivider} />
              <View style={styles.completedTodayStat}>
                <Text style={styles.completedTodayStatLabel}>Time</Text>
                <Text style={styles.completedTodayStatValue} numberOfLines={1}>
                  {formatClock(durationSec)}
                </Text>
              </View>
            </>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}

function formatSelectedDayStatus(args: {
  scheduledCount: number;
  loggedCount: number;
  hasPlans: boolean;
  hasLogs: boolean;
}): string {
  const { scheduledCount, loggedCount, hasPlans, hasLogs } = args;
  if (hasPlans && hasLogs) {
    return `${scheduledCount} scheduled · ${loggedCount} logged`;
  }
  if (hasPlans) {
    return scheduledCount === 1 ? "1 scheduled" : `${scheduledCount} scheduled`;
  }
  if (hasLogs) {
    return loggedCount === 1 ? "1 logged" : `${loggedCount} logged`;
  }
  return "Nothing scheduled";
}

function TodayWorkoutHubCard({
  accessibilityLabel,
  eyebrowRight,
  leading,
  onPress,
  subtitle,
  theme,
  title,
}: {
  accessibilityLabel: string;
  eyebrowRight?: string | null;
  leading: ReactNode;
  onPress: () => void;
  subtitle: string;
  theme: ReturnType<typeof getTheme>;
  title: string;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.todayHubCard,
        {
          borderColor: pressed ? accent : coachingCardBorder(theme),
        },
        pressed ? styles.hubCardPressed : null,
      ]}
    >
      {leading}
      <View style={styles.hubCardText}>
        <View style={styles.todayHubEyebrowRow}>
          <View style={styles.creatorSpotlightEyebrowRow}>
            <View
              style={[styles.creatorSpotlightDot, { backgroundColor: accent }]}
            />
            <Text style={[styles.creatorSpotlightEyebrow, { color: accent }]}>
              START TODAY&apos;S WORKOUT
            </Text>
          </View>
          {eyebrowRight ? (
            <Text style={styles.todayHubEyebrowRight}>{eyebrowRight}</Text>
          ) : null}
        </View>
        <Text numberOfLines={1} style={styles.hubCardTitle} translate={false}>
          {title}
        </Text>
        <Text numberOfLines={2} style={styles.hubCardSub} translate={false}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

function StartTodayWorkoutRow({
  onPress,
  routine,
  theme,
}: {
  onPress: () => void;
  routine: SavedRoutinePreview;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const timeLabel =
    typeof routine.scheduledTimeMinutes === "number"
      ? formatScheduleTimeMinutes(routine.scheduledTimeMinutes)
      : null;
  const exercises = routine.workoutPlan?.blocks?.flatMap(
    (b) => b.exercises.map((e) => e.name),
  );
  const thumbSource = getWorkoutImage(routine.title, exercises);

  const leading = thumbSource ? (
    <View style={styles.todayHubThumb}>
      <Image source={thumbSource} style={styles.todayHubThumbImage} />
    </View>
  ) : (
    <View style={[styles.todayHubIconWrap, { borderColor: accent }]}>
      <Ionicons color={accent} name="play" size={18} />
    </View>
  );

  return (
    <TodayWorkoutHubCard
      accessibilityLabel={`Start today's workout: ${routine.title}`}
      eyebrowRight={timeLabel}
      leading={leading}
      onPress={onPress}
      subtitle={`${routine.metaLeft} · ${routine.metaRight}`}
      theme={theme}
      title={routine.title}
    />
  );
}

function StartTodayWorkoutEmpty({
  onPress,
  theme,
}: {
  onPress: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);

  return (
    <TodayWorkoutHubCard
      accessibilityLabel="Add or schedule today's workout"
      leading={
        <View style={styles.todayHubIconWrap}>
          <Ionicons color={accent} name="calendar-outline" size={20} />
        </View>
      }
      onPress={onPress}
      subtitle="Import or schedule one for today"
      theme={theme}
      title="Nothing scheduled"
    />
  );
}

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Long weekday for subtitles under Today / Tomorrow. */
const WEEKDAY_LABELS_LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeScheduledDateKey(raw: string): string {
  // Backend should return `YYYY-MM-DD`, but we defensively accept full timestamps.
  // Using a date key (vs Date parsing) avoids timezone quirks and keeps grouping consistent.
  if (raw.length >= 10) {
    return raw.slice(0, 10);
  }
  return raw;
}

function nextScheduledWorkout(
  workouts: readonly SavedRoutinePreview[],
  options?: { todayIso?: string },
): SavedRoutinePreview | null {
  const nowMs = Date.now();
  const todayIso = options?.todayIso ?? toIsoDate(new Date());
  const sorted = workouts
    .filter((routine) => routine.scheduledFor)
    .map((routine) => ({
      routine,
      time: scheduledWorkoutToTimestamp(
        routine.scheduledFor!,
        typeof routine.scheduledTimeMinutes === "number" &&
          Number.isInteger(routine.scheduledTimeMinutes)
          ? routine.scheduledTimeMinutes
          : DEFAULT_SCHEDULE_TIME_MINUTES,
      ),
      dateKey: normalizeScheduledDateKey(routine.scheduledFor || ""),
    }))
    .filter(
      (entry): entry is { routine: SavedRoutinePreview; time: number; dateKey: string } =>
        entry.time !== null,
    )
    .sort((left, right) => left.time - right.time);

  const future = sorted.filter((entry) => entry.time >= nowMs);
  const pool =
    future.length > 0
      ? future
      : sorted.filter((entry) => entry.dateKey >= todayIso);

  return pool[0]?.routine ?? null;
}

function formatReadableDate(date: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const reference = new Date(date);
  reference.setHours(0, 0, 0, 0);
  const diff = Math.round(
    (reference.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );
  if (diff === 0) {
    return "Today";
  }
  if (diff === 1) {
    return "Tomorrow";
  }
  return `${DAY_LABELS[reference.getDay()]}, ${MONTH_LABELS[reference.getMonth()]} ${reference.getDate()}`;
}

/** Full calendar line under headline (today / tomorrow / picked day). */
function formatCalendarSubtitle(date: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const reference = new Date(date);
  reference.setHours(0, 0, 0, 0);
  const y = reference.getFullYear();
  const thisYear = today.getFullYear();
  const suffix = y !== thisYear ? `, ${y}` : "";
  const dayName = WEEKDAY_LABELS_LONG[reference.getDay()] ?? "";
  return `${dayName}, ${MONTH_LABELS[reference.getMonth()]} ${reference.getDate()}${suffix}`;
}

function SavedLibraryBento({
  onMeasured,
  onPress,
  theme,
  tourSpotlightsCard = false,
}: {
  onMeasured?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  onPress: () => void;
  theme: ReturnType<typeof getTheme>;
  tourSpotlightsCard?: boolean;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const ref = useRef<View | null>(null);

  const reportMeasure = useCallback(() => {
    if (!onMeasured) {
      return;
    }
    ref.current?.measureInWindow?.((x, y, width, height) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        onMeasured(null);
        return;
      }
      onMeasured({ x, y, width, height });
    });
  }, [onMeasured]);

  useLayoutEffect(() => {
    if (!tourSpotlightsCard || !onMeasured) {
      return;
    }
    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const frames: number[] = [];

    const measureAfterFrame = (delay: number) => {
      const timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        const frame = requestAnimationFrame(() => {
          if (!cancelled) {
            reportMeasure();
          }
        });
        frames.push(frame);
      }, delay);
      timers.push(timer);
    };

    measureAfterFrame(0);
    measureAfterFrame(80);
    measureAfterFrame(220);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      frames.forEach(cancelAnimationFrame);
    };
  }, [tourSpotlightsCard, onMeasured, reportMeasure]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open saved workouts library"
      collapsable={false}
      onPress={onPress}
      onLayout={() => {
        reportMeasure();
      }}
      ref={(node) => {
        ref.current = node;
      }}
      style={({ pressed }) => [
        styles.listRow,
        pressed ? styles.bentoPressed : null,
      ]}
    >
      <Ionicons color={accent} name="folder-open-outline" size={20} />
      <View style={styles.listRowTextBlock}>
        <Text numberOfLines={1} style={styles.listRowTitle}>
          Saved Workouts
        </Text>
        <Text numberOfLines={1} style={styles.listRowSub}>
          Manage &amp; schedule plans
        </Text>
      </View>
      <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
    </Pressable>
  );
}

function StatTile({
  caption,
  iconColor,
  iconName,
  isMaterial = false,
  label,
  theme,
  value,
}: {
  caption: string;
  iconColor: string;
  iconName: string;
  isMaterial?: boolean;
  label: string;
  theme: ReturnType<typeof getTheme>;
  value: string;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.statTile}>
      <View style={styles.statTileHeader}>
        <Text style={styles.statTileLabel}>{label}</Text>
        {isMaterial ? (
          <MaterialCommunityIcons
            color={iconColor}
            name={iconName as keyof typeof MaterialCommunityIcons.glyphMap}
            size={15}
          />
        ) : (
          <Ionicons
            color={iconColor}
            name={iconName as keyof typeof Ionicons.glyphMap}
            size={15}
          />
        )}
      </View>
      <Text style={styles.statTileValue}>{value}</Text>
      <Text style={styles.statTileUnit}>
        {label === "Streak" ? "Days" : "Workouts"}
      </Text>
      <Text style={[styles.statTileCaption, { color: iconColor }]}>
        {caption}
      </Text>
    </View>
  );
}

type HubQuickLink = {
  badgeText?: string;
  hasNotif?: boolean;
  iconName: keyof typeof Ionicons.glyphMap;
  id?: string;
  label: string;
  onPress: () => void;
};

type HubBottomTab = "menu" | "upcoming";

const HUB_BOTTOM_TABS: {
  activeIcon: keyof typeof Ionicons.glyphMap;
  icon: keyof typeof Ionicons.glyphMap;
  key: HubBottomTab;
  label: string;
}[] = [
  { activeIcon: "grid", icon: "grid-outline", key: "menu", label: "Menu" },
  {
    activeIcon: "calendar",
    icon: "calendar-outline",
    key: "upcoming",
    label: "Upcoming",
  },
];

function HubBottomTabBar({
  activeTab,
  onTabChange,
  theme,
}: {
  activeTab: HubBottomTab;
  onTabChange: (tab: HubBottomTab) => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);

  return (
    <View accessibilityRole="tablist" style={styles.hubBottomTabBar}>
      <BlurView
        intensity={Platform.OS === "ios" ? 55 : 35}
        pointerEvents="none"
        tint={theme.mode === "dark" ? "dark" : "light"}
        style={StyleSheet.absoluteFillObject}
        {...(Platform.OS === "android"
          ? { experimentalBlurMethod: "dimezisBlurView" as const }
          : null)}
      />
      <View pointerEvents="none" style={styles.glassTint} />
      {HUB_BOTTOM_TABS.map((tab) => {
        const active = tab.key === activeTab;
        return (
          <Pressable
            key={tab.key}
            accessibilityLabel={tab.label}
            accessibilityRole="tab"
            accessibilityState={{
              selected: active,
            }}
            onPress={() => onTabChange(tab.key)}
            style={({ pressed }) => [
              styles.hubBottomTabItem,
              active ? styles.hubBottomTabItemActive : null,
              pressed ? styles.hubBottomTabItemPressed : null,
            ]}
          >
            <Ionicons
              color={active ? getBrandAccent(theme) : theme.colors.textMuted}
              name={active ? tab.activeIcon : tab.icon}
              size={15}
            />
            <Text
              style={[
                styles.hubBottomTabLabel,
                active ? styles.hubBottomTabLabelActive : null,
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function HubQuickLinksList({
  bottomPad = 0,
  links,
  onSpotlightLinkMeasured,
  spotlightLinkId,
  theme,
  tourSpotlightsLink = false,
}: {
  /** Extra panel height so the dock fills to the screen bottom under the nav. */
  bottomPad?: number;
  links: HubQuickLink[];
  onSpotlightLinkMeasured?: (
    rect: { x: number; y: number; width: number; height: number } | null,
  ) => void;
  spotlightLinkId?: string;
  theme: ReturnType<typeof getTheme>;
  tourSpotlightsLink?: boolean;
}) {
  const styles = createStyles(theme);
  const spotlightRef = useRef<View | null>(null);

  const reportSpotlightMeasure = useCallback(() => {
    if (!onSpotlightLinkMeasured) {
      return;
    }
    spotlightRef.current?.measureInWindow?.((x, y, width, height) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        onSpotlightLinkMeasured(null);
        return;
      }
      onSpotlightLinkMeasured({ x, y, width, height });
    });
  }, [onSpotlightLinkMeasured]);

  useLayoutEffect(() => {
    if (!tourSpotlightsLink || !onSpotlightLinkMeasured || !spotlightLinkId) {
      return;
    }
    let cancelled = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const frames: number[] = [];

    const measureAfterFrame = (delay: number) => {
      const timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        const frame = requestAnimationFrame(() => {
          if (!cancelled) {
            reportSpotlightMeasure();
          }
        });
        frames.push(frame);
      }, delay);
      timers.push(timer);
    };

    measureAfterFrame(0);
    measureAfterFrame(80);
    measureAfterFrame(220);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      frames.forEach(cancelAnimationFrame);
    };
  }, [onSpotlightLinkMeasured, reportSpotlightMeasure, spotlightLinkId, tourSpotlightsLink]);

  if (links.length === 0) {
    return null;
  }

  const renderLink = (link: HubQuickLink, index: number) => {
    const isSpotlightLink = Boolean(spotlightLinkId && link.id === spotlightLinkId);
    const isRightCol = index % 2 === 1;
    const isBottomRow = index >= 2;
    return (
      <Pressable
        key={link.id ?? link.label}
        accessibilityLabel={
          link.badgeText ? `${link.label}, ${link.badgeText} new` : link.label
        }
        accessibilityRole="button"
        collapsable={isSpotlightLink ? false : undefined}
        onLayout={
          isSpotlightLink
            ? () => {
                reportSpotlightMeasure();
              }
            : undefined
        }
        onPress={link.onPress}
        ref={
          isSpotlightLink
            ? (node) => {
                spotlightRef.current = node;
              }
            : undefined
        }
        style={({ pressed }) => [
          styles.hubQuickLinkTile,
          styles.hubQuickLinkTileCompact,
          !isRightCol ? styles.hubQuickLinkTileBorderRight : null,
          !isBottomRow ? styles.hubQuickLinkTileBorderBottom : null,
          pressed ? styles.bentoPressed : null,
        ]}
      >
        <View style={styles.hubQuickLinkIcon}>
          <Ionicons
            color={theme.colors.textSecondary}
            name={link.iconName}
            size={24}
          />
          {link.hasNotif ? <View style={styles.hubQuickLinkBadge} /> : null}
          {link.badgeText ? (
            <View style={styles.hubQuickLinkCount}>
              <Text style={styles.hubQuickLinkCountText} translate={false}>
                {link.badgeText}
              </Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={styles.hubQuickLinkLabel}>
          {link.label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.hubQuickLinksGrid,
        bottomPad > 0 ? { paddingBottom: bottomPad } : null,
      ]}
    >
      <BlurView
        intensity={Platform.OS === "ios" ? 45 : 30}
        pointerEvents="none"
        tint={theme.mode === "dark" ? "dark" : "light"}
        style={StyleSheet.absoluteFillObject}
        {...(Platform.OS === "android"
          ? { experimentalBlurMethod: "dimezisBlurView" as const }
          : null)}
      />
      <View pointerEvents="none" style={styles.glassTint} />
      {links.map(renderLink)}
    </View>
  );
}

type HomeDailyPlanTask = {
  detail: string;
  icon: keyof typeof Ionicons.glyphMap;
  key: "workout" | "nutrition" | "cardio";
  label: string;
  onPress: () => void;
  state: "attention" | "done" | "neutral" | "on_track";
};

function ProgramDailyPlanCard({
  dateLabel,
  loggingRestDay = false,
  onLogRestDay,
  programName,
  tasks,
  theme,
  weekNumber,
}: {
  dateLabel: string;
  loggingRestDay?: boolean;
  onLogRestDay?: () => void;
  programName?: string | null;
  tasks: HomeDailyPlanTask[];
  theme: ReturnType<typeof getTheme>;
  weekNumber?: number | null;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  // Orange UP NEXT is workout-only. Nutrition/cardio stay in the grid below.
  const workoutTask = tasks.find((task) => task.key === "workout") ?? null;
  const primaryTask =
    workoutTask && workoutTask.state === "attention" ? workoutTask : null;
  const remainingTasks = primaryTask
    ? tasks.filter((task) => task.key !== primaryTask.key)
    : tasks;

  const renderTask = (
    task: HomeDailyPlanTask,
    {
      pairIndex,
      paired = false,
      wide = false,
    }: { pairIndex?: number; paired?: boolean; wide?: boolean } = {},
  ) => {
    const isComplete = task.state === "done";
    const isOnTrack = task.state === "on_track";
    const isNeutral = task.state === "neutral";
    const icon = (
      <View
        style={[
          styles.dailyPlanTaskIcon,
          isComplete || isOnTrack
            ? styles.dailyPlanTaskIconPositive
            : isNeutral
              ? styles.dailyPlanTaskIconNeutral
              : null,
        ]}
      >
        <Ionicons
          color={
            isComplete || isOnTrack
              ? theme.colors.success
              : isNeutral
                ? theme.colors.textMuted
                : accent
          }
          name={isComplete ? "checkmark" : task.icon}
          size={18}
        />
      </View>
    );

    return (
      <Pressable
        key={task.key}
        accessibilityLabel={`${task.label}. ${task.detail}`}
        accessibilityRole="button"
        onPress={task.onPress}
        style={({ pressed }) => [
          styles.dailyPlanTask,
          paired ? styles.dailyPlanTaskPaired : null,
          paired && pairIndex === 0 ? styles.dailyPlanTaskPairedLeading : null,
          wide ? styles.dailyPlanTaskWide : null,
          isComplete || isOnTrack ? styles.dailyPlanTaskPositive : null,
          pressed ? styles.bentoPressed : null,
        ]}
      >
        {wide ? (
          <View style={styles.dailyPlanTaskWideContent}>
            {icon}
            <View style={styles.dailyPlanTaskWideCopy}>
              <Text numberOfLines={1} style={styles.dailyPlanTaskLabel}>
                {task.label}
              </Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.dailyPlanTaskDetail,
                  isComplete || isOnTrack
                    ? styles.dailyPlanTaskDetailPositive
                    : null,
                ]}
              >
                {task.detail}
              </Text>
            </View>
            <Ionicons
              color={theme.colors.textMuted}
              name="chevron-forward"
              size={14}
            />
          </View>
        ) : (
          <>
            <View style={styles.dailyPlanTaskTop}>
              {icon}
              <Ionicons
                color={theme.colors.textMuted}
                name="chevron-forward"
                size={14}
              />
            </View>
            <Text numberOfLines={1} style={styles.dailyPlanTaskLabel}>
              {task.label}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.dailyPlanTaskDetail,
                isComplete || isOnTrack
                  ? styles.dailyPlanTaskDetailPositive
                  : null,
              ]}
            >
              {task.detail}
            </Text>
          </>
        )}
      </Pressable>
    );
  };

  return (
    <View style={styles.dailyPlanCard}>
      <BlurView
        intensity={Platform.OS === "ios" ? 48 : 32}
        pointerEvents="none"
        tint={theme.mode === "dark" ? "dark" : "light"}
        style={StyleSheet.absoluteFillObject}
        {...(Platform.OS === "android"
          ? { experimentalBlurMethod: "dimezisBlurView" as const }
          : null)}
      />
      <View pointerEvents="none" style={styles.glassTint} />
      <View style={styles.dailyPlanHeader}>
        <View style={styles.dailyPlanHeaderCopy}>
          <Text style={styles.dailyPlanEyebrow} translate={false}>
            {dateLabel}
          </Text>
          <Text numberOfLines={1} style={styles.dailyPlanTitle}>
            Today&apos;s plan
          </Text>
          {programName ? (
            <Text numberOfLines={1} style={styles.dailyPlanProgram} translate={false}>
              {weekNumber ? `Week ${weekNumber} · ` : ""}
              {programName}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.dailyPlanProgress}>
        {tasks.map((task) => (
          <View
            key={task.key}
            style={[
              styles.dailyPlanProgressSegment,
              task.state === "attention"
                ? { backgroundColor: accent }
                : task.state === "done" || task.state === "on_track"
                  ? styles.dailyPlanProgressSegmentComplete
                  : styles.dailyPlanProgressSegmentNeutral,
            ]}
          />
        ))}
      </View>

      {primaryTask ? (
        <Pressable
          accessibilityLabel={`${primaryTask.label}. ${primaryTask.detail}`}
          accessibilityRole="button"
          onPress={primaryTask.onPress}
          style={({ pressed }) => [
            styles.dailyPlanPrimaryShell,
            pressed ? styles.bentoPressed : null,
          ]}
        >
          <LinearGradient
            colors={[...hubGradientColors(theme)]}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={styles.dailyPlanPrimary}
          >
            <View style={styles.dailyPlanPrimaryIcon}>
              <Ionicons color="#FFFFFF" name={primaryTask.icon} size={24} />
            </View>
            <View style={styles.dailyPlanPrimaryCopy}>
              <Text style={styles.dailyPlanPrimaryEyebrow}>UP NEXT</Text>
              <Text numberOfLines={1} style={styles.dailyPlanPrimaryTitle}>
                {primaryTask.label}
              </Text>
              <Text numberOfLines={1} style={styles.dailyPlanPrimaryDetail}>
                {primaryTask.detail}
              </Text>
            </View>
            <View style={styles.dailyPlanPrimaryArrow}>
              <Ionicons color="#FFFFFF" name="arrow-forward" size={20} />
            </View>
          </LinearGradient>
        </Pressable>
      ) : workoutTask?.state === "done" ? (
        <View style={styles.dailyPlanAllDone}>
          <View style={styles.dailyPlanAllDoneIcon}>
            <Ionicons color={theme.colors.success} name="checkmark" size={18} />
          </View>
          <Text style={styles.dailyPlanAllDoneText}>You&apos;re on track today</Text>
        </View>
      ) : null}

      <View style={styles.dailyPlanTaskGrid}>
        {remainingTasks.length >= 2 ? (
          <>
            <View style={styles.dailyPlanTaskPair}>
              {remainingTasks
                .slice(0, 2)
                .map((task, index) =>
                  renderTask(task, { paired: true, pairIndex: index }),
                )}
            </View>
            {remainingTasks
              .slice(2)
              .map((task) => renderTask(task, { wide: true }))}
          </>
        ) : (
          remainingTasks.map((task) => renderTask(task, { wide: true }))
        )}
      </View>

      {onLogRestDay ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log rest day"
          accessibilityState={{ disabled: loggingRestDay }}
          disabled={loggingRestDay}
          onPress={onLogRestDay}
          style={({ pressed }) => [
            styles.dailyPlanRestDayButton,
            pressed && !loggingRestDay
              ? styles.dailyPlanRestDayButtonPressed
              : null,
            loggingRestDay ? styles.dailyPlanRestDayButtonDisabled : null,
          ]}
        >
          <Ionicons
            color={theme.colors.textSecondary}
            name="moon-outline"
            size={15}
          />
          <Text style={styles.dailyPlanRestDayButtonLabel}>
            {loggingRestDay ? "Logging rest day…" : "Log rest day"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function HubPrimaryActions({
  assignedByCoachName,
  onDiscardWorkout,
  onEndWorkout,
  onOpenOptions,
  onPressPrimary,
  primaryAccessibilityLabel,
  primaryEyebrow,
  primaryIcon,
  primarySubtitle,
  primaryTitle,
  secondaryActions,
  showAssignedByCoach,
  theme,
}: {
  assignedByCoachName?: string | null;
  onDiscardWorkout?: () => void;
  onEndWorkout?: () => void;
  onOpenOptions?: () => void;
  onPressPrimary: () => void;
  primaryAccessibilityLabel: string;
  primaryEyebrow: string;
  primaryIcon: keyof typeof Ionicons.glyphMap;
  primarySubtitle: string;
  primaryTitle: string;
  secondaryActions?: Array<{
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    onPress: () => void;
  }>;
  showAssignedByCoach: boolean;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const isFirstWorkoutActivation =
    primaryEyebrow === "START HERE" ||
    primaryEyebrow === "NEW WORKOUT" ||
    primaryEyebrow === "YOUR FIRST WORKOUT";
  const isCompletedToday = primaryEyebrow === "COMPLETED TODAY";
  const showInProgressMenu =
    primaryEyebrow === "IN PROGRESS" &&
    Boolean(onDiscardWorkout || onEndWorkout);

  const handleInProgressMenuPress = useCallback(() => {
    const options: {
      text: string;
      style?: "cancel" | "destructive";
      onPress?: () => void;
    }[] = [];

    if (onEndWorkout) {
      options.push({ text: "Finish and Save Workout", onPress: onEndWorkout });
    }
    if (onDiscardWorkout) {
      options.push({
        text: "Discard workout",
        style: "destructive",
        onPress: () => {
          Alert.alert(
            "Discard workout?",
            "This removes the in-progress session without saving it to your history.",
            [
              { text: "Keep workout", style: "cancel" },
              {
                text: "Discard",
                style: "destructive",
                onPress: onDiscardWorkout,
              },
            ],
          );
        },
      });
    }
    options.push({ text: "Cancel", style: "cancel" });

    Alert.alert("Workout options", undefined, options);
  }, [onDiscardWorkout, onEndWorkout]);

  return (
    <View style={styles.hubPrimaryActions}>
      <Pressable
        accessibilityLabel={primaryAccessibilityLabel}
        accessibilityRole="button"
        onPress={onPressPrimary}
        style={({ pressed }) => [
          styles.hubPrimaryCardShell,
          pressed ? styles.hubPrimaryCardShellPressed : null,
        ]}
      >
        <View
          pointerEvents="none"
          style={[
            styles.hubPrimaryLedge,
            {
              backgroundColor: hubLedgeColor(
                theme,
                isCompletedToday ? "completed" : "default",
              ),
            },
          ]}
        />
        <LinearGradient
          colors={[
            ...hubGradientColors(
              theme,
              isCompletedToday ? "completed" : "default",
            ),
          ]}
          end={{ x: 1, y: 1 }}
          start={{ x: 0, y: 0 }}
          style={[
            styles.hubPrimaryGradient,
            isFirstWorkoutActivation ? styles.hubPrimaryGradientCompact : null,
          ]}
        >
          <LinearGradient
            colors={["rgba(255,255,255,0.28)", "rgba(255,255,255,0.06)", "transparent"]}
            end={{ x: 0.5, y: 1 }}
            pointerEvents="none"
            start={{ x: 0.5, y: 0 }}
            style={styles.hubPrimaryGloss}
          />
          <View
            style={[
              styles.hubPrimaryBody,
              isFirstWorkoutActivation ? styles.hubPrimaryBodyCompact : null,
            ]}
          >
            <View
              style={[
                styles.hubPrimaryIconWrap,
                isFirstWorkoutActivation ? styles.hubPrimaryIconWrapCompact : null,
              ]}
            >
              <Ionicons
                color="#FFFFFF"
                name={primaryIcon}
                size={isFirstWorkoutActivation ? 24 : 22}
              />
            </View>
            <View
              style={[
                styles.hubPrimaryCopy,
                isFirstWorkoutActivation ? styles.hubPrimaryCopyCompact : null,
              ]}
            >
              {primaryEyebrow ? (
                <Text style={styles.hubPrimaryEyebrow}>
                  {primaryEyebrow}
                </Text>
              ) : null}
              <Text
                numberOfLines={isFirstWorkoutActivation ? 1 : 2}
                style={[
                  styles.hubPrimaryTitle,
                  isFirstWorkoutActivation ? styles.hubPrimaryTitleCompact : null,
                ]}
              >
                {primaryTitle}
              </Text>
              {primarySubtitle ? (
                <Text
                  numberOfLines={2}
                  style={[
                    styles.hubPrimarySub,
                    isFirstWorkoutActivation ? styles.hubPrimarySubCompact : null,
                  ]}
                >
                  {primarySubtitle}
                </Text>
              ) : null}
            </View>
          </View>
        </LinearGradient>
        {onOpenOptions ? (
          <View
            pointerEvents="box-none"
            style={[styles.hubPrimaryRightRail, styles.hubPrimaryRightRailWithMenu]}
          >
            <Pressable
              accessibilityLabel="Workout options"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onOpenOptions}
              style={({ pressed }) => [
                styles.hubPrimaryMenuButton,
                pressed ? styles.hubPrimaryMenuButtonPressed : null,
              ]}
            >
              <Ionicons color="rgba(255, 255, 255, 0.82)" name="ellipsis-horizontal" size={18} />
            </Pressable>
            <View pointerEvents="none" style={styles.hubPrimaryChevronSlot}>
              <Ionicons
                color="rgba(255, 255, 255, 0.88)"
                name="chevron-forward"
                size={20}
              />
            </View>
          </View>
        ) : showInProgressMenu ? (
          <View
            pointerEvents="box-none"
            style={[styles.hubPrimaryRightRail, styles.hubPrimaryRightRailWithMenu]}
          >
            <Pressable
              accessibilityLabel="Workout options"
              accessibilityRole="button"
              hitSlop={10}
              onPress={handleInProgressMenuPress}
              style={({ pressed }) => [
                styles.hubPrimaryMenuButton,
                pressed ? styles.hubPrimaryMenuButtonPressed : null,
              ]}
            >
              <Ionicons color="rgba(255, 255, 255, 0.82)" name="ellipsis-horizontal" size={18} />
            </Pressable>
            <View pointerEvents="none" style={styles.hubPrimaryChevronSlot}>
              <Ionicons
                color="rgba(255, 255, 255, 0.88)"
                name="chevron-forward"
                size={20}
              />
            </View>
          </View>
        ) : (
          <View pointerEvents="none" style={styles.hubPrimaryRightRail}>
            <View style={styles.hubPrimaryChevronSlot}>
              <Ionicons
                color="rgba(255, 255, 255, 0.88)"
                name="chevron-forward"
                size={20}
              />
            </View>
          </View>
        )}
      </Pressable>

      {showAssignedByCoach && assignedByCoachName ? (
        <Text numberOfLines={1} style={styles.hubAssignedByInline} translate={false}>
          Assigned by{" "}
          <Text style={[styles.hubAssignedByCoach, { color: accent }]}>
            {assignedByCoachName}
          </Text>
          {" · let's go"}
        </Text>
      ) : null}

      {secondaryActions && secondaryActions.length > 0 ? (
        <View style={styles.hubPrimarySecondaryRow}>
          {secondaryActions.map((action) => (
            <Pressable
              key={action.label}
              accessibilityRole="button"
              onPress={action.onPress}
              style={({ pressed }) => [
                styles.hubPrimarySecondaryButton,
                pressed ? styles.hubPrimarySecondaryButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name={action.icon} size={15} />
              <Text style={styles.hubPrimarySecondaryLabel}>{action.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function SavedWorkoutsScreen({
  activeWorkout = null,
  completedWorkouts,
  completedWorkoutsError,
  completedWorkoutsLoading,
  hasCustomProgram = false,
  importedWorkouts,
  isScheduleLoading,
  onAddWorkout,
  onOpenProgress,
  onOpenCoach,
  onOpenRecovery,
  onOpenNutrition,
  savedHasNotif = false,
  progressHasNotif = false,
  recoveryHasNotif = false,
  onOpenNotifications,
  notificationUnreadCount = 0,
  onOpenCompletedSession,
  onOpenSavedList,
  onOpenScheduleWorkout,
  onOpenWorkout,
  onPullToRefresh,
  onRemoveWorkout,
  onResumeWorkout,
  onLogRestDay,
  onDiscardWorkout,
  onEndWorkout,
  onSwapWorkout,
  onSwapQuickStart,
  onStartQuickStart,
  onRetry,
  onRescheduleScheduledWorkout,
  onStartSession,
  onStartQuickWorkout,
  onQuickStartWorkout,
  onUnschedule,
  onWorkoutCardViewed,
  onSavedWorkoutsCardMeasured,
  scheduledError,
  scheduledWorkouts,
  tourSpotlightsSavedWorkoutsCard = false,
  themeMode = "light",
  assignedByCoachName = null,
  accessToken = null,
  onOpenSettings,
  userId = null,
  onOpenPublicLives,
  messageCoach = null,
  coachingMe = null,
  coachingCoachId = null,
  coachingHomeActive = true,
  onOpenCoachingSection,
  onOpenCardio,
}: SavedWorkoutsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const accent = getBrandAccent(theme);
  const todayIso = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return toIsoDate(today);
  }, []);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [loggingRestDay, setLoggingRestDay] = useState(false);
  const [hubBottomTab, setHubBottomTab] = useState<HubBottomTab>("menu");
  const [hubSuggestionDismissed, setHubSuggestionDismissed] = useState(false);
  const [suggestionSheetVisible, setSuggestionSheetVisible] = useState(false);
  const [suggestionSheetStep, setSuggestionSheetStep] = useState<"menu" | "swap">("menu");
  const [suggestedFocusOverride, setSuggestedFocusOverride] =
    useState<QuickStartWorkoutType | null>(null);
  const [suggestedQuickStartOverride, setSuggestedQuickStartOverride] =
    useState<GeneratedQuickStartWorkout | null>(null);
  const [suggestedSavedOverride, setSuggestedSavedOverride] =
    useState<SavedRoutinePreview | null>(null);
  const [dailyDashboard, setDailyDashboard] =
    useState<ClientDailyDashboard | null>(null);
  const [dailyNutrition, setDailyNutrition] = useState<ClientNutrition | null>(null);

  const hasCoachingProgram = Boolean(
    coachingMe?.linked &&
      coachingMe.program?.weeks?.length &&
      accessToken?.trim() &&
      coachingCoachId?.trim() &&
      onOpenCoachingSection,
  );

  const loadDailyPlan = useCallback(async () => {
    if (!accessToken) {
      setDailyDashboard(null);
      setDailyNutrition(null);
      return;
    }
    const [dashboardResult, nutritionResult] = await Promise.allSettled([
      hasCoachingProgram && coachingCoachId
        ? fetchClientDailyDashboard(accessToken, coachingCoachId)
        : Promise.resolve(null),
      getClientNutrition(accessToken, { onDate: todayIso }),
    ]);
    if (dashboardResult.status === "fulfilled") {
      setDailyDashboard(dashboardResult.value);
    }
    if (nutritionResult.status === "fulfilled") {
      setDailyNutrition(nutritionResult.value);
    }
  }, [accessToken, coachingCoachId, hasCoachingProgram, todayIso]);

  useEffect(() => {
    if (coachingHomeActive) {
      void loadDailyPlan();
    }
  }, [coachingHomeActive, loadDailyPlan]);

  const historyLoadBlocked =
    Boolean(completedWorkoutsError) && completedWorkouts.length === 0;
  const historyLoadingCold =
    completedWorkoutsLoading && completedWorkouts.length === 0;
  const scheduleLoadingCold =
    isScheduleLoading && scheduledWorkouts.length === 0;

  useEffect(() => {
    let cancelled = false;
    setHubSuggestionDismissed(false);
    setSuggestedFocusOverride(null);
    setSuggestedSavedOverride(null);
    void getHubSuggestionDismissedForDay(userId, todayIso).then((dismissed) => {
      if (!cancelled && dismissed) {
        setHubSuggestionDismissed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [todayIso, userId]);

  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  const handlePullToRefresh = () => {
    if (!onPullToRefresh || pullRefreshing) {
      return;
    }
    setPullRefreshing(true);
    void Promise.all([Promise.resolve(onPullToRefresh()), loadDailyPlan()]).finally(() => {
      setPullRefreshing(false);
    });
  };

  const scheduledByDate = useMemo(() => {
    const map = new Map<string, SavedRoutinePreview[]>();
    for (const routine of scheduledWorkouts) {
      const key = routine.scheduledFor
        ? normalizeScheduledDateKey(routine.scheduledFor)
        : null;
      if (!key) {
        continue;
      }
      const existing = map.get(key) || [];
      existing.push(routine);
      map.set(key, existing);
    }
    return map;
  }, [scheduledWorkouts]);

  const completedByDate = useMemo(() => {
    const map = new Map<string, CompletedWorkoutRecord[]>();
    for (const workout of completedWorkouts) {
      const completedAtMs = new Date(workout.completed_at).getTime();
      if (!Number.isFinite(completedAtMs)) {
        continue;
      }
      const key = toIsoDate(new Date(completedAtMs));
      const list = map.get(key) || [];
      list.push(workout);
      map.set(key, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        return (
          new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime()
        );
      });
    }
    return map;
  }, [completedWorkouts]);

  const todayScheduledWorkout = useMemo(() => {
    const list = scheduledByDate.get(todayIso) || [];
    return list[0] ?? null;
  }, [scheduledByDate, todayIso]);

  const todayCompletedWorkout = useMemo(() => {
    const list = completedByDate.get(todayIso) || [];
    return list[0] ?? null;
  }, [completedByDate, todayIso]);

  const todayStrengthCompletedWorkout = useMemo(() => {
    const list = completedByDate.get(todayIso) || [];
    return (
      list.find(
        (workout) =>
          !isRestDayWorkout(workout) && !isCardioCompletedWorkout(workout),
      ) ?? null
    );
  }, [completedByDate, todayIso]);

  const todayCardioCompletedWorkout = useMemo(() => {
    const list = completedByDate.get(todayIso) || [];
    return list.find(isCardioCompletedWorkout) ?? null;
  }, [completedByDate, todayIso]);

  const todayCompletedOnlyRest = useMemo(() => {
    const list = completedByDate.get(todayIso) || [];
    return list.length > 0 && list.every(isRestDayWorkout);
  }, [completedByDate, todayIso]);

  const todayCardTrackedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!todayScheduledWorkout || !onWorkoutCardViewed) {
      return;
    }
    if (todayCardTrackedRef.current === todayScheduledWorkout.id) {
      return;
    }
    todayCardTrackedRef.current = todayScheduledWorkout.id;
    onWorkoutCardViewed({
      ...getWorkoutEventContextFromRoutine(todayScheduledWorkout, "hub_today"),
      cardType: "start_today",
      tab: "saved",
    });
  }, [onWorkoutCardViewed, todayScheduledWorkout]);

  const isViewingToday = selectedDate === todayIso;

  const streakDays = useMemo(
    () => getStreakDays(completedWorkouts),
    [completedWorkouts],
  );

  const showLogRestDayButton = shouldShowLogRestDayButton({
    isViewingToday,
    streakDays,
    hasCompletedToday: Boolean(todayCompletedWorkout),
    hasActiveWorkout: Boolean(activeWorkout),
  });

  const confirmLogRestDay = useCallback(() => {
    if (!onLogRestDay || loggingRestDay) return;
    Alert.alert(
      "Log rest day?",
      "This keeps your streak without counting as a workout.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Log rest day",
          onPress: () => {
            void (async () => {
              setLoggingRestDay(true);
              try {
                await onLogRestDay();
              } catch (error) {
                Alert.alert("Couldn't log rest day", restDayErrorMessage(error));
              } finally {
                setLoggingRestDay(false);
              }
            })();
          },
        },
      ],
    );
  }, [loggingRestDay, onLogRestDay]);

  const handleGoToToday = useCallback(() => {
    setSelectedDate(todayIso);
  }, [todayIso]);

  const selectedDateObject = useMemo(() => {
    const [year, month, day] = selectedDate.split("-").map(Number);
    return new Date(year, (month || 1) - 1, day || 1);
  }, [selectedDate]);
  const scheduledForSelected = scheduledByDate.get(selectedDate) || [];
  const completedForSelected = completedByDate.get(selectedDate) || [];
  const selectionHasPlans = scheduledForSelected.length > 0;
  const selectionHasLogs = completedForSelected.length > 0;
  const loggedSessionsForSelected = useMemo(() => {
    if (isViewingToday && !activeWorkout && todayCompletedWorkout) {
      return completedForSelected.filter((session) => session.id !== todayCompletedWorkout.id);
    }
    return completedForSelected;
  }, [
    activeWorkout,
    completedForSelected,
    isViewingToday,
    todayCompletedWorkout,
  ]);
  const selectionHasVisibleLogs = loggedSessionsForSelected.length > 0;

  const nextUpcomingWorkout = useMemo(
    () => nextScheduledWorkout(scheduledWorkouts, { todayIso }),
    [scheduledWorkouts, todayIso],
  );

  const selectedDayStatusLabel = formatSelectedDayStatus({
    scheduledCount: scheduledForSelected.length,
    loggedCount: completedForSelected.length,
    hasPlans: selectionHasPlans,
    hasLogs: selectionHasLogs,
  });

  const showTodaySecondaryActions = useMemo(() => {
    if (activeWorkout) {
      return false;
    }
    if (todayCompletedWorkout) {
      return false;
    }
    if (todayScheduledWorkout) {
      return false;
    }
    const latestSavedPlan = importedWorkouts[0];
    if (
      latestSavedPlan &&
      completedWorkouts.length === 0 &&
      onQuickStartWorkout
    ) {
      return false;
    }
    return true;
  }, [
    activeWorkout,
    completedWorkouts.length,
    importedWorkouts,
    onQuickStartWorkout,
    todayCompletedWorkout,
    todayScheduledWorkout,
  ]);

  const showTodaySuggestionCard =
    showTodaySecondaryActions &&
    !hubSuggestionDismissed &&
    completedWorkouts.length > 0;

  const todaySuggestionTitle = useMemo(() => {
    if (suggestedSavedOverride) {
      return suggestedSavedOverride.title;
    }
    if (suggestedQuickStartOverride) {
      return suggestedQuickStartOverride.label;
    }
    const focus = suggestedFocusOverride ?? recommendTodayWorkoutFocus(completedWorkouts);
    const focusLabel =
      TODAY_WORKOUT_FOCUSES.find((option) => option.id === focus)?.label ?? "Push";
    if (suggestedFocusOverride) {
      return `Start ${focusLabel}`;
    }
    return completedWorkouts.length === 0 ? "New workout" : `Start ${focusLabel}`;
  }, [
    completedWorkouts,
    suggestedFocusOverride,
    suggestedQuickStartOverride,
    suggestedSavedOverride,
  ]);

  const openSuggestionSheet = useCallback((step: "menu" | "swap" = "menu") => {
    setSuggestionSheetStep(step);
    setSuggestionSheetVisible(true);
  }, []);

  const closeSuggestionSheet = useCallback(() => {
    setSuggestionSheetVisible(false);
    setSuggestionSheetStep("menu");
  }, []);

  const handleDismissTodaySuggestion = useCallback(() => {
    setHubSuggestionDismissed(true);
    void setHubSuggestionDismissedForDay(userId, todayIso);
    closeSuggestionSheet();
  }, [closeSuggestionSheet, todayIso, userId]);

  const handlePickQuickStartFromSuggestion = useCallback(
    (workout: GeneratedQuickStartWorkout) => {
      closeSuggestionSheet();
      setHubSuggestionDismissed(false);
      void setHubSuggestionDismissedForDay(userId, "");
      // Swapping just updates the queued suggestion — don't drop the user
      // straight into the workout. They start it by tapping the hub card.
      setSuggestedSavedOverride(null);
      setSuggestedFocusOverride(workout.workoutType);
      setSuggestedQuickStartOverride(workout);
    },
    [closeSuggestionSheet, userId],
  );

  const handlePickSavedFromSuggestion = useCallback(
    (routine: SavedRoutinePreview) => {
      closeSuggestionSheet();
      setHubSuggestionDismissed(false);
      void setHubSuggestionDismissedForDay(userId, "");
      setSuggestedFocusOverride(null);
      setSuggestedQuickStartOverride(null);
      setSuggestedSavedOverride(routine);
    },
    [closeSuggestionSheet, userId],
  );

  const todayPrimaryAction = useMemo<{
    accessibilityLabel: string;
    eyebrow: string;
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
    subtitle: string;
    title: string;
  }>(() => {
    if (activeWorkout) {
      const { total: totalSets, logged: loggedSets } = getActiveSessionSetCounts(
        activeWorkout.exercises,
      );
      return {
        accessibilityLabel: "Resume current workout",
        eyebrow: "IN PROGRESS",
        icon: "play" as const,
        onPress: onResumeWorkout,
        subtitle: `${loggedSets}/${totalSets} sets logged`,
        title: activeWorkout.title,
      };
    }
    if (todayCompletedWorkout) {
      if (todayCompletedOnlyRest) {
        return {
          accessibilityLabel: "Rest day logged, streak kept",
          eyebrow: "REST DAY",
          icon: "moon-outline" as const,
          onPress: () => onOpenCompletedSession(todayCompletedWorkout),
          subtitle: "Streak kept",
          title: "Rest day logged",
        };
      }
      const title = getRoutineDisplayTitle({
        sourceUrl: todayCompletedWorkout.source_url,
        title: todayCompletedWorkout.title,
        workoutPlan: todayCompletedWorkout.workout_plan,
      });
      return {
        accessibilityLabel: `View today's completed workout: ${title}`,
        eyebrow: "COMPLETED TODAY",
        icon: "checkmark-circle" as const,
        onPress: () => onOpenCompletedSession(todayCompletedWorkout),
        subtitle: formatCompletedWorkoutDate(todayCompletedWorkout.completed_at),
        title,
      };
    }
    if (todayScheduledWorkout) {
      return {
        accessibilityLabel: `Start today's workout: ${todayScheduledWorkout.title}`,
        eyebrow: "START TODAY'S WORKOUT",
        icon: "play" as const,
        onPress: () => onStartSession(todayScheduledWorkout),
        subtitle: `${todayScheduledWorkout.metaLeft} · ${todayScheduledWorkout.metaRight}`,
        title: todayScheduledWorkout.title,
      };
    }
    // Biggest activation leak is saved plan → first workout: surface the most
    // recently saved plan as a one-tap start (no preview screen in between).
    const latestSavedPlan = importedWorkouts[0];
    if (
      latestSavedPlan &&
      completedWorkouts.length === 0 &&
      onQuickStartWorkout
    ) {
      return {
        accessibilityLabel: `Start your first workout: ${latestSavedPlan.title}`,
        eyebrow: "START HERE",
        icon: "play" as const,
        onPress: () => onQuickStartWorkout(latestSavedPlan),
        subtitle: `${latestSavedPlan.metaLeft} · ${latestSavedPlan.metaRight}`,
        title: latestSavedPlan.title,
      };
    }
    if (suggestedSavedOverride) {
      return {
        accessibilityLabel: `Start ${suggestedSavedOverride.title}`,
        eyebrow: "READY TO GO",
        icon: "play" as const,
        onPress: () => onStartSession(suggestedSavedOverride),
        subtitle: `${suggestedSavedOverride.metaLeft} · ${suggestedSavedOverride.metaRight}`,
        title: suggestedSavedOverride.title,
      };
    }
    if (suggestedQuickStartOverride && onStartQuickStart) {
      const summary = summarizeQuickStartWorkout(suggestedQuickStartOverride);
      return {
        accessibilityLabel: `Start ${suggestedQuickStartOverride.label}`,
        eyebrow: "READY TO GO",
        icon: "play" as const,
        onPress: () => onStartQuickStart(suggestedQuickStartOverride),
        subtitle: `${summary.exerciseCount} exercises · ${summary.setCount} sets · ~${summary.estimatedMinutes} min`,
        title: suggestedQuickStartOverride.label,
      };
    }
    if (suggestedFocusOverride && onStartQuickStart) {
      const focusLabel =
        TODAY_WORKOUT_FOCUSES.find((option) => option.id === suggestedFocusOverride)
          ?.label ?? "Push";
      return {
        accessibilityLabel: `Start ${focusLabel} workout`,
        eyebrow: "READY TO GO",
        icon: "play" as const,
        onPress: () =>
          onStartQuickStart(
            generateQuickStartWorkout({ workoutType: suggestedFocusOverride }),
          ),
        subtitle: `${focusLabel} workout is ready`,
        title: `Start ${focusLabel}`,
      };
    }
    if (onStartQuickWorkout) {
      const focus = recommendTodayWorkoutFocus(completedWorkouts);
      const focusLabel =
        TODAY_WORKOUT_FOCUSES.find((option) => option.id === focus)?.label ??
        "Push";
      const isFirstWorkout = completedWorkouts.length === 0;
      return {
        accessibilityLabel: isFirstWorkout
          ? "Create a new workout"
          : `Start ${focusLabel} workout`,
        eyebrow: isFirstWorkout ? "START HERE" : "READY TO GO",
        icon: isFirstWorkout ? ("add" as const) : ("play" as const),
        onPress: isFirstWorkout ? onAddWorkout : onStartQuickWorkout,
        subtitle: isFirstWorkout ? "Build or import one" : `${focusLabel} workout is ready`,
        title: isFirstWorkout ? "New workout" : `Start ${focusLabel}`,
      };
    }
    return {
      accessibilityLabel: "Add or schedule today's workout",
      eyebrow: "",
      icon: "barbell-outline" as const,
      onPress: onAddWorkout,
      subtitle: "Import or schedule one for today",
      title: "Start Today's Workout",
    };
  }, [
    activeWorkout,
    completedWorkouts,
    importedWorkouts,
    onAddWorkout,
    onOpenCompletedSession,
    onQuickStartWorkout,
    onResumeWorkout,
    onStartQuickStart,
    onStartQuickWorkout,
    onStartSession,
    suggestedFocusOverride,
    suggestedQuickStartOverride,
    suggestedSavedOverride,
    todayCompletedOnlyRest,
    todayCompletedWorkout,
    todayScheduledWorkout,
  ]);

  const recommendedQuickStart = useMemo(
    () => recommendTodayWorkoutFocus(completedWorkouts),
    [completedWorkouts],
  );

  const homeShortcutLinks = useMemo<HubQuickLink[]>(() => {
    const links: HubQuickLink[] = [];
    if (onOpenProgress) {
      links.push({
        hasNotif: progressHasNotif,
        iconName: "bar-chart-outline",
        label: "Progress",
        onPress: onOpenProgress,
      });
    }
    if (onOpenRecovery) {
      links.push({
        hasNotif: recoveryHasNotif,
        iconName: "heart-outline",
        label: "Recovery",
        onPress: onOpenRecovery,
      });
    }
    if (onOpenCoach) {
      links.push({
        iconName: "chatbubble-ellipses-outline",
        label: "Coach",
        onPress: onOpenCoach,
      });
    }
    links.push({
      hasNotif: savedHasNotif,
      iconName: "bookmark-outline",
      id: "saved_workouts",
      label: "Saved",
      onPress: onOpenSavedList,
    });
    return links;
  }, [
    onOpenCoach,
    onOpenProgress,
    onOpenRecovery,
    onOpenSavedList,
    progressHasNotif,
    recoveryHasNotif,
    savedHasNotif,
  ]);

  const showDailyPlan = Boolean(
    isViewingToday && onOpenNutrition && onOpenCardio,
  );

  const programDailyTasks = useMemo<HomeDailyPlanTask[]>(() => {
    if (!showDailyPlan || !onOpenNutrition || !onOpenCardio) {
      return [];
    }

    const focus = dailyDashboard?.today_workout ?? null;
    const currentWeekNumber = Math.max(1, Number(coachingMe?.current_week) || 1);
    const todaySwimFromProgram =
      isSwimProgram(coachingMe?.program)
        ? resolveSwimSessionForDate({
            program: coachingMe?.program,
            weekNumber: currentWeekNumber,
          })
        : null;
    const focusIsSwim =
      focus?.kind === "swim" ||
      focus?.workout?.kind === "swim" ||
      Boolean(focus?.workout?.swim);
    const focusIsWorkout =
      !focus?.kind || focus.kind === "workout" || focusIsSwim;
    const swimWorkout =
      focusIsSwim && focus?.state !== "rest" && focus?.state !== "unavailable"
        ? null
        : todaySwimFromProgram?.workout ?? null;
    const hasSwimToday =
      Boolean(focusIsSwim && focus && ["ready", "continue", "completed", "locked"].includes(focus.state)) ||
      Boolean(swimWorkout);
    const workoutIsDone =
      Boolean(todayStrengthCompletedWorkout) ||
      Boolean(focusIsWorkout && focus?.state === "completed");
    const workoutIsRest =
      !activeWorkout &&
      !workoutIsDone &&
      !hasSwimToday &&
      Boolean(focus?.state === "rest" || focus?.kind === "recovery");
    const workoutNeedsAttention =
      Boolean(activeWorkout || todayScheduledWorkout) ||
      Boolean(hasSwimToday && !workoutIsDone) ||
      Boolean(
        focusIsWorkout &&
          focus &&
          ["ready", "continue", "locked"].includes(focus.state),
      );
    const hasWorkoutQueued =
      Boolean(activeWorkout || todayScheduledWorkout) ||
      Boolean(hasSwimToday) ||
      Boolean(focusIsWorkout && focus?.workout);
    const swimDetailFromFocus = focus?.workout?.swim
      ? [
          swimDistanceLabel(
            focus.workout.swim.total_distance,
            focus.workout.swim.unit,
          ),
          focus.workout.swim.estimated_minutes
            ? `${focus.workout.swim.estimated_minutes} min`
            : "",
          focus.workout.swim.target_rpe != null
            ? `RPE ${focus.workout.swim.target_rpe}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const swimDetailFromProgram = swimWorkout
      ? swimSessionSubtitle(swimWorkout)
      : "";
    const workoutName = activeWorkout?.title
      || (hasSwimToday
        ? focus?.workout?.name || swimWorkout?.name || "Swim session"
        : null)
      || focus?.workout?.name
      || todayScheduledWorkout?.title
      || (workoutIsRest ? "Rest day" : "Start your workout");
    const workoutDetail = activeWorkout
      ? todayPrimaryAction.subtitle
      : workoutIsDone
        ? "Completed"
        : hasSwimToday
          ? swimDetailFromFocus ||
            swimDetailFromProgram ||
            (focus?.workout?.exercise_count
              ? `${focus.workout.exercise_count} sets`
              : "Open swim session")
        : workoutIsRest
          ? "Recovery day - optional movement"
          : focus?.workout?.exercise_count
            ? `${focus.workout.exercise_count} exercises`
            : todayScheduledWorkout
              ? `${todayScheduledWorkout.metaLeft} · ${todayScheduledWorkout.metaRight}`
              : "Tap to begin";

    const dashboardNutritionTargets = (
      dailyDashboard?.daily_targets?.items ?? []
    ).filter((item) => item.key === "calories" || item.key === "protein");
    const nutritionTargets =
      dashboardNutritionTargets.length > 0
        ? dashboardNutritionTargets
        : [
            dailyNutrition?.targets?.calories
              ? {
                  current: dailyNutrition.today.totals.calories,
                  key: "calories",
                  on_track:
                    dailyNutrition.today.totals.calories >=
                    dailyNutrition.targets.calories * 0.9,
                  target: dailyNutrition.targets.calories,
                  unit: "",
                }
              : null,
            dailyNutrition?.targets?.protein_g
              ? {
                  current: dailyNutrition.today.totals.protein_g,
                  key: "protein",
                  on_track:
                    dailyNutrition.today.totals.protein_g >=
                    dailyNutrition.targets.protein_g * 0.9,
                  target: dailyNutrition.targets.protein_g,
                  unit: "g",
                }
              : null,
          ].filter(
            (
              item,
            ): item is {
              current: number;
              key: string;
              on_track: boolean;
              target: number;
              unit: string;
            } => Boolean(item),
          );
    const nutritionOnTrack =
      nutritionTargets.length > 0 &&
      nutritionTargets.every((item) => item.on_track);
    const nutritionHasProgress = nutritionTargets.some((item) => item.current > 0);
    const nutritionDetail =
      nutritionTargets.length === 0
        ? "Open nutrition plan"
        : nutritionOnTrack
          ? "On track"
          : nutritionHasProgress
            ? nutritionTargets
                .map((item) => {
                  const unit = item.key === "protein" ? "g" : " cal";
                  return `${Math.round(item.current)}/${Math.round(item.target)}${unit}`;
                })
                .join(" · ")
            : nutritionTargets
                .map((item) => {
                  const unit = item.key === "protein" ? "g protein" : " calories";
                  return `${Math.round(item.target)}${unit}`;
                })
                .join(" · ");

    const programWeek =
      coachingMe?.program?.weeks.find(
        (week) => Number(week.week) === currentWeekNumber,
      ) ??
      coachingMe?.program?.weeks[currentWeekNumber - 1] ??
      coachingMe?.program?.weeks[0] ??
      null;
    const todayWeekday = (new Date().getDay() + 6) % 7;
    const prescribedCardio =
      programWeek?.cardio?.find((session) => session.weekday === todayWeekday) ??
      null;
    const focusedCardio =
      focus?.kind === "cardio" && focus.cardio?.modality ? focus.cardio : null;
    const cardioId = prescribedCardio?.id ?? focusedCardio?.id ?? null;
    const cardioIsDone =
      Boolean(todayCardioCompletedWorkout || focusedCardio?.completed) ||
      Boolean(
        cardioId &&
          isCardioSessionLoggedOnDate(
            cardioId,
            coachingMe?.cardio_logs,
            currentWeekNumber,
            todayIso,
          ),
      );
    const cardioModality =
      prescribedCardio?.modality ?? focusedCardio?.modality ?? null;
    const cardioMinutes =
      prescribedCardio?.duration_min ?? focusedCardio?.duration_min ?? null;
    const weeklyCardioMinutes = (coachingMe?.cardio_logs ?? [])
      .filter((log) => Number(log.program_week) === currentWeekNumber)
      .reduce(
        (total, log) => total + Math.max(0, Number(log.duration_min) || 0),
        0,
      );
    const weeklyCardioTarget = programWeek?.cardio_target?.total_minutes ?? null;
    const cardioDetail = cardioIsDone
      ? "Completed"
      : cardioModality
        ? `${cardioModality}${cardioMinutes ? ` · ${cardioMinutes} min` : ""}`
        : weeklyCardioTarget
          ? `${weeklyCardioMinutes}/${weeklyCardioTarget} min this week`
          : "Not scheduled today";

    return [
      {
        detail: workoutDetail,
        icon: activeWorkout
          ? "play"
          : workoutIsRest
            ? "moon-outline"
            : hasSwimToday
              ? "water-outline"
              : "barbell-outline",
        key: "workout",
        label: workoutName,
        onPress: activeWorkout
          ? onResumeWorkout
          : todayStrengthCompletedWorkout
            ? () => onOpenCompletedSession(todayStrengthCompletedWorkout)
            : hasSwimToday && hasCoachingProgram && onOpenCoachingSection
              ? () => onOpenCoachingSection("today")
              : todayScheduledWorkout
                ? () => onStartSession(todayScheduledWorkout)
                : hasCoachingProgram && onOpenCoachingSection
                  ? () => onOpenCoachingSection("today")
                  : onAddWorkout,
        // Rest days never own the orange UP NEXT - that slot is workout-only.
        state: workoutIsDone
          ? "done"
          : workoutIsRest
            ? "neutral"
            : workoutNeedsAttention || !hasWorkoutQueued
              ? "attention"
              : "neutral",
      },
      {
        detail: nutritionDetail,
        icon: "nutrition-outline",
        key: "nutrition",
        label: "Nutrition",
        onPress:
          hasCoachingProgram && onOpenCoachingSection
            ? () => onOpenCoachingSection("fuel")
            : onOpenNutrition,
        state:
          nutritionTargets.length === 0
            ? "neutral"
            : nutritionOnTrack
              ? "on_track"
              : "attention",
      },
      {
        detail: cardioDetail,
        icon: "pulse-outline",
        key: "cardio",
        label: "Cardio",
        onPress: todayCardioCompletedWorkout
          ? () => onOpenCompletedSession(todayCardioCompletedWorkout)
          : prescribedCardio || focusedCardio
            ? hasCoachingProgram && onOpenCoachingSection
              ? () =>
                  onOpenCoachingSection(focusedCardio ? "today" : "plan")
              : () => onOpenCardio?.()
            : // Nothing scheduled — open the cardio logger, don't dump into Plan.
              () => onOpenCardio?.(),
        state: cardioIsDone
          ? "done"
          : prescribedCardio || focusedCardio
            ? "attention"
            : "neutral",
      },
    ];
  }, [
    activeWorkout,
    coachingMe,
    dailyDashboard,
    dailyNutrition,
    hasCoachingProgram,
    onAddWorkout,
    onOpenCardio,
    onOpenCoachingSection,
    onOpenCompletedSession,
    onOpenNutrition,
    onResumeWorkout,
    onStartSession,
    showDailyPlan,
    todayIso,
    todayCardioCompletedWorkout,
    todayPrimaryAction.subtitle,
    todayScheduledWorkout,
    todayStrengthCompletedWorkout,
  ]);

  const showAssignedByCoach =
    Boolean(assignedByCoachName?.trim()) &&
    isViewingToday &&
    Boolean(todayScheduledWorkout) &&
    !todayCompletedWorkout &&
    !activeWorkout &&
    isCoachingProgramWorkout(todayScheduledWorkout!);

  // Nothing planned today and the suggestion was dismissed: the date header and
  // the create/library/schedule actions merge into one card.
  const showTodayCleanEmpty =
    isViewingToday && showTodaySecondaryActions && hubSuggestionDismissed;

  return (
    <ScrollView
      refreshControl={
        onPullToRefresh ? (
          <RefreshControl
            colors={[accent]}
            onRefresh={handlePullToRefresh}
            refreshing={pullRefreshing}
            tintColor={accent}
          />
        ) : undefined
      }
      style={styles.container}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[
        styles.content,
        styles.hubScrollContent,
        hubBottomTab === "menu"
          ? { flexGrow: 1, paddingBottom: 0 }
          : { paddingBottom: Math.max(0, tabBarScrollPad - 48) },
      ]}
      overScrollMode="never"
      showsVerticalScrollIndicator={false}
    >
      <View
        style={[
          styles.hubTopShell,
          {
            paddingTop: hubHeaderLayout.headerPaddingTop,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>Workouts</Text>
          <View style={styles.headerActions}>
            {onOpenSettings ? (
              <Pressable
                accessibilityLabel="Settings"
                accessibilityRole="button"
                hitSlop={10}
                onPress={onOpenSettings}
                style={({ pressed }) => [
                  styles.headerIconButton,
                  pressed ? styles.bentoPressed : null,
                ]}
              >
                <BlurView
                  intensity={Platform.OS === "ios" ? 58 : 36}
                  pointerEvents="none"
                  tint={theme.mode === "dark" ? "dark" : "light"}
                  style={StyleSheet.absoluteFillObject}
                  {...(Platform.OS === "android"
                    ? { experimentalBlurMethod: "dimezisBlurView" as const }
                    : null)}
                />
                <View pointerEvents="none" style={styles.glassTint} />
                <Ionicons color={theme.colors.textPrimary} name="settings-outline" size={22} />
              </Pressable>
            ) : null}
            {onOpenNotifications ? (
              <NotificationBellButton
                compact
                glass
                onPress={onOpenNotifications}
                themeMode={themeMode}
                unreadCount={notificationUnreadCount}
              />
            ) : null}
          </View>
        </View>

        {accessToken && onOpenPublicLives ? (
          <PublicLiveBanner
            accessToken={accessToken}
            themeMode={themeMode}
            onOpen={onOpenPublicLives}
            style={styles.hubPublicLiveBanner}
          />
        ) : null}

        {messageCoach && (messageCoach.preview || messageCoach.isLive) ? (
          <HubMessageCoachBanner
            coachName={messageCoach.coachName}
            preview={messageCoach.preview}
            isLive={messageCoach.isLive}
            onPress={messageCoach.onPress}
            themeMode={themeMode}
            style={styles.hubMessageCoachBanner}
          />
        ) : null}

        <View style={styles.calendarSection}>
          <View style={isViewingToday ? styles.dateEmptyMergedCard : null}>
            {!isViewingToday || !showDailyPlan ? (
              <View style={styles.dateHeaderRow}>
                <View style={styles.dateHeaderCopy}>
                  {!isViewingToday ? (
                    <Text style={[styles.dateHeaderTitle, { color: accent }]}>
                      {`${MONTH_LABELS_LONG[selectedDateObject.getMonth()]} ${selectedDateObject.getDate()}`}
                    </Text>
                  ) : null}
                  <Text style={styles.dateHeaderMeta} translate={false}>
                    {WEEKDAY_LABELS_LONG[selectedDateObject.getDay()]}
                    {isViewingToday
                      ? `, ${MONTH_LABELS_LONG[selectedDateObject.getMonth()]} ${selectedDateObject.getDate()}`
                      : ""}
                    {selectionHasPlans || selectionHasLogs
                      ? ` · ${selectedDayStatusLabel}`
                      : ""}
                  </Text>
                </View>
                <View style={styles.dateHeaderActions}>
                  {!isViewingToday ? (
                    <Pressable
                      accessibilityLabel="Go to today"
                      accessibilityRole="button"
                      hitSlop={6}
                      onPress={handleGoToToday}
                      style={({ pressed }) => [
                        styles.todayButton,
                        { borderColor: accent },
                        pressed && styles.bentoPressed,
                      ]}
                    >
                      <Text style={[styles.todayButtonText, { color: accent }]}>
                        Today
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Schedule workout"
                    hitSlop={10}
                    onPress={() => onOpenScheduleWorkout(selectedDate)}
                    style={({ pressed }) => [
                      styles.dateHeaderIconButton,
                      pressed ? styles.bentoPressed : null,
                    ]}
                  >
                    <Ionicons
                      color={theme.colors.textPrimary}
                      name="calendar-outline"
                      size={22}
                    />
                  </Pressable>
                </View>
              </View>
            ) : null}

            {isViewingToday && showDailyPlan ? (
              <ProgramDailyPlanCard
                dateLabel={`${WEEKDAY_LABELS_LONG[selectedDateObject.getDay()]}, ${
                  MONTH_LABELS_LONG[selectedDateObject.getMonth()]
                } ${selectedDateObject.getDate()}`}
                loggingRestDay={loggingRestDay}
                onLogRestDay={
                  showLogRestDayButton && onLogRestDay
                    ? confirmLogRestDay
                    : undefined
                }
                programName={
                  dailyDashboard?.header?.program_name?.trim() ||
                  coachingMe?.program?.name?.trim() ||
                  null
                }
                tasks={programDailyTasks}
                theme={theme}
                weekNumber={coachingMe?.current_week ?? null}
              />
            ) : isViewingToday && !showTodayCleanEmpty ? (
              activeWorkout ? (
                <ResumeWorkoutRow
                  activeWorkout={activeWorkout}
                  onDiscardWorkout={onDiscardWorkout}
                  onEndWorkout={onEndWorkout}
                  onPress={onResumeWorkout}
                  onSwapQuickStart={onSwapQuickStart}
                  onSwapWorkout={onSwapWorkout}
                  recommendedQuickStart={recommendedQuickStart}
                  savedWorkouts={importedWorkouts}
                  scheduledWorkouts={scheduledWorkouts}
                  theme={theme}
                  userId={userId}
                />
              ) : todayCompletedOnlyRest && todayCompletedWorkout ? (
                <CompletedTodayWorkoutRow
                  onPress={() => onOpenCompletedSession(todayCompletedWorkout)}
                  theme={theme}
                  workout={todayCompletedWorkout}
                />
              ) : (
                <HubPrimaryActions
                  assignedByCoachName={assignedByCoachName}
                  onDiscardWorkout={onDiscardWorkout}
                  onEndWorkout={onEndWorkout}
                  onOpenOptions={
                    showTodaySuggestionCard ? () => openSuggestionSheet("menu") : undefined
                  }
                  onPressPrimary={todayPrimaryAction.onPress}
                  primaryAccessibilityLabel={todayPrimaryAction.accessibilityLabel}
                  primaryEyebrow={todayPrimaryAction.eyebrow}
                  primaryIcon={todayPrimaryAction.icon}
                  primarySubtitle={todayPrimaryAction.subtitle}
                  primaryTitle={todayPrimaryAction.title}
                  showAssignedByCoach={showAssignedByCoach}
                  theme={theme}
                />
              )
            ) : null}

            {/* Outside the plan card: only when Today's plan isn't shown. */}
            {showLogRestDayButton && onLogRestDay && !showDailyPlan ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Log rest day"
                accessibilityState={{ disabled: loggingRestDay }}
                disabled={loggingRestDay}
                onPress={confirmLogRestDay}
                style={({ pressed }) => [
                  styles.logRestDayButton,
                  pressed && !loggingRestDay
                    ? styles.logRestDayButtonPressed
                    : null,
                  loggingRestDay ? styles.logRestDayButtonDisabled : null,
                ]}
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="moon-outline"
                  size={16}
                />
                <Text style={styles.logRestDayButtonLabel}>
                  {loggingRestDay ? "Logging rest day…" : "Log rest day"}
                </Text>
              </Pressable>
            ) : null}

          </View>
        </View>
      </View>

      {completedWorkoutsError ? (
        <FeedbackCard
          actionLabel="Try again"
          body={completedWorkoutsError}
          icon="alert-circle-outline"
          onAction={onRetry}
          theme={theme}
          title="Couldn't load workout history"
        />
      ) : null}

      <WorkoutOptionsSheet
        initialStep={suggestionSheetStep}
        mode="suggestion"
        onClose={closeSuggestionSheet}
        onDiscard={handleDismissTodaySuggestion}
        onPickSwapQuickStart={
          onStartQuickStart ? handlePickQuickStartFromSuggestion : undefined
        }
        onPickSwapWorkout={handlePickSavedFromSuggestion}
        recommendedQuickStart={recommendedQuickStart}
        savedWorkouts={importedWorkouts}
        scheduledWorkouts={scheduledWorkouts}
        themeMode={theme.mode}
        userId={userId}
        visible={suggestionSheetVisible}
        workoutTitle={todaySuggestionTitle}
      />

      <View
        style={[
          styles.homeSections,
          hubBottomTab === "menu" ? styles.homeSectionsMenuDock : null,
        ]}
      >
        <View style={styles.hubMenuControls}>
          <View style={styles.hubMenuTabs}>
            <HubBottomTabBar
              activeTab={hubBottomTab}
              onTabChange={setHubBottomTab}
              theme={theme}
            />
          </View>
          <Pressable
            accessibilityLabel="Create workout"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onAddWorkout}
            style={({ pressed }) => [
              styles.hubCreateButton,
              pressed ? styles.bentoPressed : null,
            ]}
          >
            <BlurView
              intensity={Platform.OS === "ios" ? 58 : 36}
              pointerEvents="none"
              tint={theme.mode === "dark" ? "dark" : "light"}
              style={StyleSheet.absoluteFillObject}
              {...(Platform.OS === "android"
                ? { experimentalBlurMethod: "dimezisBlurView" as const }
                : null)}
            />
            <View pointerEvents="none" style={styles.glassTintStrong} />
            <Ionicons color={theme.colors.textPrimary} name="add" size={24} />
          </Pressable>
        </View>

        {hubBottomTab === "menu" ? (
          <HubQuickLinksList
            bottomPad={tabBarScrollPad}
            links={homeShortcutLinks}
            onSpotlightLinkMeasured={onSavedWorkoutsCardMeasured}
            spotlightLinkId="saved_workouts"
            theme={theme}
            tourSpotlightsLink={tourSpotlightsSavedWorkoutsCard}
          />
        ) : hubBottomTab === "upcoming" ? (
          <View style={styles.hubBottomTabPanel}>
            {scheduleLoadingCold ? (
              <FeedbackCard
                body="Loading your scheduled workouts."
                isLoading
                theme={theme}
                title="Loading schedule"
              />
            ) : scheduledError && scheduledWorkouts.length === 0 ? (
              <FeedbackCard
                actionLabel="Try Again"
                body={scheduledError}
                icon="alert-circle-outline"
                onAction={onRetry}
                theme={theme}
                title="Couldn't load your schedule"
              />
            ) : nextUpcomingWorkout ? (
              <View style={styles.hubBottomUpcomingBlock}>
                <WorkoutCard
                  accent="scheduled"
                  onOpen={() => onOpenWorkout(nextUpcomingWorkout)}
                  onViewed={() =>
                    onWorkoutCardViewed?.({
                      ...getWorkoutEventContextFromRoutine(
                        nextUpcomingWorkout,
                        "hub_scheduled",
                      ),
                      cardType: "upcoming",
                      tab: "saved",
                    })
                  }
                  onRemove={
                    nextUpcomingWorkout.scheduledWorkoutId
                      ? () =>
                          onUnschedule(
                            nextUpcomingWorkout.scheduledWorkoutId ||
                              nextUpcomingWorkout.id,
                          )
                      : undefined
                  }
                  onReschedule={
                    nextUpcomingWorkout.scheduledWorkoutId
                      ? () => onRescheduleScheduledWorkout(nextUpcomingWorkout)
                      : undefined
                  }
                  onStart={() => onStartSession(nextUpcomingWorkout)}
                  removeLabel="Unschedule"
                  routine={nextUpcomingWorkout}
                  theme={theme}
                />
              </View>
            ) : (
              <View style={styles.hubUpcomingEmpty}>
                <View style={styles.hubUpcomingEmptyIcon}>
                  <Ionicons
                    color={theme.colors.textSecondary}
                    name="calendar-outline"
                    size={22}
                  />
                </View>
                <View style={styles.hubUpcomingEmptyCopy}>
                  <Text style={styles.hubUpcomingEmptyTitle}>
                    Nothing upcoming
                  </Text>
                  <Text style={styles.hubUpcomingEmptyBody} numberOfLines={1}>
                    Schedule any day, we&apos;ll keep it here.
                  </Text>
                </View>
                <Pressable
                  accessibilityLabel="Schedule workout"
                  accessibilityRole="button"
                  onPress={() => onOpenScheduleWorkout(selectedDate)}
                  style={({ pressed }) => [
                    styles.hubUpcomingEmptyButton,
                    pressed ? styles.hubUpcomingEmptyButtonPressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.textPrimary}
                    name="add"
                    size={16}
                  />
                  <Text style={styles.hubUpcomingEmptyButtonText}>
                    Schedule workout
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : null}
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
    hubScrollContent: {
      gap: 0,
      paddingTop: 0,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 0,
      gap: 0,
    },
    hubTopShell: {
      gap: 0,
      marginHorizontal: -20,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 12,
      borderBottomLeftRadius: 28,
      borderBottomRightRadius: 28,
      backgroundColor: theme.colors.hubShellTop,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : "rgba(18, 18, 18, 0.06)",
      overflow: "hidden",
    },
    hubPublicLiveBanner: {
      marginTop: 10,
      marginBottom: 14,
    },
    hubMessageCoachBanner: {
      marginTop: 4,
      marginBottom: 14,
    },
    hubMessageCoachBelowRank: {
      marginTop: 6,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 2,
      marginTop: 0,
      marginBottom: 10,
    },
    titleBlock: {
      gap: 2,
      flex: 1,
      
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingTop: 0,
    },
    headerIconButton: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: "transparent",
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.30)"
          : "rgba(20, 32, 85, 0.16)",
      ...theme.shadows.softCard,
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(255, 255, 255, 0.52)",
    },
    glassTintStrong: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.18)"
          : "rgba(255, 255, 255, 0.72)",
    },
    headerScheduleButton: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 130, 56, 0.26)"
          : "rgba(71, 88, 240, 0.10)",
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
      fontSize: 32,
      lineHeight: 36,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.2,
    },
    workoutThumb: {
      width: 52,
      height: 52,
      borderRadius: 14,
      backgroundColor: theme.mode === "dark" ? "#1A1A1A" : "#F0F0F0",
      overflow: "hidden",
      flexShrink: 0,
    },
    workoutThumbImage: {
      width: 52,
      height: 52,
    },

    bentoPressed: {
      opacity: 0.92,
      transform: [{ scale: 0.99 }],
    },
    hubCardPressed: {
      opacity: 0.94,
      transform: [{ scale: 0.988 }],
    },
    hubCardText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    hubCardTitle: {
      color: theme.mode === "dark" ? "#FFFFFF" : theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 17,
      letterSpacing: -0.3,
    },
    hubCardSub: {
      color:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.72)"
          : theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
    },

    resumeWorkoutShell: {
      position: "relative",
    },
    resumeWorkoutCard: {
      position: "relative",
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingTop: 13,
      paddingBottom: 12,
      paddingRight: 36,
      borderWidth: 1.5,
      ...theme.shadows.softCard,
    },
    resumeWorkoutCardPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.992 }],
    },
    resumeWorkoutBody: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingRight: 18,
    },
    resumeWorkoutChevron: {
      position: "absolute",
      right: 16,
      bottom: 16,
    },
    resumeWorkoutIconWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      flexShrink: 0,
      ...theme.shadows.primary,
    },
    resumeWorkoutCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    resumeWorkoutEyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 9,
      lineHeight: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    resumeWorkoutTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.25,
    },
    resumeWorkoutMeta: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    resumeWorkoutMenuButton: {
      position: "absolute",
      top: 12,
      right: 12,
      zIndex: 2,
      alignItems: "center",
      justifyContent: "center",
      padding: 4,
    },
    resumeWorkoutMenuButtonPressed: {
      opacity: 0.72,
    },
    resumeWorkoutProgressTrack: {
      height: 4,
      borderRadius: 999,
      overflow: "hidden",
      marginTop: 8,
    },
    resumeWorkoutProgressFill: {
      height: "100%",
      borderRadius: 999,
      minWidth: 0,
    },

    // Date header + today's primary card / empty actions share one block.
    dateEmptyMergedCard: {
      borderRadius: 18,
      paddingHorizontal: 2,
      paddingTop: 2,
      paddingBottom: 2,
      backgroundColor: "transparent",
      gap: 8,
    },
    todayWorkoutCard: {
      borderRadius: 22,
      padding: 16,
      gap: 14,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    completedTodayCard: {
      borderRadius: 22,
      padding: 16,
      gap: 12,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(255, 111, 34, 0.22)",
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    completedTodayEyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    completedTodayMainRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    completedTodayIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    completedTodayStatsRow: {
      flexDirection: "row",
      alignItems: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      paddingTop: 12,
      marginTop: 2,
    },
    completedTodayStat: {
      flex: 1,
      alignItems: "center",
      gap: 2,
    },
    completedTodayStatDivider: {
      width: 1,
      alignSelf: "stretch",
      backgroundColor: theme.colors.borderSoft,
    },
    completedTodayStatLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    completedTodayStatValue: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    todayWorkoutBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(255, 111, 34, 0.12)",
    },
    todayWorkoutBadgeDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
    },
    todayWorkoutBadgeText: {
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    creatorSpotlightEyebrowRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    creatorSpotlightDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    creatorSpotlightEyebrow: {
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 1.2,
    },
    todayHubCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 22,
      paddingVertical: 15,
      paddingHorizontal: 16,
      marginBottom: 0,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    dayHeroSection: {
      gap: 12,
      paddingTop: 0,
      paddingBottom: 0,
    },
    // Rank banner sits in the gap below the top shell.
    hubRankBannerBridge: {
      marginTop: 12,
      marginBottom: 16,
      flexShrink: 0,
    },
    hubPrimaryActions: {
      gap: 10,
    },
    hubPrimarySecondaryRow: {
      flexDirection: "row",
      gap: 8,
    },
    hubPrimarySecondaryButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: 12,
      paddingVertical: 10,
      minHeight: 42,
      borderWidth: 1.5,
      backgroundColor:
        theme.mode === "dark" ? "#111111" : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
    },
    hubPrimarySecondaryButtonPressed: {
      opacity: 0.82,
    },
    hubPrimarySecondaryLabel: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    hubPrimaryCardShell: {
      position: "relative",
      borderRadius: theme.radii.large,
      marginBottom: 3,
      ...Platform.select({
        ios: {
          shadowColor: theme.mode === "dark" ? BRAND_ORANGE : "#4758F0",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: theme.mode === "dark" ? 0.45 : 0.32,
          shadowRadius: 16,
        },
        android: {
          elevation: 10,
          shadowColor: theme.mode === "dark" ? BRAND_ORANGE : "#4758F0",
        },
        default: {},
      }),
    },
    hubPrimaryCardShellPressed: {
      transform: [{ translateY: 2 }],
      ...Platform.select({
        ios: {
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: theme.mode === "dark" ? 0.28 : 0.2,
          shadowRadius: 8,
        },
        android: {
          elevation: 4,
        },
        default: {},
      }),
    },
    hubPrimaryLedge: {
      ...StyleSheet.absoluteFillObject,
      top: 4,
      borderRadius: theme.radii.large,
    },
    hubPrimaryMenuButton: {
      alignItems: "center",
      justifyContent: "center",
      padding: 4,
    },
    hubPrimaryMenuButtonPressed: {
      opacity: 0.72,
    },
    hubPrimaryRightRail: {
      position: "absolute",
      top: 14,
      right: 14,
      bottom: 14,
      zIndex: 2,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 24,
    },
    hubPrimaryRightRailWithMenu: {
      justifyContent: "space-between",
      gap: 12,
    },
    hubPrimaryChevronSlot: {
      alignItems: "center",
      justifyContent: "center",
      padding: 2,
    },
    hubPrimaryGradient: {
      position: "relative",
      paddingVertical: 16,
      paddingHorizontal: 16,
      paddingRight: 40,
      paddingBottom: 18,
      borderRadius: theme.radii.large,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.22)",
      borderBottomColor: "rgba(0, 0, 0, 0.18)",
    },
    hubPrimaryGradientCompact: {
      minHeight: 92,
      paddingVertical: 20,
      paddingHorizontal: 18,
      paddingRight: 42,
      paddingBottom: 22,
    },
    hubPrimaryGloss: {
      ...StyleSheet.absoluteFillObject,
    },
    hubPrimaryBody: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingRight: 18,
      zIndex: 1,
    },
    hubPrimaryBodyCompact: {
      gap: 16,
      paddingRight: 18,
    },
    hubPrimaryIconWrap: {
      width: 46,
      height: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.28)",
      borderBottomColor: "rgba(0, 0, 0, 0.12)",
      flexShrink: 0,
    },
    hubPrimaryIconWrapCompact: {
      width: 52,
      height: 52,
      borderRadius: 15,
    },
    hubPrimaryCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    hubPrimaryCopyCompact: {
      gap: 2,
    },
    hubPrimaryEyebrow: {
      color: "rgba(255, 255, 255, 0.82)",
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
    },
    hubPrimaryTitle: {
      color: "#FFFFFF",
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    hubPrimaryTitleCompact: {
      fontSize: 18,
      lineHeight: 22,
      letterSpacing: -0.35,
    },
    hubPrimarySub: {
      color: "rgba(255, 255, 255, 0.82)",
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    hubPrimarySubCompact: {
      fontSize: 12,
      lineHeight: 16,
    },
    hubScheduleUnderPrimary: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    hubAssignedByInline: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      letterSpacing: -0.1,
      paddingHorizontal: 4,
    },
    homeSections: {
      gap: 14,
      paddingTop: 14,
    },
    homeSectionsMenuDock: {
      flexGrow: 1,
    },
    hubMenuControls: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    hubMenuTabs: {
      flex: 1,
      minWidth: 0,
    },
    hubCreateButton: {
      width: 42,
      height: 42,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.34)"
          : "rgba(20, 32, 85, 0.12)",
      ...theme.shadows.softCard,
    },
    dailyPlanCard: {
      gap: 13,
      padding: 15,
      borderRadius: 24,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.12)"
          : theme.colors.borderSoft,
      overflow: "hidden",
      backgroundColor: "transparent",
      ...theme.shadows.softCard,
    },
    dailyPlanHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    dailyPlanHeaderCopy: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    dailyPlanEyebrow: {
      color: getBrandAccent(theme),
      fontSize: 9,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1.25,
    },
    dailyPlanTitle: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: -0.9,
    },
    dailyPlanProgram: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    dailyPlanProgress: {
      flexDirection: "row",
      gap: 5,
    },
    dailyPlanProgressSegment: {
      flex: 1,
      height: 4,
      borderRadius: 999,
    },
    dailyPlanProgressSegmentComplete: {
      backgroundColor: theme.colors.success,
    },
    dailyPlanProgressSegmentNeutral: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.13)"
          : "rgba(20, 32, 85, 0.12)",
    },
    dailyPlanPrimaryShell: {
      borderRadius: 20,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    dailyPlanPrimary: {
      minHeight: 96,
      paddingHorizontal: 15,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    dailyPlanPrimaryIcon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
    },
    dailyPlanPrimaryCopy: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    dailyPlanPrimaryEyebrow: {
      color: "rgba(255, 255, 255, 0.76)",
      fontSize: 9,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1.25,
    },
    dailyPlanPrimaryTitle: {
      color: "#FFFFFF",
      fontSize: 19,
      lineHeight: 23,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: -0.55,
    },
    dailyPlanPrimaryDetail: {
      color: "rgba(255, 255, 255, 0.82)",
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    dailyPlanPrimaryArrow: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(20, 8, 2, 0.18)",
    },
    dailyPlanAllDone: {
      minHeight: 58,
      paddingHorizontal: 13,
      borderRadius: 17,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.08)"
          : "rgba(22, 163, 74, 0.07)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.18)"
          : "rgba(22, 163, 74, 0.15)",
    },
    dailyPlanAllDoneIcon: {
      width: 30,
      height: 30,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.14)"
          : "rgba(22, 163, 74, 0.11)",
    },
    dailyPlanAllDoneText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dailyPlanRestDayButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      minHeight: 40,
      borderRadius: 14,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "#161616" : theme.colors.surfaceMuted,
    },
    dailyPlanRestDayButtonPressed: {
      opacity: 0.82,
    },
    dailyPlanRestDayButtonDisabled: {
      opacity: 0.55,
    },
    dailyPlanRestDayButtonLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    dailyPlanTaskGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    dailyPlanTaskPair: {
      width: "100%",
      flexDirection: "row",
      gap: 0,
      borderRadius: 17,
      overflow: "hidden",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.09)"
          : theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.065)"
          : "rgba(255, 255, 255, 0.58)",
    },
    dailyPlanTask: {
      width: "48.8%",
      minHeight: 98,
      padding: 11,
      borderRadius: 17,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.09)"
          : theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.065)"
          : "rgba(255, 255, 255, 0.58)",
      gap: 4,
    },
    dailyPlanTaskPaired: {
      width: "auto",
      flex: 1,
      borderWidth: 0,
      borderRadius: 0,
    },
    dailyPlanTaskPairedLeading: {
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.09)"
          : theme.colors.borderSoft,
    },
    dailyPlanTaskWide: {
      width: "100%",
      minHeight: 66,
      justifyContent: "center",
    },
    dailyPlanTaskWideContent: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    dailyPlanTaskWideCopy: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    dailyPlanTaskPositive: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.16)"
          : "rgba(22, 163, 74, 0.14)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.06)"
          : "rgba(22, 163, 74, 0.05)",
    },
    dailyPlanTaskTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 2,
    },
    dailyPlanTaskIcon: {
      width: 31,
      height: 31,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
    },
    dailyPlanTaskIconPositive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(74, 222, 128, 0.12)"
          : "rgba(22, 163, 74, 0.09)",
    },
    dailyPlanTaskIconNeutral: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : "rgba(20, 32, 85, 0.06)",
    },
    dailyPlanTaskLabel: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    dailyPlanTaskDetail: {
      color: theme.colors.textSecondary,
      fontSize: 10,
      lineHeight: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    dailyPlanTaskDetailPositive: {
      color: theme.colors.success,
    },
    hubQuickLinksGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      marginHorizontal: -20,
      marginTop: "auto",
      alignSelf: "stretch",
      flexShrink: 0,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      overflow: "hidden",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      backgroundColor: "transparent",
    },
    hubQuickLinkTile: {
      borderRadius: 0,
      backgroundColor: "transparent",
      borderColor: theme.colors.borderSoft,
    },
    hubQuickLinkTileCompact: {
      width: "50%",
      flexGrow: 0,
      flexShrink: 0,
      minHeight: 112,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    hubQuickLinkTileBorderRight: {
      borderRightWidth: StyleSheet.hairlineWidth,
    },
    hubQuickLinkTileBorderBottom: {
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    hubQuickLinkIcon: {
      width: 40,
      height: 40,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.13)"
          : "rgba(255, 255, 255, 0.7)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.16)"
          : "rgba(20, 32, 85, 0.08)",
    },
    hubQuickLinkBadge: {
      position: "absolute",
      top: -2,
      right: -2,
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: theme.mode === "dark" ? "#A3A3A3" : "#6B7280",
      borderWidth: 2,
      borderColor: theme.mode === "dark" ? "#141414" : theme.colors.surface,
    },
    hubQuickLinkLabel: {
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
      textAlign: "center",
    },
    hubQuickLinkCount: {
      position: "absolute",
      top: -5,
      right: -8,
      minWidth: 20,
      height: 20,
      paddingHorizontal: 5,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.mode === "dark" ? "#737373" : "#6B7280",
    },
    hubQuickLinkCountText: {
      color: "#FFFFFF",
      fontSize: 9,
      lineHeight: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    hubBottomPanel: {
      // Pin under hub content when the page is short; do not flex-grow
      // (that created empty scrollable regions above/below the panel).
      marginTop: "auto",
      flexShrink: 0,
      alignSelf: "stretch",
      marginHorizontal: -20,
      paddingTop: 6,
      paddingHorizontal: 20,
      borderTopLeftRadius: 32,
      borderTopRightRadius: 32,
      overflow: "hidden",
      backgroundColor: theme.colors.hubShellTop,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : "rgba(18, 18, 18, 0.05)",
      ...Platform.select({
        ios: {
          shadowColor: "#000",
          shadowOffset: { width: 0, height: -4 },
          shadowOpacity: theme.mode === "dark" ? 0.28 : 0.06,
          shadowRadius: 16,
        },
        android: {
          elevation: 12,
        },
      }),
    },
    hubBottomPanelInner: {
      gap: 6,
      paddingBottom: 8,
    },
    logRestDayButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 14,
      paddingVertical: 12,
      minHeight: 46,
      borderWidth: 1.5,
      backgroundColor:
        theme.mode === "dark" ? "#111111" : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
    },
    logRestDayButtonPressed: {
      opacity: 0.82,
    },
    logRestDayButtonDisabled: {
      opacity: 0.55,
    },
    logRestDayButtonLabel: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    hubBottomTabBar: {
      flexDirection: "row",
      padding: 2,
      borderRadius: 14,
      minHeight: 42,
      overflow: "hidden",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : "rgba(15, 23, 42, 0.05)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.16)"
          : "rgba(20, 32, 85, 0.08)",
    },
    hubBottomTabItem: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingVertical: 8,
      borderRadius: 12,
      overflow: "hidden",
    },
    hubBottomTabItemActive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(255, 255, 255, 0.68)",
    },
    hubBottomTabItemPressed: {
      opacity: 0.85,
    },
    hubBottomTabLabel: {
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 12,
      letterSpacing: -0.2,
      color: theme.colors.textMuted,
    },
    hubBottomTabLabelActive: {
      color: theme.colors.textPrimary,
    },
    hubBottomTabPanel: {
      gap: 10,
    },
    hubAssignedByCoach: {
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    hubBottomUpcomingBlock: {
      gap: 10,
    },
    hubUpcomingEmpty: {
      minHeight: 132,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 18,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.mode === "dark" ? "#141414" : theme.colors.surface,
    },
    hubUpcomingEmptyIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
    },
    hubUpcomingEmptyCopy: {
      alignItems: "center",
      gap: 4,
      maxWidth: 260,
    },
    hubUpcomingEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    hubUpcomingEmptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    hubUpcomingEmptyButton: {
      marginTop: 2,
      minHeight: 38,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? "rgba(255,255,255,0.14)" : theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,255,255,0.08)" : theme.colors.surfaceMuted,
    },
    hubUpcomingEmptyButtonPressed: {
      opacity: 0.85,
    },
    hubUpcomingEmptyButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    todayHubEyebrowRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    todayHubEyebrowRight: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
    },
    todayHubIconWrap: {
      width: 46,
      height: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    todayHubThumb: {
      width: 46,
      height: 46,
      borderRadius: 14,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
    },
    todayHubThumbImage: {
      width: "100%",
      height: "100%",
    },
    hubFillSection: {
      marginTop: 2,
    },
    hubScheduleButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 16,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    hubScheduleIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    hubScheduleCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    hubScheduleTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    hubScheduleSub: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    hubFillEyebrow: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    hubImportTip: {
      borderRadius: 18,
      padding: 16,
      gap: 6,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    hubImportTipTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    hubImportTipBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    listRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 10,
      paddingHorizontal: 2,
    },
    listRowTextBlock: {
      flex: 1,
      gap: 6,
    },
    listRowTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    listRowSub: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      lineHeight: 18,
    },
    listRowDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginLeft: 62,
      marginRight: 6,
    },

    dateHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 2,
      overflow: "visible",
    },
    dateHeaderCopy: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "baseline",
      gap: 9,
    },
    dateHeaderTitle: {
      flexShrink: 0,
      fontSize: 20,
      lineHeight: 25,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    dateHeaderMeta: {
      flex: 1,
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    dateHeaderActions: {
      alignItems: "flex-end",
      alignSelf: "center",
      flexDirection: "row",
      gap: 8,
      paddingTop: 0,
    },
    dateHeaderIconButton: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    todayButton: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
    },
    todayButtonText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },

    libraryBento: {
      borderRadius: 20,
      backgroundColor: theme.mode === "dark" ? "#161616" : theme.colors.surface,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(71, 88, 240, 0.12)",
      paddingVertical: 12,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    libraryBentoIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    libraryBentoTextBlock: {
      flex: 1,
      gap: 1,
    },
    libraryBentoEyebrow: {
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    libraryBentoTitle: {
      color: theme.mode === "dark" ? "#FFFFFF" : theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
      marginTop: 1,
    },
    libraryBentoBody: {
      color:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.62)"
          : theme.colors.textSecondary,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 2,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    libraryBentoArrow: {
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.12)"
          : theme.colors.primary,
    },
    buildProgramBento: {
      borderRadius: 20,
      backgroundColor: theme.mode === "dark" ? "#161616" : theme.colors.surface,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(71, 88, 240, 0.12)",
      paddingVertical: 12,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 10,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    buildProgramIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    buildProgramTextBlock: {
      flex: 1,
      gap: 1,
    },
    buildProgramEyebrow: {
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    buildProgramTitle: {
      color: theme.mode === "dark" ? "#FFFFFF" : theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
      marginTop: 1,
    },
    buildProgramBody: {
      color:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.62)"
          : theme.colors.textSecondary,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 2,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },

    statsRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 2,
    },
    statTile: {
      flex: 1,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingVertical: 11,
      paddingHorizontal: 12,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    statTileHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    statTileLabel: {
      color: theme.colors.textPrimary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statTileValue: {
      marginTop: 4,
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 30,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.75,
    },
    statTileUnit: {
      color: theme.colors.textSecondary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginTop: -1,
    },
    statTileCaption: {
      marginTop: 5,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },

    calendarSection: {
      gap: 0,
      marginTop: 0,
      paddingHorizontal: 2,
      paddingTop: 0,
      paddingBottom: 2,
    },
    section: {
      gap: 12,
      paddingHorizontal: 2,
      paddingTop: 0,
    },
    sectionEyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
      marginBottom: -4,
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 30,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    scheduledChip: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: 999,
      flexShrink: 0,
      backgroundColor: BRAND_ORANGE,
      paddingHorizontal: 14,
      paddingVertical: 10,
      ...Platform.select({
        ios: {
          shadowColor: BRAND_ORANGE,
          shadowOffset: { width: 0, height: 5 },
          shadowOpacity: theme.mode === "dark" ? 0.55 : 0.4,
          shadowRadius: 14,
        },
        android: {
          elevation: 12,
          shadowColor: BRAND_ORANGE,
        },
        default: {},
      }),
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.14)" : "transparent",
    },
    scheduledChipText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sectionBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      marginTop: -4,
      marginBottom: 0,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },

    calendarPagerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingVertical: 3,
    },
    calendarArrowButton: {
      width: 32,
      height: 62,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    calendarArrowButtonDisabled: {
      opacity: 0.45,
    },
    calendarPill: {
      flex: 1,
      borderRadius: 14,
      paddingVertical: 7,
      paddingHorizontal: 3,
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    calendarPillLabel: {
      color: theme.colors.textMuted,
      fontSize: 9,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
    },
    calendarPillLabelSelected: {
      color: "#FFFFFF",
    },
    calendarPillNumber: {
      marginTop: 2,
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    calendarPillNumberSelected: {
      color: "#FFFFFF",
    },
    calendarPillMonth: {
      marginTop: 2,
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    calendarPillMonthSelected: {
      color: "#FFFFFF",
    },
    calendarPillDot: {
      marginTop: 4,
      width: 4,
      height: 4,
      borderRadius: 999,
    },
    calendarPillDotSelected: {
      backgroundColor: "#FFFFFF",
    },
    calendarSelectedLabel: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      lineHeight: 26,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    calendarSelectedSubtitle: {
      marginTop: 4,
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scheduledDateBlock: {
      flex: 1,
      minWidth: 0,
      paddingRight: 4,
    },
    calendarScheduledEyebrow: {
      marginTop: 16,
      marginBottom: 10,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    completedDayCardList: {
      gap: 12,
    },
    loggedSessionCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 16,
      paddingHorizontal: 16,
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    loggedSessionIconWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    loggedSessionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    loggedSessionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
      lineHeight: 21,
    },
    loggedSessionMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },

    scheduledSubHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 4,
      marginBottom: 10,
      gap: 12,
    },
    scheduledSubHeaderTitle: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 18,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    viewAllButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    viewAllButtonText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },

    upcomingSectionDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginTop: 4,
      marginBottom: 4,
    },
    emptyStateCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      padding: 24,
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    emptyStateIcon: {
      width: 44,
      height: 44,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyStateTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    emptyStateBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
      fontFamily: "Satoshi-Regular"
    },
  });

// Re-exported so external files (App.tsx, etc.) that already imported BRAND_ORANGE
// from this module keep working without churn.
export { BRAND_ORANGE };
