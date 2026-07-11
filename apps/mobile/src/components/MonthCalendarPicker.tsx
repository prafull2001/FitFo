import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { MONTH_LABELS_LONG, toIsoDate } from "../lib/workoutCalendarDates";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"];

interface MonthCalendarPickerProps {
  selectedIso: string;
  onSelect: (iso: string) => void;
  themeMode?: ThemeMode;
}

function parseIsoDate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function buildMonthCells(year: number, month: number): Array<number | null> {
  const firstDay = new Date(year, month, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = Array.from({ length: startOffset }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(day);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

export function MonthCalendarPicker({
  selectedIso,
  onSelect,
  themeMode = "dark",
}: MonthCalendarPickerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const today = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return now;
  }, []);
  const todayIso = useMemo(() => toIsoDate(today), [today]);
  const selectedDate = useMemo(() => parseIsoDate(selectedIso), [selectedIso]);
  const [viewYear, setViewYear] = useState(selectedDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(selectedDate.getMonth());

  const monthCells = useMemo(
    () => buildMonthCells(viewYear, viewMonth),
    [viewMonth, viewYear],
  );

  useEffect(() => {
    setViewYear(selectedDate.getFullYear());
    setViewMonth(selectedDate.getMonth());
  }, [selectedIso, selectedDate]);

  const canGoNext =
    viewYear < today.getFullYear() ||
    (viewYear === today.getFullYear() && viewMonth < today.getMonth());

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <View style={styles.card}>
      <View style={styles.monthHeader}>
        <Pressable
          accessibilityLabel="Previous month"
          hitSlop={8}
          onPress={() => shiftMonth(-1)}
          style={({ pressed }) => [styles.navButton, pressed ? styles.pressed : null]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={18} />
        </Pressable>
        <Text style={styles.monthTitle}>
          {MONTH_LABELS_LONG[viewMonth]} {viewYear}
        </Text>
        <Pressable
          accessibilityLabel="Next month"
          disabled={!canGoNext}
          hitSlop={8}
          onPress={() => shiftMonth(1)}
          style={({ pressed }) => [
            styles.navButton,
            !canGoNext ? styles.navButtonDisabled : null,
            pressed && canGoNext ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={canGoNext ? theme.colors.textPrimary : theme.colors.textMuted}
            name="chevron-forward"
            size={18}
          />
        </Pressable>
      </View>

      <View style={styles.weekdayRow}>
        {WEEKDAY_LABELS.map((label, index) => (
          <Text key={`${label}-${index}`} style={styles.weekdayLabel}>
            {label}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {monthCells.map((day, index) => {
          if (day == null) {
            return <View key={`empty-${index}`} style={styles.dayCell} />;
          }

          const cellDate = new Date(viewYear, viewMonth, day);
          cellDate.setHours(0, 0, 0, 0);
          const cellIso = toIsoDate(cellDate);
          const isSelected = cellIso === selectedIso;
          const isToday = cellIso === todayIso;
          const isFuture = cellDate.getTime() > today.getTime();
          const isDisabled = isFuture;

          return (
            <Pressable
              key={cellIso}
              accessibilityLabel={`Select ${cellIso}`}
              accessibilityRole="button"
              disabled={isDisabled}
              onPress={() => onSelect(cellIso)}
              style={({ pressed }) => [
                styles.dayCell,
                isSelected ? styles.dayCellSelected : null,
                isToday && !isSelected ? styles.dayCellToday : null,
                isDisabled ? styles.dayCellDisabled : null,
                pressed && !isDisabled ? styles.pressed : null,
              ]}
            >
              <Text
                style={[
                  styles.dayLabel,
                  isSelected ? styles.dayLabelSelected : null,
                  isDisabled ? styles.dayLabelDisabled : null,
                ]}
              >
                {day}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      gap: 10,
      padding: 14,
    },
    monthHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    navButton: {
      alignItems: "center",
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    navButtonDisabled: {
      opacity: 0.35,
    },
    monthTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    weekdayRow: {
      flexDirection: "row",
    },
    weekdayLabel: {
      color: theme.colors.textMuted,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.4,
      textAlign: "center",
      textTransform: "uppercase",
    },
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
    },
    dayCell: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
      width: `${100 / 7}%`,
    },
    dayCellSelected: {
      backgroundColor: theme.colors.primary,
      borderRadius: 20,
    },
    dayCellToday: {
      borderColor: theme.colors.primary,
      borderRadius: 20,
      borderWidth: 1,
    },
    dayCellDisabled: {
      opacity: 0.28,
    },
    dayLabel: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
    },
    dayLabelSelected: {
      color: theme.colors.surface,
    },
    dayLabelDisabled: {
      color: theme.colors.textMuted,
    },
    pressed: {
      opacity: 0.82,
    },
  });
