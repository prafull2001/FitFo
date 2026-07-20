import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { FitFoModal, useScreenBottomInset, useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CoachingProgramWorkout } from "../types";

const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type CoachingWeekAssignment = { day: number; weekday: number };

export type ScheduleCoachingWeekSession = {
  day: number;
  workout: CoachingProgramWorkout;
};

type Props = {
  visible: boolean;
  weekNumber: number;
  sessions: ScheduleCoachingWeekSession[];
  /** Existing Mon=0…Sun=6 picks when editing. */
  initialAssignments?: CoachingWeekAssignment[];
  isEditing?: boolean;
  isSaving?: boolean;
  error?: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  onSave: (assignments: CoachingWeekAssignment[]) => void;
};

function dayNumberFor(workout: CoachingProgramWorkout, index: number): number {
  return workout.day ?? index + 1;
}

export function ScheduleCoachingWeekModal({
  visible,
  weekNumber,
  sessions,
  initialAssignments,
  isEditing = false,
  isSaving = false,
  error = null,
  themeMode = "dark",
  onClose,
  onSave,
}: Props) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const topInset = useScreenTopInset(8);
  const bottomInset = useScreenBottomInset(16);
  const styles = useMemo(
    () => createStyles(theme, isDark),
    [theme, isDark],
  );

  const [picks, setPicks] = useState<Record<number, number | null>>({});

  useEffect(() => {
    if (!visible) return;
    const next: Record<number, number | null> = {};
    for (const session of sessions) {
      next[session.day] = null;
    }
    for (const row of initialAssignments ?? []) {
      if (row.day in next && row.weekday >= 0 && row.weekday <= 6) {
        next[row.day] = row.weekday;
      }
    }
    setPicks(next);
  }, [visible, sessions, initialAssignments]);

  const allAssigned =
    sessions.length > 0 &&
    sessions.every((session) => picks[session.day] != null);

  const selectDay = (sessionDay: number, weekday: number) => {
    setPicks((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        const dayKey = Number(key);
        if (next[dayKey] === weekday && dayKey !== sessionDay) {
          next[dayKey] = null;
        }
      }
      next[sessionDay] = weekday;
      return next;
    });
  };

  const handleSave = () => {
    if (!allAssigned || isSaving) return;
    const assignments: CoachingWeekAssignment[] = sessions.map((session) => ({
      day: session.day,
      weekday: picks[session.day] as number,
    }));
    onSave(assignments);
  };

  return (
    <FitFoModal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: topInset }]}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            hitSlop={12}
            onPress={onClose}
            style={styles.backBtn}
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name="chevron-back"
              size={24}
            />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.title}>
              {isEditing ? "Edit schedule" : "Schedule week"}
              <Text style={styles.titleDot}>.</Text>
            </Text>
            <Text style={styles.sub}>
              Week {weekNumber} · assign a day for each workout
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.body,
            { paddingBottom: bottomInset + 100 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {sessions.map((session, index) => {
            const selected = picks[session.day];
            const exCount = session.workout.exercises?.length ?? 0;
            return (
              <View key={`session-${session.day}`} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>
                      {String.fromCharCode(65 + index)}
                    </Text>
                  </View>
                  <View style={styles.cardTitles}>
                    <Text style={styles.workoutName}>{session.workout.name}</Text>
                    <Text style={styles.workoutMeta}>
                      Day {session.day}
                      {exCount > 0 ? ` · ${exCount} exercises` : ""}
                    </Text>
                  </View>
                </View>
                <View style={styles.chipRow}>
                  {WEEKDAY_LABELS.map((label, weekday) => {
                    const isSelected = selected === weekday;
                    const takenByOther =
                      !isSelected &&
                      Object.entries(picks).some(
                        ([dayKey, value]) =>
                          Number(dayKey) !== session.day && value === weekday,
                      );
                    return (
                      <Pressable
                        key={`${session.day}-${weekday}`}
                        accessibilityLabel={WEEKDAY_NAMES[weekday]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => selectDay(session.day, weekday)}
                        style={[
                          styles.chip,
                          isSelected ? styles.chipSelected : null,
                          takenByOther ? styles.chipTaken : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            isSelected ? styles.chipTextSelected : null,
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            );
          })}

          {!allAssigned ? (
            <Text style={styles.hint}>Pick a day for every workout.</Text>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: bottomInset }]}>
          <Pressable
            disabled={isSaving}
            onPress={onClose}
            style={({ pressed }) => [
              styles.secondaryBtn,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={styles.secondaryBtnText}>Cancel</Text>
          </Pressable>
          <Pressable
            disabled={!allAssigned || isSaving}
            onPress={handleSave}
            style={({ pressed }) => [
              styles.primaryBtn,
              !allAssigned || isSaving ? styles.primaryBtnDisabled : null,
              pressed && allAssigned && !isSaving ? styles.pressed : null,
            ]}
          >
            {isSaving ? (
              <ActivityIndicator
                color={isDark ? "#080808" : "#FFFFFF"}
                size="small"
              />
            ) : (
              <Text style={styles.primaryBtnText}>Save</Text>
            )}
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

export function trainingSessionsForWeek(
  workouts: CoachingProgramWorkout[] | undefined,
): ScheduleCoachingWeekSession[] {
  const list = workouts ?? [];
  const out: ScheduleCoachingWeekSession[] = [];
  list.forEach((workout, index) => {
    if ((workout.exercises?.length ?? 0) === 0) return;
    out.push({ day: dayNumberFor(workout, index), workout });
  });
  return out;
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  isDark: boolean,
) {
  const c = theme.colors;
  return StyleSheet.create({
    root: {
      backgroundColor: c.background,
      flex: 1,
    },
    header: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 12,
      paddingBottom: 12,
    },
    backBtn: {
      padding: 8,
    },
    headerText: {
      flex: 1,
      paddingTop: 6,
      paddingRight: 16,
    },
    title: {
      color: c.textPrimary,
      fontFamily: F.black,
      fontSize: 28,
      letterSpacing: -0.6,
    },
    titleDot: {
      color: c.primary,
    },
    sub: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      marginTop: 4,
    },
    body: {
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    card: {
      backgroundColor: isDark ? "rgba(255,255,255,0.04)" : c.surfaceMuted,
      borderColor: isDark ? "rgba(255,255,255,0.08)" : c.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      gap: 14,
      padding: 14,
    },
    cardHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
    },
    badge: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 8,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    badgeText: {
      color: isDark ? "#1a1208" : "#ffffff",
      fontFamily: F.black,
      fontSize: 15,
    },
    cardTitles: {
      flex: 1,
    },
    workoutName: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    workoutMeta: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 2,
    },
    chipRow: {
      flexDirection: "row",
      gap: 6,
    },
    chip: {
      alignItems: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : c.surface,
      borderColor: isDark ? "rgba(255,255,255,0.1)" : c.borderSoft,
      borderRadius: 8,
      borderWidth: 1,
      flex: 1,
      height: 40,
      justifyContent: "center",
    },
    chipSelected: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipTaken: {
      opacity: 0.45,
    },
    chipText: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    chipTextSelected: {
      color: isDark ? "#1a1208" : "#ffffff",
    },
    hint: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      marginTop: 4,
    },
    error: {
      color: c.error,
      fontFamily: F.semiBold,
      fontSize: 13,
      marginTop: 4,
    },
    footer: {
      borderTopColor: isDark ? "rgba(255,255,255,0.08)" : c.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    secondaryBtn: {
      alignItems: "center",
      borderColor: isDark ? "rgba(255,255,255,0.14)" : c.border,
      borderRadius: 8,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 52,
    },
    secondaryBtnText: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 8,
      flex: 1.2,
      justifyContent: "center",
      minHeight: 52,
    },
    primaryBtnDisabled: {
      opacity: 0.45,
    },
    primaryBtnText: {
      color: isDark ? "#080808" : "#FFFFFF",
      fontFamily: F.black,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.9,
      transform: [{ scale: 0.99 }],
    },
  });
}
