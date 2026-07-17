import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { WorkoutCard, getBrandAccent } from "../components/WorkoutCard";
import { getWorkoutEventContextFromRoutine } from "../lib/activationAnalytics";
import { formatScheduleTimeMinutes } from "../lib/scheduleTime";
import { useScreenTopInset } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import {
  CALENDAR_DAYS_BACK,
  DAY_LABELS_SHORT,
  MONTH_LABELS,
  MONTH_LABELS_LONG,
  WEEKDAY_LABELS_LONG,
  buildCalendarDays,
  formatReadableDate,
  normalizeScheduledDateKey,
  toIsoDate,
} from "../lib/workoutCalendarDates";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, SavedRoutinePreview } from "../types";

interface ScheduledCalendarScreenProps {
  completedWorkouts: CompletedWorkoutRecord[];
  onBack: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onRescheduleScheduledWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  onUnschedule: (scheduledWorkoutId: string) => void;
  onWorkoutCardViewed?: (workout: ReturnType<typeof getWorkoutEventContextFromRoutine>) => void;
  scheduledWorkouts: SavedRoutinePreview[];
  themeMode?: ThemeMode;
}

export function ScheduledCalendarScreen({
  completedWorkouts,
  onBack,
  onOpenWorkout,
  onRescheduleScheduledWorkout,
  onStartSession,
  onUnschedule,
  onWorkoutCardViewed,
  scheduledWorkouts,
  themeMode = "dark",
}: ScheduledCalendarScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const topInset = useScreenTopInset(8);
  const tabBarScrollPad = useTabBarScrollPadding();
  const { width: screenWidth } = useWindowDimensions();
  const calendarStripRef = useRef<ScrollView | null>(null);
  const calendarStripItemWidth = Math.floor((screenWidth - 40) / 7);

  const todayDate = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  }, []);
  const todayIso = useMemo(() => toIsoDate(todayDate), [todayDate]);
  const [selectedDate, setSelectedDate] = useState(todayIso);

  const allCalendarDays = useMemo(() => buildCalendarDays(todayDate), [todayDate]);

  useEffect(() => {
    const x = (CALENDAR_DAYS_BACK - 1) * calendarStripItemWidth;
    requestAnimationFrame(() => {
      calendarStripRef.current?.scrollTo({ x, animated: false });
    });
  }, [calendarStripItemWidth]);

  const scrollCalendarToIso = useCallback(
    (iso: string, animated = true) => {
      const dayIndex = allCalendarDays.findIndex((day) => toIsoDate(day) === iso);
      if (dayIndex < 0) {
        return;
      }
      const x = Math.max(0, (dayIndex - 3) * calendarStripItemWidth);
      calendarStripRef.current?.scrollTo({ x, animated });
    },
    [allCalendarDays, calendarStripItemWidth],
  );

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
    for (const [, routines] of map) {
      routines.sort(
        (left, right) =>
          (left.scheduledTimeMinutes ?? 0) - (right.scheduledTimeMinutes ?? 0),
      );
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
    return map;
  }, [completedWorkouts]);

  const selectedDateObject = useMemo(() => {
    const [year, month, day] = selectedDate.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    date.setHours(0, 0, 0, 0);
    return date;
  }, [selectedDate]);

  const scheduledForSelected = scheduledByDate.get(selectedDate) || [];
  const completedForSelected = completedByDate.get(selectedDate) || [];
  const isViewingToday = selectedDate === todayIso;

  const upcomingGroups = useMemo(() => {
    const sorted = [...scheduledWorkouts]
      .filter((routine) => routine.scheduledFor)
      .map((routine) => ({
        routine,
        key: normalizeScheduledDateKey(routine.scheduledFor || ""),
      }))
      .sort((left, right) => {
        const dateCompare = left.key.localeCompare(right.key);
        if (dateCompare !== 0) {
          return dateCompare;
        }
        return (
          (left.routine.scheduledTimeMinutes ?? 0) -
          (right.routine.scheduledTimeMinutes ?? 0)
        );
      });

    const groups: Array<{ dateKey: string; routines: SavedRoutinePreview[] }> = [];
    for (const entry of sorted) {
      const last = groups[groups.length - 1];
      if (last?.dateKey === entry.key) {
        last.routines.push(entry.routine);
      } else {
        groups.push({ dateKey: entry.key, routines: [entry.routine] });
      }
    }
    return groups;
  }, [scheduledWorkouts]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingTop: topInset, paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <Pressable
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onBack}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>SCHEDULE</Text>
          <Text style={styles.title}>Upcoming</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.dateHeaderRow}>
        <View style={styles.dateHeaderNumberWrap}>
          <Text style={[styles.dateHeaderNumber, { color: accent }]}>
            {selectedDateObject.getDate()}
          </Text>
        </View>
        <View style={styles.dateHeaderInfo}>
          <Text style={styles.dateHeaderWeekday}>
            {MONTH_LABELS_LONG[selectedDateObject.getMonth()]}
          </Text>
          <Text style={styles.dateHeaderStatus}>
            {WEEKDAY_LABELS_LONG[selectedDateObject.getDay()]}
            {" • "}
            {scheduledForSelected.length > 0
              ? `${scheduledForSelected.length} scheduled`
              : completedForSelected.length > 0
                ? `${completedForSelected.length} logged`
                : "nothing scheduled"}
          </Text>
        </View>
        {!isViewingToday ? (
          <Pressable
            accessibilityLabel="Go to today"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              setSelectedDate(todayIso);
              scrollCalendarToIso(todayIso, true);
            }}
            style={({ pressed }) => [
              styles.todayButton,
              { borderColor: accent },
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={[styles.todayButtonText, { color: accent }]}>Today</Text>
          </Pressable>
        ) : null}
      </View>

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
              accessibilityRole="button"
              onPress={() => setSelectedDate(iso)}
              style={[styles.stripDayButton, { width: calendarStripItemWidth }]}
            >
              <Text
                style={[
                  styles.stripDayLetter,
                  isToday && styles.stripDayLetterToday,
                  isSelected && styles.stripDayLetterSelected,
                ]}
              >
                {DAY_LABELS_SHORT[day.getDay()][0]}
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
                    { backgroundColor: isSelected ? "#FFFFFF" : accent },
                  ]}
                />
              ) : (
                <View style={styles.stripDayDotPlaceholder} />
              )}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{formatReadableDate(selectedDateObject)}</Text>
        {scheduledForSelected.length > 0 ? (
          scheduledForSelected.map((routine) => (
            <WorkoutCard
              key={routine.id}
              accent="scheduled"
              onOpen={() => onOpenWorkout(routine)}
              onViewed={() =>
                onWorkoutCardViewed?.({
                  ...getWorkoutEventContextFromRoutine(routine, "hub_calendar"),
                  cardType: "calendar_day",
                  tab: "saved",
                })
              }
              onRemove={
                routine.scheduledWorkoutId
                  ? () => onUnschedule(routine.scheduledWorkoutId || routine.id)
                  : undefined
              }
              onReschedule={() => onRescheduleScheduledWorkout(routine)}
              onStart={() => onStartSession(routine)}
              removeLabel="Unschedule"
              routine={routine}
              theme={theme}
            />
          ))
        ) : (
          <View style={styles.emptyDayCard}>
            <Ionicons color={theme.colors.textMuted} name="calendar-outline" size={22} />
            <Text style={styles.emptyDayTitle}>Nothing scheduled this day</Text>
            <Text style={styles.emptyDayBody}>
              Pick another date on the calendar or schedule a workout from your library.
            </Text>
          </View>
        )}
      </View>

      {upcomingGroups.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>All upcoming</Text>
          {upcomingGroups.map((group) => {
            const [year, month, day] = group.dateKey.split("-").map(Number);
            const groupDate = new Date(year, month - 1, day);
            groupDate.setHours(0, 0, 0, 0);
            return (
              <View key={group.dateKey} style={styles.groupBlock}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setSelectedDate(group.dateKey);
                    scrollCalendarToIso(group.dateKey, true);
                  }}
                  style={({ pressed }) => [styles.groupHeader, pressed ? styles.pressed : null]}
                >
                  <Text style={styles.groupHeaderTitle}>
                    {formatReadableDate(groupDate)}
                  </Text>
                  <Text style={styles.groupHeaderMeta}>
                    {group.routines.length}{" "}
                    {group.routines.length === 1 ? "workout" : "workouts"}
                  </Text>
                </Pressable>
                {group.routines.map((routine) => {
                  const timeLabel =
                    typeof routine.scheduledTimeMinutes === "number"
                      ? formatScheduleTimeMinutes(routine.scheduledTimeMinutes)
                      : null;
                  return (
                    <Pressable
                      key={`${group.dateKey}-${routine.id}`}
                      accessibilityRole="button"
                      onPress={() => onOpenWorkout(routine)}
                      style={({ pressed }) => [
                        styles.groupRow,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.groupRowCopy}>
                        <Text numberOfLines={1} style={styles.groupRowTitle}>
                          {routine.title}
                        </Text>
                        <Text numberOfLines={1} style={styles.groupRowMeta}>
                          {[routine.metaLeft, routine.metaRight, timeLabel]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                      <Ionicons
                        color={theme.colors.textMuted}
                        name="chevron-forward"
                        size={16}
                      />
                    </Pressable>
                  );
                })}
              </View>
            );
          })}
        </View>
      ) : null}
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
      paddingTop: 12,
      gap: 16,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 4,
    },
    backButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    titleBlock: {
      flex: 1,
      gap: 2,
    },
    headerSpacer: {
      width: 40,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    dateHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    dateHeaderNumberWrap: {
      minWidth: 44,
    },
    dateHeaderNumber: {
      fontSize: 42,
      lineHeight: 44,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -1.4,
    },
    dateHeaderInfo: {
      flex: 1,
      gap: 2,
    },
    dateHeaderWeekday: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dateHeaderStatus: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    todayButton: {
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    todayButtonText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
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
      gap: 3,
      paddingVertical: 2,
    },
    stripDayLetter: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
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
    section: {
      gap: 10,
    },
    sectionTitle: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    emptyDayCard: {
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 20,
      alignItems: "center",
      gap: 8,
    },
    emptyDayTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    emptyDayBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
    groupBlock: {
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    groupHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    groupHeaderTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    groupHeaderMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    groupRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    groupRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    groupRowTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    groupRowMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    pressed: {
      opacity: 0.86,
    },
  });
