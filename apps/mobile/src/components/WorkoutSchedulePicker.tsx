import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";

import { ScheduleTimePicker } from "./ScheduleTimePicker";
import {
  formatScheduleDateLabel,
} from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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

function parseIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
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

function buildUpcomingDates(count: number): Date[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days: Date[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = new Date(today);
    next.setDate(today.getDate() + index);
    days.push(next);
  }
  return days;
}

function formatReadableDate(date: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const reference = new Date(date);
  reference.setHours(0, 0, 0, 0);
  const diffDays = Math.round(
    (reference.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );
  if (diffDays === 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Tomorrow";
  }
  return `${DAY_LABELS[reference.getDay()]}, ${MONTH_LABELS[reference.getMonth()]} ${reference.getDate()}`;
}

function buildDateOptions(
  selectedDate: string | null,
  horizonDays = 14,
): Date[] {
  const upcoming = buildUpcomingDates(horizonDays);
  if (!selectedDate) {
    return upcoming;
  }
  const initial = parseIsoDate(selectedDate);
  if (!initial) {
    return upcoming;
  }
  const initialIso = toIsoDate(initial);
  if (upcoming.some((date) => toIsoDate(date) === initialIso)) {
    return upcoming;
  }
  return [...upcoming, initial].sort(
    (left, right) => left.getTime() - right.getTime(),
  );
}

export interface WorkoutSchedulePickerProps {
  selectedDate: string | null;
  scheduledTimeMinutes: number;
  onDateChange: (scheduledFor: string) => void;
  onTimeChange: (scheduledTimeMinutes: number) => void;
  /** Which sections to render — use split steps in ScheduleWorkoutModal. */
  mode?: "date" | "time" | "both";
  /** Hide inner section labels when the parent shows its own hero. */
  hideSectionLabels?: boolean;
  /** Circle chips with white-on-orange selection for the schedule date step. */
  selectedDayVariant?: "pill" | "circle";
  /** Flatten card chrome when nested in ScheduleWorkoutModal split steps. */
  embedded?: boolean;
  /** When rescheduling, show the workout's existing slot for context. */
  currentScheduledFor?: string | null;
  currentScheduledTimeMinutes?: number | null;
  themeMode?: ThemeMode;
}

export function WorkoutSchedulePicker({
  selectedDate,
  scheduledTimeMinutes,
  onDateChange,
  onTimeChange,
  mode = "both",
  hideSectionLabels = false,
  selectedDayVariant = "pill",
  embedded = false,
  currentScheduledFor = null,
  currentScheduledTimeMinutes = null,
  themeMode = "light",
}: WorkoutSchedulePickerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const upcomingDates = useMemo(
    () => buildDateOptions(selectedDate),
    [selectedDate],
  );
  const showDate = mode === "date" || mode === "both";
  const showTime = mode === "time" || mode === "both";
  const useCircleDays = selectedDayVariant === "circle";

  return (
    <View style={[styles.shell, embedded ? styles.shellEmbedded : null]}>
      {showDate ? (
        <View style={styles.daySection}>
          {hideSectionLabels ? null : <Text style={styles.sectionLabel}>Day</Text>}
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              styles.dayStripContent,
              useCircleDays ? styles.dayStripContentCircle : null,
              embedded ? styles.dayStripContentEmbedded : null,
            ]}
            style={embedded ? styles.dayStripScrollEmbedded : undefined}
          >
            {upcomingDates.map((date) => {
              const iso = toIsoDate(date);
              const isSelected = selectedDate === iso;
              const readable = formatReadableDate(date);
              return (
              <Pressable
                key={iso}
                onPress={() => onDateChange(iso)}
                style={[
                  styles.dayPill,
                  useCircleDays ? styles.dayPillCircle : null,
                  isSelected
                    ? useCircleDays
                      ? styles.dayPillCircleSelected
                      : styles.dayPillSelected
                    : null,
                ]}
                  accessibilityRole="button"
                  accessibilityLabel={`${readable}, ${formatScheduleDateLabel(iso)}`}
                  accessibilityState={{ selected: isSelected }}
                >
                <Text
                  style={[
                    styles.dayPillLabel,
                    useCircleDays ? styles.dayPillLabelCircle : null,
                    isSelected
                      ? useCircleDays
                        ? styles.dayPillLabelCircleSelected
                        : styles.dayPillLabelSelected
                      : null,
                  ]}
                >
                  {DAY_LABELS[date.getDay()].toUpperCase()}
                </Text>
                <Text
                  style={[
                    styles.dayPillNumber,
                    useCircleDays ? styles.dayPillNumberCircle : null,
                    isSelected
                      ? useCircleDays
                        ? styles.dayPillNumberCircleSelected
                        : styles.dayPillNumberSelected
                      : null,
                  ]}
                >
                  {date.getDate()}
                </Text>
                <Text
                  style={[
                    styles.dayPillMonth,
                    useCircleDays ? styles.dayPillMonthCircle : null,
                    isSelected
                      ? useCircleDays
                        ? styles.dayPillMonthCircleSelected
                        : styles.dayPillMonthSelected
                      : null,
                  ]}
                >
                  {MONTH_LABELS[date.getMonth()]}
                </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {showDate && showTime ? <View style={styles.sectionDivider} /> : null}

      {showTime ? (
        <ScheduleTimePicker
          embedded
          onChange={onTimeChange}
          themeMode={themeMode}
          value={scheduledTimeMinutes}
          variant="wheel"
        />
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const onPrimaryText =
    theme.mode === "dark" ? "#0A0A0A" : theme.colors.surface;
  return StyleSheet.create({
    shell: {
      borderRadius: 18,
      backgroundColor:
        theme.mode === "dark" ? "#1A1A1A" : theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 12,
      gap: 12,
    },
    shellEmbedded: {
      backgroundColor: "transparent",
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      gap: 10,
    },
    daySection: {
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    sectionDivider: {
      backgroundColor: theme.colors.borderSoft,
      height: StyleSheet.hairlineWidth,
    },
    dayStripContent: {
      gap: 8,
      paddingVertical: 2,
      paddingRight: 8,
    },
    dayStripContentCircle: {
      paddingVertical: 4,
    },
    dayStripScrollEmbedded: {
      marginHorizontal: -20,
    },
    dayStripContentEmbedded: {
      paddingHorizontal: 20,
      paddingRight: 20,
    },
    dayPill: {
      minWidth: 56,
      borderRadius: 16,
      paddingVertical: 8,
      paddingHorizontal: 8,
      alignItems: "center",
      flexShrink: 0,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    dayPillSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    dayPillCircle: {
      height: 72,
      minWidth: 72,
      width: 72,
      borderRadius: 36,
      paddingHorizontal: 0,
      paddingVertical: 8,
      justifyContent: "center",
      flexShrink: 0,
    },
    dayPillCircleSelected: {
      backgroundColor: theme.colors.primary,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.16)"
          : theme.colors.primary,
      borderWidth: 1,
    },
    dayPillLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
    },
    dayPillLabelCircle: {
      fontSize: 9,
      lineHeight: 11,
      letterSpacing: 0.8,
    },
    dayPillLabelSelected: {
      color: onPrimaryText,
    },
    dayPillLabelCircleSelected: {
      color: "#FFFFFF",
      opacity: 0.92,
    },
    dayPillNumber: {
      marginTop: 2,
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayPillNumberCircle: {
      marginTop: 1,
      fontSize: 18,
      lineHeight: 20,
    },
    dayPillNumberSelected: {
      color: onPrimaryText,
    },
    dayPillNumberCircleSelected: {
      color: "#FFFFFF",
      fontSize: 18,
      lineHeight: 20,
    },
    dayPillMonth: {
      marginTop: 2,
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    dayPillMonthCircle: {
      marginTop: 0,
      fontSize: 10,
      lineHeight: 12,
    },
    dayPillMonthSelected: {
      color: onPrimaryText,
      opacity: 0.72,
    },
    dayPillMonthCircleSelected: {
      color: "#FFFFFF",
      opacity: 0.88,
    },
  });
};
