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
  Image,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  UIManager,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { getWorkoutImage } from "../lib/workoutImages";

import {
  BRAND_ORANGE,
  FeedbackCard,
  WorkoutCard,
  getBrandAccent,
} from "../components/WorkoutCard";
import { formatClock } from "../components/workout/workoutUtils";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import { pickSpotlightCreators, CREATOR_WORKOUT_CATALOG } from "../lib/creatorWorkouts";
import { StackedCreatorAvatars } from "../components/StackedCreatorAvatars";
import { formatScheduleTimeMinutes } from "../lib/scheduleTime";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type {
  ActiveSessionPreview,
  CompletedWorkoutRecord,
  SavedRoutinePreview,
} from "../types";
import { getWorkoutEventContextFromRoutine } from "../lib/activationAnalytics";
import type { WorkoutEventContext } from "../lib/activationAnalytics";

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
  onOpenCoach: () => void;
  onOpenCreatorWorkouts: () => void;
  onOpenCompletedSession: (workout: CompletedWorkoutRecord) => void;
  onOpenSavedList: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onPullToRefresh?: () => void | Promise<void>;
  onRemoveWorkout: (savedWorkoutId: string) => void;
  onResumeWorkout: () => void;
  onRetry: () => void;
  onScheduleWorkout: (routine: SavedRoutinePreview) => void;
  onScheduleTomorrow?: (workout: CompletedWorkoutRecord) => void;
  onRescheduleScheduledWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine?: SavedRoutinePreview) => void;
  onUnschedule: (scheduledWorkoutId: string) => void;
  onWorkoutCardViewed?: (workout: WorkoutEventContext) => void;
  scheduledError: string | null;
  scheduledWorkouts: SavedRoutinePreview[];
  onSavedWorkoutsCardMeasured?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  /** When true, re-measures the Saved Workouts bento for hub tour (layout already ran before the step existed). */
  tourSpotlightsSavedWorkoutsCard?: boolean;
  themeMode?: ThemeMode;
}

function formatWorkoutElapsed(startedAt: number, nowTick: number) {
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

function ResumeWorkoutRow({
  activeWorkout,
  onPress,
  theme,
}: {
  activeWorkout: ActiveSessionPreview;
  onPress: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const isPaused = activeWorkout.hubTimerFrozenWallMs != null;
  const elapsedNowMs = activeWorkout.hubTimerFrozenWallMs ?? nowTick;

  const totalSets = activeWorkout.exercises.reduce(
    (count, exercise) => count + exercise.sets.length,
    0,
  );
  const loggedSets = activeWorkout.exercises.reduce(
    (count, exercise) =>
      count + exercise.sets.filter((set) => set.completed).length,
    0,
  );
  const progressRatio = totalSets > 0 ? loggedSets / totalSets : 0;

  useEffect(() => {
    if (isPaused) {
      setNowTick(activeWorkout.hubTimerFrozenWallMs ?? Date.now());
      return undefined;
    }

    const intervalId = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => clearInterval(intervalId);
  }, [activeWorkout.hubTimerFrozenWallMs, isPaused]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Resume current workout"
      onPress={onPress}
      style={({ pressed }) => [
        styles.resumeWorkoutCard,
        { borderColor: accent, shadowColor: accent },
        pressed ? styles.bentoPressed : null,
      ]}
    >
      <View style={styles.resumeWorkoutTopRow}>
        <View style={[styles.resumeWorkoutBadge, { backgroundColor: accent }]}>
          <View style={styles.resumeWorkoutLiveDot} />
          <Text style={styles.resumeWorkoutBadgeText}>
            {isPaused ? "Paused" : "In progress"}
          </Text>
        </View>
        <Text style={styles.resumeWorkoutElapsed}>
          {formatWorkoutElapsed(activeWorkout.startedAt, elapsedNowMs)}
        </Text>
      </View>

      <View style={styles.resumeWorkoutMainRow}>
        <View style={[styles.resumeWorkoutPlayButton, { backgroundColor: accent }]}>
          <Ionicons color="#FFFFFF" name="play" size={18} />
        </View>
        <View style={styles.resumeWorkoutCopy}>
          <Text numberOfLines={1} style={styles.resumeWorkoutTitle}>
            {activeWorkout.title}
          </Text>
          <Text numberOfLines={1} style={styles.resumeWorkoutMeta}>
            {loggedSets}/{totalSets} sets logged
          </Text>
        </View>
        <View style={[styles.resumeWorkoutCta, { backgroundColor: accent }]}>
          <Text style={styles.resumeWorkoutCtaText}>Resume</Text>
          <Ionicons color="#FFFFFF" name="chevron-forward" size={14} />
        </View>
      </View>

      <View style={styles.resumeWorkoutProgressTrack}>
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
    </Pressable>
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
  const volume = getCompletedWorkoutVolume(workout.exercises);
  const setCount = getCompletedWorkoutSetCount(workout.exercises);
  const durationSec = getCompletedDurationSec(workout);
  const volumeLabel =
    volume > 0 ? `${Math.round(volume).toLocaleString()} lb` : "-";
  const setsLabel = `${setCount} ${setCount === 1 ? "set" : "sets"}`;
  const title = getRoutineDisplayTitle({
    sourceUrl: workout.source_url,
    title: workout.title,
    workoutPlan: workout.workout_plan,
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View today's completed workout: ${title}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.completedTodayCard,
        pressed ? styles.bentoPressed : null,
      ]}
    >
      <Text style={styles.completedTodayEyebrow}>Completed today</Text>

      <View style={styles.completedTodayMainRow}>
        <View style={styles.completedTodayIconWrap}>
          <Ionicons color={theme.colors.textMuted} name="checkmark" size={16} />
        </View>
        <View style={styles.resumeWorkoutCopy}>
          <Text numberOfLines={1} style={styles.resumeWorkoutTitle}>
            {title}
          </Text>
          <Text numberOfLines={1} style={styles.resumeWorkoutMeta}>
            {formatCompletedWorkoutDate(workout.completed_at)}
          </Text>
        </View>
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
      </View>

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
    </Pressable>
  );
}

function CompletedTodayPlaceholder({
  onScheduleTomorrow,
  onViewSession,
  theme,
}: {
  onScheduleTomorrow?: () => void;
  onViewSession?: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);

  return (
    <View style={styles.completedTodayPlaceholderCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View today's completed workout"
        disabled={!onViewSession}
        onPress={onViewSession}
        style={({ pressed }) => [
          styles.completedTodayMessageRow,
          onViewSession && pressed ? styles.bentoPressed : null,
        ]}
      >
        <View style={[styles.completedTodayIconWrap, { borderColor: accent }]}>
          <Ionicons color={accent} name="checkmark" size={18} />
        </View>
        <Text style={styles.completedTodayMessage}>
          You completed today's workout
        </Text>
        {onViewSession ? (
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
        ) : null}
      </Pressable>

      {onScheduleTomorrow ? (
        <>
          <View style={styles.completedTodayDivider} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Schedule tomorrow's workout"
            onPress={onScheduleTomorrow}
            style={({ pressed }) => [
              styles.completedTodayScheduleButton,
              { backgroundColor: accent },
              pressed ? styles.bentoPressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="calendar-outline" size={18} />
            <Text style={styles.completedTodayScheduleButtonText}>
              Schedule tomorrow
            </Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

function TodayWorkoutHubCard({
  accessibilityLabel,
  ctaIcon = "arrow-forward",
  eyebrowRight,
  leading,
  onPress,
  subtitle,
  theme,
  title,
}: {
  accessibilityLabel: string;
  ctaIcon?: keyof typeof Ionicons.glyphMap;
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
        pressed ? styles.bentoPressed : null,
      ]}
    >
      {leading}
      <View style={styles.creatorSpotlightText}>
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
        <Text numberOfLines={1} style={styles.creatorSpotlightTitle}>
          {title}
        </Text>
        <Text numberOfLines={2} style={styles.creatorSpotlightSub}>
          {subtitle}
        </Text>
      </View>
      <View style={[styles.creatorSpotlightCta, { backgroundColor: accent }]}>
        <Ionicons color="#FFFFFF" name={ctaIcon} size={18} />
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
      ctaIcon="add"
      leading={
        <View style={styles.todayHubIconWrap}>
          <Ionicons color={accent} name="calendar-outline" size={20} />
        </View>
      }
      onPress={onPress}
      subtitle="Import or schedule one for today"
      theme={theme}
      title="Nothing scheduled yet"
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

const CALENDAR_DAYS_BACK = 90;
const CALENDAR_DAYS_FORWARD = 90;
const CALENDAR_TOTAL_DAYS = CALENDAR_DAYS_BACK + 1 + CALENDAR_DAYS_FORWARD;
const UPCOMING_PREVIEW_LIMIT = 4;

function addDays(date: Date, offset: number): Date {
  const next = new Date(date);
  next.setDate(date.getDate() + offset);
  next.setHours(0, 0, 0, 0);
  return next;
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

function CreatorSpotlightCard({
  onPress,
  theme,
}: {
  onPress: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  // Decorative chips: bundled avatars only so they never reload from network.
  const avatars = useMemo(
    () => pickSpotlightCreators(CREATOR_WORKOUT_CATALOG),
    [],
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Browse creator workouts"
      onPress={onPress}
      style={({ pressed }) => [
        styles.creatorSpotlight,
        pressed ? styles.creatorSpotlightPressed : null,
      ]}
    >
      <StackedCreatorAvatars
        avatars={avatars}
        borderColor={theme.mode === "dark" ? "#161616" : theme.colors.surface}
        backgroundColor={theme.colors.surfaceMuted}
      />
      <View style={styles.creatorSpotlightText}>
        <View style={styles.creatorSpotlightEyebrowRow}>
          <View
            style={[styles.creatorSpotlightDot, { backgroundColor: accent }]}
          />
          <Text style={[styles.creatorSpotlightEyebrow, { color: accent }]}>
            FEATURED CREATORS
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.creatorSpotlightTitle}>
          Train with creators
        </Text>
        <Text numberOfLines={1} style={styles.creatorSpotlightSub}>
          Coach-built programs
        </Text>
      </View>
      <View style={[styles.creatorSpotlightCta, { backgroundColor: accent }]}>
        <Ionicons color="#FFFFFF" name="arrow-forward" size={18} />
      </View>
    </Pressable>
  );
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

export function SavedWorkoutsScreen({
  activeWorkout = null,
  completedWorkouts,
  completedWorkoutsError,
  completedWorkoutsLoading,
  hasCustomProgram = false,
  importedWorkouts,
  isScheduleLoading,
  onAddWorkout,
  onBuildCustomProgram,
  onOpenCoach,
  onOpenCreatorWorkouts,
  onOpenCompletedSession,
  onOpenSavedList,
  onOpenWorkout,
  onPullToRefresh,
  onRemoveWorkout,
  onResumeWorkout,
  onRetry,
  onScheduleWorkout,
  onScheduleTomorrow,
  onRescheduleScheduledWorkout,
  onStartSession,
  onUnschedule,
  onWorkoutCardViewed,
  onSavedWorkoutsCardMeasured,
  scheduledError,
  scheduledWorkouts,
  tourSpotlightsSavedWorkoutsCard = false,
  themeMode = "light",
}: SavedWorkoutsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const scrollViewRef = useRef<ScrollView | null>(null);
  const [scheduledSectionY, setScheduledSectionY] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [isUpcomingExpanded, setIsUpcomingExpanded] = useState(false);

  const historyLoadBlocked =
    Boolean(completedWorkoutsError) && completedWorkouts.length === 0;
  const historyLoadingCold =
    completedWorkoutsLoading && completedWorkouts.length === 0;

  const todayIso = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return toIsoDate(today);
  }, []);
  const todayDate = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  }, []);
  const { width: screenWidth } = useWindowDimensions();
  const calendarStripRef = useRef<ScrollView>(null);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  useEffect(() => {
    if (Platform.OS === "android") {
      UIManager.setLayoutAnimationEnabledExperimental?.(true);
    }
  }, []);

  const handlePullToRefresh = () => {
    if (!onPullToRefresh || pullRefreshing) {
      return;
    }
    setPullRefreshing(true);
    void Promise.resolve(onPullToRefresh()).finally(() => {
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

  const calendarStripItemWidth = Math.floor((screenWidth - 40) / 7);

  const allCalendarDays = useMemo(() => {
    return Array.from({ length: CALENDAR_TOTAL_DAYS }, (_, i) =>
      addDays(todayDate, i - CALENDAR_DAYS_BACK),
    );
  }, [todayDate]);

  useEffect(() => {
    const x = (CALENDAR_DAYS_BACK - 1) * calendarStripItemWidth;
    const id = setTimeout(() => {
      calendarStripRef.current?.scrollTo({ x, animated: false });
    }, 80);
    return () => clearTimeout(id);
  }, [calendarStripItemWidth]);

  const scrollCalendarToIso = useCallback(
    (iso: string, animated: boolean) => {
      const dayIndex = allCalendarDays.findIndex((day) => toIsoDate(day) === iso);
      if (dayIndex < 0) {
        return;
      }
      const x = Math.max(0, (dayIndex - 3) * calendarStripItemWidth);
      calendarStripRef.current?.scrollTo({ x, animated });
    },
    [allCalendarDays, calendarStripItemWidth],
  );

  const isViewingToday = selectedDate === todayIso;

  const handleGoToToday = useCallback(() => {
    setSelectedDate(todayIso);
    scrollCalendarToIso(todayIso, true);
  }, [scrollCalendarToIso, todayIso]);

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

  const upcomingAfterSelected = useMemo(() => {
    const sorted = [...scheduledWorkouts]
      .filter((routine) => routine.scheduledFor)
      .map((routine) => ({
        routine,
        key: normalizeScheduledDateKey(routine.scheduledFor || ""),
      }))
      .filter((entry) => entry.key > selectedDate)
      .sort((left, right) => left.key.localeCompare(right.key));
    return sorted.map((entry) => entry.routine);
  }, [scheduledWorkouts, selectedDate]);

  const hasExpandableUpcoming =
    upcomingAfterSelected.length > UPCOMING_PREVIEW_LIMIT;
  const upcomingWorkouts = useMemo(
    () =>
      isUpcomingExpanded
        ? upcomingAfterSelected
        : upcomingAfterSelected.slice(0, UPCOMING_PREVIEW_LIMIT),
    [isUpcomingExpanded, upcomingAfterSelected],
  );

  const handleScheduledSectionLayout = (event: LayoutChangeEvent) => {
    setScheduledSectionY(event.nativeEvent.layout.y);
  };

  const scrollToScheduledWorkouts = () => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(scheduledSectionY - 12, 0),
      animated: true,
    });
  };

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
      ref={scrollViewRef}
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={[styles.eyebrow, { color: accent }]}>YOUR HUB</Text>
          <Text style={styles.title}>Workouts</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add workout"
          hitSlop={10}
          onPress={onAddWorkout}
          style={({ pressed }) => [
            styles.headerAddButton,
            pressed ? styles.bentoPressed : null,
          ]}
        >
          <Ionicons color={accent} name="add" size={24} />
        </Pressable>
      </View>

      {activeWorkout ? (
        <ResumeWorkoutRow
          activeWorkout={activeWorkout}
          onPress={onResumeWorkout}
          theme={theme}
        />
      ) : todayCompletedWorkout ? (
        <CompletedTodayWorkoutRow
          onPress={() => onOpenCompletedSession(todayCompletedWorkout)}
          theme={theme}
          workout={todayCompletedWorkout}
        />
      ) : todayScheduledWorkout ? (
        <StartTodayWorkoutRow
          onPress={() => onStartSession(todayScheduledWorkout)}
          routine={todayScheduledWorkout}
          theme={theme}
        />
      ) : (
        <StartTodayWorkoutEmpty onPress={onAddWorkout} theme={theme} />
      )}

      <View style={styles.hubLinksBlock}>
        <CreatorSpotlightCard onPress={onOpenCreatorWorkouts} theme={theme} />

        <View style={styles.hubLinksList}>
          <SavedLibraryBento
            onMeasured={onSavedWorkoutsCardMeasured}
            onPress={onOpenSavedList}
            theme={theme}
            tourSpotlightsCard={tourSpotlightsSavedWorkoutsCard}
          />
          <View style={styles.listRowDivider} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              hasCustomProgram ? "View custom workout program" : "Build custom workout program"
            }
            onPress={onBuildCustomProgram}
            style={({ pressed }) => [
              styles.listRow,
              pressed ? styles.bentoPressed : null,
            ]}
          >
            <Ionicons color={accent} name="barbell-outline" size={20} />
            <View style={styles.listRowTextBlock}>
              <Text numberOfLines={1} style={styles.listRowTitle}>
                {hasCustomProgram ? "View Program" : "Build Custom Program"}
              </Text>
              <Text numberOfLines={1} style={styles.listRowSub}>
                {hasCustomProgram ? "Edit, restart, or delete" : "Tailored to your goals"}
              </Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </Pressable>
          <View style={styles.listRowDivider} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Talk to your coach"
            onPress={onOpenCoach}
            style={({ pressed }) => [
              styles.listRow,
              pressed ? styles.bentoPressed : null,
            ]}
          >
            <Ionicons color={accent} name="chatbubbles-outline" size={20} />
            <View style={styles.listRowTextBlock}>
              <Text numberOfLines={1} style={styles.listRowTitle}>
                Talk to Coach
              </Text>
              <Text numberOfLines={1} style={styles.listRowSub}>
                Training advice and chat
              </Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </Pressable>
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

      <View style={styles.section} onLayout={handleScheduledSectionLayout}>
        <View style={styles.dateHeaderRow}>
          <View style={styles.dateHeaderNumberWrap}>
            <Text style={[styles.dateHeaderNumber, { color: accent }]}>
              {selectedDateObject.getDate()}
            </Text>
          </View>
          <View style={styles.dateHeaderInfo}>
            <Text style={styles.dateHeaderWeekday}>
              {WEEKDAY_LABELS_LONG[selectedDateObject.getDay()]}
            </Text>
            <Text style={styles.dateHeaderStatus}>
              {MONTH_LABELS[selectedDateObject.getMonth()]}
              {" • "}
              {selectionHasPlans
                ? `${scheduledForSelected.length} scheduled`
                : selectionHasLogs
                  ? `${completedForSelected.length} logged`
                  : "nothing scheduled"}
            </Text>
          </View>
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
        </View>

        <View style={styles.calendarCluster}>
        <ScrollView
          ref={calendarStripRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.calendarStrip}
          contentContainerStyle={styles.calendarStripContent}
        >
          {allCalendarDays.map((day) => {
            const iso = toIsoDate(day);
            const isSelected = selectedDate === iso;
            const isToday = iso === todayIso;
            const hasWorkout =
              (scheduledByDate.get(iso) || []).length > 0 ||
              (completedByDate.get(iso) || []).length > 0;
            return (
              <Pressable
                key={iso}
                onPress={() => setSelectedDate(iso)}
                accessibilityRole="button"
                style={[
                  styles.stripDayButton,
                  { width: calendarStripItemWidth },
                ]}
              >
                <Text
                  style={[
                    styles.stripDayLetter,
                    isToday && styles.stripDayLetterToday,
                    isSelected && styles.stripDayLetterSelected,
                  ]}
                >
                  {DAY_LABELS[day.getDay()][0]}
                </Text>
                <View
                  style={[
                    styles.stripDayCircle,
                    isToday && styles.stripDayCircleToday,
                    isSelected && { backgroundColor: accent },
                  ]}
                >
                  <Text
                    style={[
                      styles.stripDayNumber,
                      isToday && styles.stripDayNumberToday,
                      isSelected && styles.stripDayNumberSelected,
                    ]}
                  >
                    {day.getDate()}
                  </Text>
                </View>
                {isSelected || hasWorkout ? (
                  <View
                    style={[
                      styles.stripDayDot,
                      {
                        backgroundColor: isSelected
                          ? accent
                          : theme.colors.textMuted,
                      },
                    ]}
                  />
                ) : (
                  <View style={styles.stripDayDotPlaceholder} />
                )}
              </Pressable>
            );
          })}
        </ScrollView>
        </View>

        {isViewingToday && !activeWorkout && todayCompletedWorkout ? (
          <View style={styles.completedTodayUnderCalendar}>
            <CompletedTodayPlaceholder
              onScheduleTomorrow={
                onScheduleTomorrow
                  ? () => onScheduleTomorrow(todayCompletedWorkout)
                  : undefined
              }
              onViewSession={() => onOpenCompletedSession(todayCompletedWorkout)}
              theme={theme}
            />
          </View>
        ) : null}

        {isScheduleLoading ? (
          <FeedbackCard
            body="Loading your scheduled workouts."
            isLoading
            theme={theme}
            title="Loading schedule"
          />
        ) : scheduledError ? (
          <FeedbackCard
            actionLabel="Try Again"
            body={scheduledError}
            icon="alert-circle-outline"
            onAction={onRetry}
            theme={theme}
            title="Couldn't load your schedule"
          />
        ) : (
          <>
            {selectionHasVisibleLogs ? (
              <View style={styles.loggedSessionsBlock}>
                <Text style={[styles.loggedSessionsEyebrow, { color: accent }]}>
                  Logged
                </Text>
                <View style={styles.completedDayCardList}>
                  {loggedSessionsForSelected.map((session) => {
                    const title = getRoutineDisplayTitle({
                      sourceUrl: session.source_url,
                      title: session.title,
                      workoutPlan: session.workout_plan,
                    });
                    return (
                      <Pressable
                        key={session.id}
                        accessibilityRole="button"
                        accessibilityLabel={`View completed workout: ${title}`}
                        onPress={() => onOpenCompletedSession(session)}
                        style={styles.loggedSessionCard}
                      >
                        <View
                          style={[
                            styles.loggedSessionIconWrap,
                            {
                              backgroundColor:
                                theme.mode === "dark"
                                  ? "rgba(49, 196, 141, 0.18)"
                                  : "rgba(44, 182, 125, 0.14)",
                            },
                          ]}
                        >
                          <Ionicons
                            color={theme.colors.success}
                            name="checkmark"
                            size={16}
                          />
                        </View>
                        <View style={styles.loggedSessionCopy}>
                          <Text style={styles.loggedSessionTitle} numberOfLines={2}>
                            {title}
                          </Text>
                          <Text style={styles.loggedSessionMeta}>
                            {formatCompletedWorkoutDate(session.completed_at)}
                          </Text>
                        </View>
                        <Ionicons
                          color={theme.colors.textMuted}
                          name="chevron-forward"
                          size={18}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {selectionHasPlans ? (
              <>
                {selectionHasVisibleLogs ? (
                  <Text style={[styles.calendarScheduledEyebrow, { color: accent }]}>
                    Scheduled
                  </Text>
                ) : null}
                {scheduledForSelected.map((routine) => (
                  <WorkoutCard
                    key={routine.id}
                    accent="scheduled"
                    onOpen={() => onOpenWorkout(routine)}
                    onViewed={() =>
                      onWorkoutCardViewed?.({
                        ...getWorkoutEventContextFromRoutine(routine, "hub_calendar"),
                        cardType: "calendar_scheduled",
                        tab: "saved",
                      })
                    }
                    onRemove={
                      routine.scheduledWorkoutId
                        ? () => onUnschedule(routine.scheduledWorkoutId || routine.id)
                        : undefined
                    }
                    onReschedule={
                      routine.scheduledWorkoutId
                        ? () => onRescheduleScheduledWorkout(routine)
                        : undefined
                    }
                    onStart={() => onStartSession(routine)}
                    removeLabel="Unschedule"
                    routine={routine}
                    theme={theme}
                  />
                ))}
              </>
            ) : null}

            {!selectionHasPlans && !selectionHasLogs ? (
              <View style={styles.scheduledEmptyCard}>
                <View style={styles.scheduledEmptyTopRow}>
                  <View
                    style={[
                      styles.scheduledEmptyIcon,
                      {
                        backgroundColor:
                          theme.mode === "dark"
                            ? "rgba(255, 111, 34, 0.14)"
                            : "rgba(71, 88, 240, 0.10)",
                      },
                    ]}
                  >
                    <Ionicons color={accent} name="calendar-outline" size={22} />
                  </View>
                  <View style={styles.scheduledEmptyTextBlock}>
                    <Text style={styles.scheduledEmptyTitle}>Nothing on this day</Text>
                    <Text style={styles.scheduledEmptyBody}>
                      Pull from your library, create something new, or pick another date
                      in the strip above.
                    </Text>
                  </View>
                  <View style={styles.scheduledEmptyDecor}>
                    <Ionicons
                      color={theme.colors.textMuted}
                      name="calendar"
                      size={56}
                      style={{ opacity: 0.2 }}
                    />
                  </View>
                </View>
                <View style={styles.scheduledEmptyActions}>
                  <Pressable
                    onPress={onOpenSavedList}
                    style={({ pressed }) => [
                      styles.scheduledEmptyCtaOutline,
                      {
                        borderColor:
                          theme.mode === "dark"
                            ? "rgba(255, 111, 34, 0.42)"
                            : "rgba(71, 88, 240, 0.35)",
                      },
                      pressed ? styles.bentoPressed : null,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Browse saved workouts library"
                  >
                    <Ionicons color={accent} name="folder-open-outline" size={16} />
                    <Text
                      style={[styles.scheduledEmptyCtaOutlineText, { color: accent }]}
                    >
                      Browse library
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={onAddWorkout}
                    style={({ pressed }) => [
                      styles.scheduledEmptyCtaFill,
                      { backgroundColor: accent },
                      pressed ? styles.bentoPressed : null,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Create a new workout"
                  >
                    <Ionicons color="#FFFFFF" name="add" size={16} />
                    <Text style={styles.scheduledEmptyCtaFillText}>Create workout</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </>
        )}

        {upcomingWorkouts.length > 0 ? (
          <>
            <View style={styles.upcomingSectionDivider} />
            <View style={styles.scheduledSubHeader}>
              <Text style={styles.scheduledSubHeaderTitle}>Upcoming</Text>
              {hasExpandableUpcoming ? (
                <Pressable
                  onPress={() => setIsUpcomingExpanded((current) => !current)}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.viewAllButton,
                    pressed ? styles.bentoPressed : null,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isUpcomingExpanded
                      ? "Show fewer scheduled workouts"
                      : "View all scheduled workouts"
                  }
                >
                  <Text style={[styles.viewAllButtonText, { color: accent }]}>
                    {isUpcomingExpanded ? "Show less" : "View all"}
                  </Text>
                  <Ionicons
                    color={accent}
                    name={isUpcomingExpanded ? "chevron-up" : "chevron-forward"}
                    size={12}
                  />
                </Pressable>
              ) : null}
            </View>
            {upcomingWorkouts.map((routine) => (
              <WorkoutCard
                key={`upcoming-${routine.id}`}
                accent="scheduled"
                onOpen={() => onOpenWorkout(routine)}
                onViewed={() =>
                  onWorkoutCardViewed?.({
                    ...getWorkoutEventContextFromRoutine(routine, "hub_scheduled"),
                    cardType: "upcoming",
                    tab: "saved",
                  })
                }
                onRemove={
                  routine.scheduledWorkoutId
                    ? () => onUnschedule(routine.scheduledWorkoutId || routine.id)
                    : undefined
                }
                onReschedule={
                  routine.scheduledWorkoutId
                    ? () => onRescheduleScheduledWorkout(routine)
                    : undefined
                }
                onStart={() => onStartSession(routine)}
                removeLabel="Unschedule"
                routine={routine}
                theme={theme}
              />
            ))}
          </>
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
    content: {
      paddingHorizontal: 20,
      paddingTop: 24,
      gap: 12,
    },
    headerRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: 2,
      marginTop: 4,
      marginBottom: 4,
    },
    titleBlock: {
      gap: 8,
      flex: 1,
    },
    headerAddButton: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.1)"
          : "rgba(20, 32, 85, 0.1)",
      ...theme.shadows.softCard,
    },
    eyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.4,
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

    resumeWorkoutCard: {
      borderRadius: 22,
      padding: 16,
      gap: 14,
      borderWidth: 1.5,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.08)",
      ...theme.shadows.primary,
    },
    resumeWorkoutTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    resumeWorkoutBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    resumeWorkoutLiveDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: "#FFFFFF",
    },
    resumeWorkoutBadgeText: {
      color: "#FFFFFF",
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    resumeWorkoutElapsed: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    resumeWorkoutMainRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    resumeWorkoutPlayButton: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    resumeWorkoutCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    resumeWorkoutTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    resumeWorkoutMeta: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    resumeWorkoutCta: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      flexShrink: 0,
    },
    resumeWorkoutCtaText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    resumeWorkoutProgressTrack: {
      height: 6,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.1)"
          : "rgba(22, 40, 103, 0.08)",
    },
    resumeWorkoutProgressFill: {
      height: "100%",
      borderRadius: 999,
      minWidth: 0,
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
    completedTodayPlaceholderCard: {
      borderRadius: 22,
      padding: 16,
      gap: 0,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(255, 111, 34, 0.22)",
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    completedTodayEyebrow: {
      color: theme.colors.textMuted,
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
    completedTodayMessageRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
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
    completedTodayMessage: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    completedTodayDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginVertical: 14,
    },
    completedTodayUnderCalendar: {
      marginTop: 10,
    },
    completedTodayScheduleButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 16,
      paddingVertical: 14,
      paddingHorizontal: 16,
      width: "100%",
    },
    completedTodayScheduleButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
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

    creatorSpotlight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 20,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.32)"
          : "rgba(71, 88, 240, 0.20)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.07)",
    },
    creatorSpotlightPressed: {
      opacity: 0.85,
    },
    creatorSpotlightText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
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
    creatorSpotlightTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 17,
      letterSpacing: -0.3,
    },
    creatorSpotlightSub: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
    },
    creatorSpotlightCta: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    todayHubCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 20,
      paddingVertical: 15,
      paddingHorizontal: 16,
      marginBottom: 0,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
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
    hubLinksBlock: {
      gap: 0,
    },
    hubLinksList: {
      marginTop: 12,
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
      gap: 2,
    },
    listRowTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    listRowSub: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    listRowDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginLeft: 34,
    },

    dateHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 2,
      overflow: "visible",
    },
    dateHeaderNumberWrap: {
      flexShrink: 0,
      overflow: "visible",
      paddingRight: 6,
      paddingTop: 4,
    },
    dateHeaderNumber: {
      fontSize: 80,
      lineHeight: 88,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -3,
    },
    dateHeaderInfo: {
      flex: 1,
      gap: 2,
    },
    dateHeaderWeekday: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 30,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    dateHeaderStatus: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    todayButton: {
      alignSelf: "flex-start",
      marginTop: 6,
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

    calendarCluster: {
      gap: 8,
    },
    calendarStrip: {
      marginHorizontal: -2,
    },
    calendarStripContent: {
      flexDirection: "row",
      paddingHorizontal: 2,
    },
    stripDayButton: {
      alignItems: "center",
      gap: 4,
      paddingVertical: 4,
    },
    stripDayLetter: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.4,
    },
    stripDayLetterToday: {
      color: getBrandAccent(theme),
    },
    stripDayLetterSelected: {
      color: theme.colors.textPrimary,
    },
    stripDayCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: "transparent",
    },
    stripDayCircleToday: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.1)"
          : "rgba(255, 111, 34, 0.12)",
      borderColor: getBrandAccent(theme),
    },
    stripDayNumber: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    stripDayNumberToday: {
      color: getBrandAccent(theme),
    },
    stripDayNumberSelected: {
      color: "#FFFFFF",
    },
    stripDayDot: {
      width: 4,
      height: 4,
      borderRadius: 2,
    },
    stripDayDotPlaceholder: {
      width: 4,
      height: 4,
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

    section: {
      gap: 10,
      paddingHorizontal: 2,
      marginTop: 0,
    },
    sectionDivider: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 4,
    },
    sectionDividerAccent: {
      width: 36,
      height: 2,
      borderRadius: 999,
    },
    sectionDividerLine: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.08)",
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
    loggedSessionsBlock: {
      marginTop: 20,
      gap: 12,
    },
    loggedSessionsEyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
      marginBottom: 2,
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
      marginTop: 12,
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

    scheduledEmptyCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      paddingVertical: 24,
      paddingHorizontal: 20,
      gap: 18,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
      overflow: "hidden",
    },
    scheduledEmptyTopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    scheduledEmptyIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    scheduledEmptyTextBlock: {
      flex: 1,
      gap: 6,
    },
    scheduledEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    scheduledEmptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scheduledEmptyDecor: {
      width: 60,
      height: 60,
      alignItems: "center",
      justifyContent: "center",
    },
    scheduledEmptyActions: {
      flexDirection: "row",
      gap: 10,
      alignItems: "stretch",
    },
    scheduledEmptyCtaOutline: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 14,
      borderWidth: 1,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(71, 88, 240, 0.06)",
    },
    scheduledEmptyCtaOutlineText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    scheduledEmptyCtaFill: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 14,
    },
    scheduledEmptyCtaFillText: {
      color: "#FFFFFF",
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },

    upcomingSectionDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginTop: 8,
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
      fontFamily: "Satoshi"
    },
  });

// Re-exported so external files (App.tsx, etc.) that already imported BRAND_ORANGE
// from this module keep working without churn.
export { BRAND_ORANGE };
