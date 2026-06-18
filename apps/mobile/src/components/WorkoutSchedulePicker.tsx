import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";

import { ScheduleTimePicker } from "./ScheduleTimePicker";
import {
  formatScheduleDateAndTime,
  formatScheduleDateLabel,
  formatScheduleTimeMinutes,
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

  const selectedSummary = useMemo(() => {
    if (!selectedDate) {
      return "Choose a day and time";
    }
    return formatScheduleDateAndTime(selectedDate, scheduledTimeMinutes);
  }, [selectedDate, scheduledTimeMinutes]);

  const currentSummary = useMemo(() => {
    if (!currentScheduledFor?.trim()) {
      return null;
    }
    const timeMinutes =
      typeof currentScheduledTimeMinutes === "number" &&
      currentScheduledTimeMinutes >= 0 &&
      currentScheduledTimeMinutes <= 1439
        ? currentScheduledTimeMinutes
        : scheduledTimeMinutes;
    return formatScheduleDateAndTime(currentScheduledFor, timeMinutes);
  }, [
    currentScheduledFor,
    currentScheduledTimeMinutes,
    scheduledTimeMinutes,
  ]);

  const hasSelectionChanged = useMemo(() => {
    if (!currentScheduledFor?.trim() || !selectedDate) {
      return Boolean(selectedDate);
    }
    const persistedTime =
      typeof currentScheduledTimeMinutes === "number" &&
      currentScheduledTimeMinutes >= 0 &&
      currentScheduledTimeMinutes <= 1439
        ? currentScheduledTimeMinutes
        : scheduledTimeMinutes;
    return (
      selectedDate !== currentScheduledFor.trim() ||
      scheduledTimeMinutes !== persistedTime
    );
  }, [
    currentScheduledFor,
    currentScheduledTimeMinutes,
    scheduledTimeMinutes,
    selectedDate,
  ]);

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.summaryCard,
          hasSelectionChanged ? styles.summaryCardChanged : null,
        ]}
      >
        <Text style={styles.summaryLabel}>
          {hasSelectionChanged && currentSummary ? "New time" : "Scheduled for"}
        </Text>
        <Text style={styles.summaryValue}>{selectedSummary}</Text>
        {currentSummary && hasSelectionChanged ? (
          <Text style={styles.currentValue}>Was {currentSummary}</Text>
        ) : null}
      </View>

      <Text style={styles.sectionLabel}>Day</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.dayStripContent}
      >
        {upcomingDates.map((date) => {
          const iso = toIsoDate(date);
          const isSelected = selectedDate === iso;
          const readable = formatReadableDate(date);
          return (
            <Pressable
              key={iso}
              onPress={() => onDateChange(iso)}
              style={[styles.dayPill, isSelected ? styles.dayPillSelected : null]}
              accessibilityRole="button"
              accessibilityLabel={`${readable}, ${formatScheduleDateLabel(iso)}`}
              accessibilityState={{ selected: isSelected }}
            >
              <Text
                style={[
                  styles.dayPillLabel,
                  isSelected ? styles.dayPillLabelSelected : null,
                ]}
              >
                {DAY_LABELS[date.getDay()].toUpperCase()}
              </Text>
              <Text
                style={[
                  styles.dayPillNumber,
                  isSelected ? styles.dayPillNumberSelected : null,
                ]}
              >
                {date.getDate()}
              </Text>
              <Text
                style={[
                  styles.dayPillMonth,
                  isSelected ? styles.dayPillMonthSelected : null,
                ]}
              >
                {MONTH_LABELS[date.getMonth()]}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.timeSection}>
        <Text style={styles.sectionLabel}>Time</Text>
        <Text style={styles.timeValue}>
          {formatScheduleTimeMinutes(scheduledTimeMinutes)}
        </Text>
      </View>

      <ScheduleTimePicker
        hideHeader
        value={scheduledTimeMinutes}
        onChange={onTimeChange}
        themeMode={themeMode}
      />
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      gap: 12,
    },
    summaryCard: {
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 14,
      gap: 4,
    },
    summaryCardChanged: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
    },
    summaryLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    summaryValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    currentValue: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    timeSection: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
    },
    timeValue: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayStripContent: {
      gap: 8,
      paddingVertical: 2,
      paddingRight: 8,
    },
    dayPill: {
      minWidth: 62,
      borderRadius: 18,
      paddingVertical: 10,
      paddingHorizontal: 10,
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    dayPillSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    dayPillLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
    },
    dayPillLabelSelected: {
      color: theme.colors.surface,
    },
    dayPillNumber: {
      marginTop: 2,
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayPillNumberSelected: {
      color: theme.colors.surface,
    },
    dayPillMonth: {
      marginTop: 2,
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    dayPillMonthSelected: {
      color: theme.colors.surface,
    },
  });
