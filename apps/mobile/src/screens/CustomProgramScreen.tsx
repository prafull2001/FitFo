import {
  useEffect,
  useMemo,
  useState } from "react";
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { getWorkoutImage } from "../lib/workoutImages";
import { estimateWorkoutMinutes } from "../lib/workoutDuration";
import Svg, { Circle } from "react-native-svg";

import {
  CUSTOM_PROGRAM_WEEKDAY_LABELS,
  CUSTOM_PROGRAM_GOAL_OPTIONS,
  getProgramCurrentWeek,
  getProgramSplitLabel,
  sortProgramWeekdays,
  type StoredCustomProgramRecord,
} from "../lib/customProgram";
import {
  DEFAULT_SCHEDULE_TIME_MINUTES,
  formatScheduleDateLabel,
  formatScheduleTimeMinutes,
} from "../lib/scheduleTime";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview, WorkoutPlan } from "../types";

interface CustomProgramScreenProps {
  onBack: () => void;
  onDeleteProgram: () => void;
  onEditProgram: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onRestartProgram: () => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  program: StoredCustomProgramRecord;
  scheduledWorkouts: SavedRoutinePreview[];
  themeMode?: ThemeMode;
}

function formatGoals(record: StoredCustomProgramRecord): string {
  return record.config.goals
    .map(
      (goal) =>
        CUSTOM_PROGRAM_GOAL_OPTIONS.find((option) => option.value === goal)
          ?.label ?? goal,
    )
    .join(" + ");
}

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
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PROGRESS_RING_SIZE = 92;
const PROGRESS_RING_STROKE = 10;
const PROGRESS_RING_RADIUS = (PROGRESS_RING_SIZE - PROGRESS_RING_STROKE) / 2;
const PROGRESS_RING_CENTER = PROGRESS_RING_SIZE / 2;
const PROGRESS_RING_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RING_RADIUS;

function clampProgramWeek(value: number, durationWeeks: number): number {
  return Math.max(1, Math.min(durationWeeks, value));
}

function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  return new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    0,
    0,
    0,
    0,
  );
}

function addDays(date: Date, offset: number): Date {
  const next = new Date(date);
  next.setDate(date.getDate() + offset);
  next.setHours(0, 0, 0, 0);
  return next;
}

function formatMonthDay(date: Date): string {
  return `${MONTH_LABELS[date.getMonth()]} ${date.getDate()}`;
}

function formatMonthDayRange(start: Date, end: Date): string {
  if (start.getTime() === end.getTime()) {
    return formatMonthDay(start);
  }
  if (start.getMonth() === end.getMonth()) {
    return `${MONTH_LABELS[start.getMonth()]} ${start.getDate()}-${end.getDate()}`;
  }
  return `${formatMonthDay(start)}-${formatMonthDay(end)}`;
}

function formatProgramEndDate(value: string): string {
  const parsed = parseIsoDate(value);
  return parsed ? formatMonthDay(parsed) : formatScheduleDateLabel(value);
}

function cleanProgramWorkoutTitle(title: string): string {
  return title.replace(/^Fitfo\s+/i, "");
}

function extractProgramWeek(
  routine: SavedRoutinePreview,
  program: StoredCustomProgramRecord,
  index: number,
): number {
  const metaMatch = /week\s+(\d+)/i.exec(routine.metaRight ?? "");
  if (metaMatch) {
    return clampProgramWeek(
      Number.parseInt(metaMatch[1], 10),
      program.config.durationWeeks,
    );
  }

  const scheduledDate = parseIsoDate(routine.scheduledFor);
  const startDate = parseIsoDate(program.startDateIso);
  if (scheduledDate && startDate) {
    const elapsedDays = Math.max(
      0,
      Math.floor(
        (scheduledDate.getTime() - startDate.getTime()) /
          (1000 * 60 * 60 * 24),
      ),
    );
    return clampProgramWeek(
      Math.floor(elapsedDays / 7) + 1,
      program.config.durationWeeks,
    );
  }

  return clampProgramWeek(
    Math.floor(index / program.config.frequency) + program.startWeek,
    program.config.durationWeeks,
  );
}

function formatRoutineScheduleMeta(routine: SavedRoutinePreview): string {
  const scheduledDate = parseIsoDate(routine.scheduledFor);
  const dayLabel = scheduledDate
    ? WEEKDAY_LABELS[scheduledDate.getDay()]
    : "Scheduled";
  const timeLabel =
    routine.scheduledTimeMinutes != null
      ? formatScheduleTimeMinutes(routine.scheduledTimeMinutes)
      : null;
  return timeLabel ? `${dayLabel} · ${timeLabel}` : dayLabel;
}

function countWorkoutExercises(plan: WorkoutPlan | null | undefined): number {
  if (!plan?.blocks?.length) {
    return 0;
  }
  return plan.blocks.reduce(
    (total, block) => total + (block.exercises?.length ?? 0),
    0,
  );
}

function ProgramScheduledWorkoutCard({
  isNext,
  onOpen,
  onStart,
  routine,
  styles,
  theme,
}: {
  isNext: boolean;
  onOpen: () => void;
  onStart: () => void;
  routine: SavedRoutinePreview;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const exercises = routine.workoutPlan?.blocks?.flatMap((block) =>
    block.exercises.map((exercise) => exercise.name),
  );
  const thumbSource = getWorkoutImage(routine.title, exercises);
  const exerciseCount = countWorkoutExercises(routine.workoutPlan);
  const estimatedMinutes = estimateWorkoutMinutes(routine.workoutPlan);
  const metaParts = [
    formatRoutineScheduleMeta(routine),
    exerciseCount > 0
      ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
      : null,
    estimatedMinutes != null ? `~${estimatedMinutes} min` : null,
  ].filter((value): value is string => Boolean(value));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${cleanProgramWorkoutTitle(routine.title)}`}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.workoutCard,
        isNext ? styles.workoutCardNext : null,
        pressed ? styles.rowPressed : null,
      ]}
    >
      {isNext ? <View style={styles.workoutCardAccent} /> : null}

      <View style={styles.workoutCardMain}>
        {thumbSource ? (
          <View style={styles.workoutThumb}>
            <Image source={thumbSource} style={styles.workoutThumbImage} />
          </View>
        ) : (
          <View
            style={[
              styles.workoutThumb,
              styles.workoutThumbFallback,
              isNext ? styles.workoutThumbFallbackNext : null,
            ]}
          >
            <Ionicons
              color={isNext ? theme.colors.primary : theme.colors.textMuted}
              name="barbell-outline"
              size={20}
            />
          </View>
        )}

        <View style={styles.workoutCopy}>
          {isNext ? (
            <View style={styles.workoutEyebrowRow}>
              <View style={styles.workoutEyebrowDot} />
              <Text style={styles.workoutEyebrow}>Up next</Text>
            </View>
          ) : null}
          <Text numberOfLines={1} style={styles.workoutTitle}>
            {cleanProgramWorkoutTitle(routine.title)}
          </Text>
          <Text numberOfLines={1} style={styles.workoutMeta}>
            {metaParts.join("  ·  ")}
          </Text>
        </View>

        {isNext ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Start ${cleanProgramWorkoutTitle(routine.title)}`}
            hitSlop={8}
            onPress={(event) => {
              event.stopPropagation();
              onStart();
            }}
            style={({ pressed }) => [
              styles.workoutStartFab,
              pressed ? styles.rowPressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="play" size={16} />
          </Pressable>
        ) : (
          <View style={styles.workoutChevronWrap}>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </View>
        )}
      </View>
    </Pressable>
  );
}

export function CustomProgramScreen({
  onBack,
  onDeleteProgram,
  onEditProgram,
  onOpenWorkout,
  onRestartProgram,
  onStartSession,
  program,
  scheduledWorkouts,
  themeMode = "dark",
}: CustomProgramScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const scrollBottomPad = Math.max(insets.bottom, 24);
  const sortedScheduledWorkouts = useMemo(
    () =>
      [...scheduledWorkouts].sort((left, right) => {
        const dateCompare = (left.scheduledFor ?? "").localeCompare(
          right.scheduledFor ?? "",
        );
        if (dateCompare !== 0) {
          return dateCompare;
        }
        return (
          (left.scheduledTimeMinutes ?? 0) - (right.scheduledTimeMinutes ?? 0)
        );
      }),
    [scheduledWorkouts],
  );
  const totalSessionCount =
    program.config.frequency * program.config.durationWeeks;
  const completedCount = Math.max(
    0,
    Math.min(totalSessionCount, totalSessionCount - scheduledWorkouts.length),
  );
  const progressRatio =
    totalSessionCount > 0
      ? Math.min(1, completedCount / totalSessionCount)
      : 0;
  const currentWeek = getProgramCurrentWeek(program);
  const workoutsByWeek = useMemo(() => {
    const map = new Map<number, SavedRoutinePreview[]>();
    sortedScheduledWorkouts.forEach((routine, index) => {
      const week = extractProgramWeek(routine, program, index);
      const list = map.get(week) ?? [];
      list.push(routine);
      map.set(week, list);
    });
    return map;
  }, [program, sortedScheduledWorkouts]);
  const firstUpcomingWeek =
    Array.from(workoutsByWeek.keys()).sort((left, right) => left - right)[0] ??
    currentWeek;
  const [selectedWeek, setSelectedWeek] = useState(() =>
    clampProgramWeek(firstUpcomingWeek, program.config.durationWeeks),
  );

  useEffect(() => {
    setSelectedWeek(
      clampProgramWeek(firstUpcomingWeek, program.config.durationWeeks),
    );
  }, [firstUpcomingWeek, program.builtAt, program.config.durationWeeks]);

  const selectedWeekWorkouts = workoutsByWeek.get(selectedWeek) ?? [];
  const selectedWeekDoneCount = Math.max(
    0,
    Math.min(
      program.config.frequency,
      program.config.frequency - selectedWeekWorkouts.length,
    ),
  );
  const weekSummaries = useMemo(
    () =>
      Array.from({ length: program.config.durationWeeks }, (_, index) => {
        const week = index + 1;
        const workouts = workoutsByWeek.get(week) ?? [];
        return {
          hasWorkouts: workouts.length > 0,
          week,
        };
      }),
    [program.config.durationWeeks, workoutsByWeek],
  );
  const selectedWeekDateRange = useMemo(() => {
    const firstWorkoutDate = parseIsoDate(selectedWeekWorkouts[0]?.scheduledFor);
    const lastWorkoutDate = parseIsoDate(
      selectedWeekWorkouts[selectedWeekWorkouts.length - 1]?.scheduledFor,
    );
    if (firstWorkoutDate && lastWorkoutDate) {
      return formatMonthDayRange(firstWorkoutDate, lastWorkoutDate);
    }
    const startDate = parseIsoDate(program.startDateIso);
    if (!startDate) {
      return "";
    }
    const weekStart = addDays(startDate, (selectedWeek - 1) * 7);
    return formatMonthDayRange(weekStart, addDays(weekStart, 6));
  }, [program.startDateIso, selectedWeek, selectedWeekWorkouts]);
  const primaryScheduleTime =
    sortedScheduledWorkouts.find(
      (routine) => routine.scheduledTimeMinutes != null,
    )?.scheduledTimeMinutes ?? DEFAULT_SCHEDULE_TIME_MINUTES;
  const scheduleLine =
    program.config.scheduleMode === "fixed"
      ? `${sortProgramWeekdays(program.config.weekdays)
          .map((day) => CUSTOM_PROGRAM_WEEKDAY_LABELS[day].short)
          .join(" · ")} at ${formatScheduleTimeMinutes(primaryScheduleTime)}`
      : `Flexible at ${formatScheduleTimeMinutes(primaryScheduleTime)}`;
  const progressWeekLabel = clampProgramWeek(
    firstUpcomingWeek,
    program.config.durationWeeks,
  );

  const confirmDelete = () => {
    Alert.alert(
      "Delete program?",
      "This removes the remaining Fitfo program workouts from your calendar. Completed logs stay in your history.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Program",
          style: "destructive",
          onPress: onDeleteProgram,
        },
      ],
    );
  };

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingBottom: scrollBottomPad },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.header}>
        <Pressable hitSlop={10} onPress={onBack} style={styles.backButton}>
          <Ionicons
            color={theme.colors.textPrimary}
            name="chevron-back"
            size={22}
          />
          <Text style={styles.backButtonText}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.hero}>
        <Text style={styles.eyebrow}>
          {program.config.durationWeeks}-week program
        </Text>
        <Text style={styles.title}>
          {getProgramSplitLabel(program.config.frequency)}
        </Text>
        <View style={styles.heroProgressRow}>
          <ProgramProgressRing
            progressRatio={progressRatio}
            styles={styles}
            theme={theme}
            totalWeeks={program.config.durationWeeks}
            week={progressWeekLabel}
          />
          <View style={styles.heroStats}>
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatValue}>
                {completedCount}
                <Text style={styles.heroStatUnit}>
                  {" "}
                  / {totalSessionCount} sessions
                </Text>
              </Text>
              <Text style={styles.heroStatLabel}>completed or cleared</Text>
            </View>
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatValue}>
                {program.config.frequency}
                <Text style={styles.heroStatUnit}> days/week</Text>
              </Text>
              <Text style={styles.heroStatLabel}>{scheduleLine}</Text>
            </View>
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatValue}>
                {formatProgramEndDate(program.endDateIso)}
              </Text>
              <Text style={styles.heroStatLabel}>
                program ends · {formatGoals(program)}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.actionsGrid}>
        <ProgramAction
          icon="create-outline"
          label="Edit"
          onPress={onEditProgram}
          styles={styles}
          theme={theme}
        />
        <ProgramAction
          icon="refresh-outline"
          label="Restart"
          onPress={onRestartProgram}
          styles={styles}
          theme={theme}
        />
        <ProgramAction
          destructive
          icon="trash-outline"
          label="Delete"
          onPress={confirmDelete}
          styles={styles}
          theme={theme}
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.weekStrip}
        contentContainerStyle={styles.weekStripContent}
      >
        {weekSummaries.map((item) => {
          const isSelected = item.week === selectedWeek;
          const isPast = item.week < firstUpcomingWeek && !item.hasWorkouts;
          return (
            <Pressable
              key={item.week}
              onPress={() => setSelectedWeek(item.week)}
              style={({ pressed }) => [
                styles.weekChip,
                isSelected ? styles.weekChipSelected : null,
                isPast ? styles.weekChipPast : null,
                pressed ? styles.rowPressed : null,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`View week ${item.week}`}
            >
              <Text
                style={[
                  styles.weekChipLabel,
                  isSelected ? styles.weekChipLabelSelected : null,
                ]}
              >
                Week
              </Text>
              <Text
                style={[
                  styles.weekChipNumber,
                  isSelected ? styles.weekChipNumberSelected : null,
                ]}
              >
                {item.week}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.sectionHeader}>
        <Text numberOfLines={1} style={styles.sectionTitle}>
          Week {selectedWeek}
          {selectedWeekDateRange ? ` · ${selectedWeekDateRange}` : ""}
        </Text>
        <Text style={styles.sectionMeta}>
          {selectedWeekDoneCount} / {program.config.frequency} done
        </Text>
      </View>

      <View style={styles.workoutList}>
        {selectedWeekWorkouts.length > 0 ? (
          selectedWeekWorkouts.map((routine, index) => (
            <ProgramScheduledWorkoutCard
              key={routine.id}
              isNext={index === 0}
              onOpen={() => onOpenWorkout(routine)}
              onStart={() => onStartSession(routine)}
              routine={routine}
              styles={styles}
              theme={theme}
            />
          ))
        ) : (
          <View style={styles.emptyPanel}>
            <Ionicons
              color={theme.colors.primary}
              name="checkmark-circle"
              size={24}
            />
            <Text style={styles.emptyTitle}>Week {selectedWeek} is clear</Text>
            <Text style={styles.emptyBody}>
              Pick another week above, or restart your program whenever you want
              a fresh block.
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

function ProgramAction({
  destructive = false,
  icon,
  label,
  onPress,
  styles,
  theme,
}: {
  destructive?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const color = destructive ? theme.colors.error : theme.colors.primary;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        destructive ? styles.actionButtonDestructive : null,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <Ionicons color={color} name={icon} size={19} />
      <Text
        style={[
          styles.actionText,
          destructive ? styles.actionTextDestructive : null,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ProgramProgressRing({
  progressRatio,
  styles,
  theme,
  totalWeeks,
  week,
}: {
  progressRatio: number;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  totalWeeks: number;
  week: number;
}) {
  const dashOffset =
    PROGRESS_RING_CIRCUMFERENCE *
    (1 - Math.max(0, Math.min(1, progressRatio)));

  return (
    <View style={styles.progressRingWrap}>
      <Svg width={PROGRESS_RING_SIZE} height={PROGRESS_RING_SIZE}>
        <Circle
          cx={PROGRESS_RING_CENTER}
          cy={PROGRESS_RING_CENTER}
          r={PROGRESS_RING_RADIUS}
          fill="none"
          stroke={theme.colors.surfaceMuted}
          strokeWidth={PROGRESS_RING_STROKE}
        />
        <Circle
          cx={PROGRESS_RING_CENTER}
          cy={PROGRESS_RING_CENTER}
          r={PROGRESS_RING_RADIUS}
          fill="none"
          stroke={theme.colors.primary}
          strokeDasharray={PROGRESS_RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          strokeWidth={PROGRESS_RING_STROKE}
          transform={`rotate(-90 ${PROGRESS_RING_CENTER} ${PROGRESS_RING_CENTER})`}
        />
      </Svg>
      <View style={styles.progressRingCenter}>
        <Text style={styles.progressRingWeek}>W{week}</Text>
        <Text style={styles.progressRingTotal}>
          of {totalWeeks}
        </Text>
      </View>
    </View>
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
      paddingTop: 22,
      gap: 14,
    },
    header: {
      minHeight: 36,
      flexDirection: "row",
      alignItems: "center",
    },
    backButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 6,
      paddingRight: 10,
      marginLeft: -4,
    },
    backButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    hero: {
      borderRadius: 24,
      paddingHorizontal: 22,
      paddingVertical: 24,
      gap: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 35,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    heroProgressRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 20,
      marginTop: 16,
    },
    progressRingWrap: {
      width: PROGRESS_RING_SIZE,
      height: PROGRESS_RING_SIZE,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    progressRingCenter: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
    },
    progressRingWeek: {
      color: theme.colors.textPrimary,
      fontSize: 27,
      lineHeight: 31,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    progressRingTotal: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    heroStats: {
      flex: 1,
      minWidth: 0,
      gap: 16,
    },
    heroStatBlock: {
      gap: 3,
    },
    heroStatValue: {
      color: theme.colors.textPrimary,
      fontSize: 27,
      lineHeight: 30,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    heroStatUnit: {
      color: theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    heroStatLabel: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    actionsGrid: {
      flexDirection: "row",
      gap: 12,
      marginTop: 10,
    },
    actionButton: {
      flex: 1,
      minWidth: 0,
      minHeight: 62,
      paddingVertical: 13,
      paddingHorizontal: 10,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    actionButtonDestructive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(232, 152, 144, 0.08)"
          : theme.colors.errorSoft,
      borderColor: theme.colors.error,
    },
    actionText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textAlign: "center",
    },
    actionTextDestructive: {
      color: theme.colors.error,
    },
    rowPressed: {
      opacity: 0.78,
      transform: [{ scale: 0.99 }],
    },
    weekStrip: {
      marginHorizontal: -20,
      marginTop: 8,
    },
    weekStripContent: {
      paddingHorizontal: 20,
      gap: 8,
    },
    weekChip: {
      width: 78,
      height: 52,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    weekChipSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    weekChipPast: {
      opacity: 0.62,
    },
    weekChipLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 13,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    weekChipLabelSelected: {
      color: theme.colors.background,
    },
    weekChipNumber: {
      color: theme.colors.textPrimary,
      fontSize: 19,
      lineHeight: 22,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    weekChipNumberSelected: {
      color: theme.colors.background,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 2,
      marginTop: 14,
    },
    sectionTitle: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    sectionMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    workoutList: {
      gap: 10,
    },
    workoutCard: {
      position: "relative",
      overflow: "hidden",
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    workoutCardNext: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.24)"
          : "rgba(255, 111, 34, 0.18)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.05)"
          : "rgba(255, 111, 34, 0.03)",
    },
    workoutCardAccent: {
      position: "absolute",
      left: 0,
      top: 12,
      bottom: 12,
      width: 3,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    workoutCardMain: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 14,
      paddingLeft: 16,
    },
    workoutThumb: {
      width: 48,
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.mode === "dark" ? "#1A1A1A" : "#F0F0F0",
      overflow: "hidden",
      flexShrink: 0,
    },
    workoutThumbImage: {
      width: 48,
      height: 48,
    },
    workoutThumbFallback: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    workoutThumbFallbackNext: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.1)"
          : "rgba(255, 111, 34, 0.06)",
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.22)"
          : "rgba(255, 111, 34, 0.16)",
    },
    workoutCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    workoutEyebrowRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginBottom: 1,
    },
    workoutEyebrowDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.primary,
    },
    workoutEyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    workoutMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    workoutStartFab: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      flexShrink: 0,
      ...theme.shadows.primary,
    },
    workoutChevronWrap: {
      width: 28,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    emptyPanel: {
      borderRadius: 22,
      padding: 24,
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textAlign: "center",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
