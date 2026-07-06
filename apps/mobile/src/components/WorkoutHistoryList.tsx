import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { DeleteHistoryWorkoutConfirmModal } from "./DeleteHistoryWorkoutConfirmModal";
import { useEntitlements } from "../context/EntitlementsContext";
import { FREE_HISTORY_SESSIONS } from "../lib/freemium";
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
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

export type WorkoutHistoryMeasureRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

interface WorkoutHistoryListProps {
  deletingCompletedWorkoutId?: string | null;
  onDeleteCompletedSession?: (workout: CompletedWorkoutRecord) => Promise<void>;
  onOpenWorkout: (workout: CompletedWorkoutRecord) => void;
  onScheduleAgain?: (workout: CompletedWorkoutRecord) => void;
  onStartFromCompleted?: (workout: CompletedWorkoutRecord) => void;
  onStarterDemoStartMeasured?: (rect: WorkoutHistoryMeasureRect | null) => void;
  schedulingWorkoutId?: string | null;
  searchQuery?: string;
  starterDemoTitle?: string | null;
  themeMode?: ThemeMode;
  workouts: CompletedWorkoutRecord[];
}

function completedWorkoutSourceLabel(
  url: string | null | undefined,
): string | null {
  return getImportSourceShortLabel(getImportSourcePlatform(url));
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

function MeasuredTarget({
  children,
  onMeasured,
}: {
  children: ReactNode;
  onMeasured?: (rect: WorkoutHistoryMeasureRect | null) => void;
}) {
  const ref = useRef<View | null>(null);
  const report = () => {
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
  };
  return (
    <View
      collapsable={false}
      ref={(node) => {
        ref.current = node;
      }}
      onLayout={report}
    >
      {children}
    </View>
  );
}

function formatSessionExerciseNames(
  exercises: CompletedWorkoutRecord["exercises"],
): string | null {
  if (exercises.length === 0) {
    return null;
  }
  const preview = exercises.slice(0, 3).map((exercise) => exercise.name);
  if (exercises.length > 3) {
    return `${preview.join(", ")} +${exercises.length - 3}`;
  }
  return preview.join(", ");
}

export function WorkoutHistoryList({
  deletingCompletedWorkoutId = null,
  onDeleteCompletedSession,
  onOpenWorkout,
  onScheduleAgain,
  onStartFromCompleted,
  onStarterDemoStartMeasured,
  schedulingWorkoutId = null,
  searchQuery = "",
  starterDemoTitle,
  themeMode = "light",
  workouts,
}: WorkoutHistoryListProps) {
  const { isPro, promptUpgrade } = useEntitlements();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [pendingDeleteWorkout, setPendingDeleteWorkout] =
    useState<CompletedWorkoutRecord | null>(null);

  const starterKey = starterDemoTitle?.trim().toLowerCase() ?? "";

  const filteredWorkouts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return workouts;
    }
    return workouts.filter((item) => {
      const displayTitle = getRoutineDisplayTitle({
        sourceUrl: item.source_url,
        title: item.title,
        workoutPlan: item.workout_plan,
      });
      const haystack = [
        displayTitle,
        completedWorkoutSourceLabel(item.source_url) ?? "",
        formatSessionExerciseNames(item.exercises) ?? "",
        completedWorkoutDayShort(item.completed_at),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [searchQuery, workouts]);

  const visibleSessions = isPro
    ? filteredWorkouts
    : filteredWorkouts.slice(0, FREE_HISTORY_SESSIONS);
  const lockedSessionCount = isPro
    ? 0
    : Math.max(0, filteredWorkouts.length - FREE_HISTORY_SESSIONS);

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

  if (workouts.length === 0) {
    return null;
  }

  if (filteredWorkouts.length === 0) {
    return (
      <Text style={styles.noMatchText}>No past sessions match your search.</Text>
    );
  }

  if (visibleSessions.length === 0 && lockedSessionCount === 0) {
    return null;
  }

  return (
    <>
      <View style={styles.sessionList}>
        {visibleSessions.map((item) => {
          const displayTitle = getRoutineDisplayTitle({
            sourceUrl: item.source_url,
            title: item.title,
            workoutPlan: item.workout_plan,
          });
          const isStarterRow =
            starterKey.length > 0 &&
            displayTitle.trim().toLowerCase() === starterKey;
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
          const exerciseNameLine = formatSessionExerciseNames(item.exercises);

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
                {!exerciseNameLine ? (
                  <View style={styles.sessionIcon}>
                    <Ionicons
                      color={sessionIconColor}
                      name={sessionIconName}
                      size={17}
                    />
                  </View>
                ) : null}
                <View style={styles.sessionCopy}>
                  <Text numberOfLines={1} style={styles.sessionTitle}>
                    {displayTitle}
                  </Text>
                  {metaLine ? (
                    <Text numberOfLines={1} style={styles.sessionMeta}>
                      {metaLine}
                    </Text>
                  ) : null}
                  {exerciseNameLine ? (
                    <Text numberOfLines={2} style={styles.sessionExerciseHint}>
                      {exerciseNameLine}
                    </Text>
                  ) : null}
                </View>
              </Pressable>

              {onStartFromCompleted ? (
                <MeasuredTarget
                  onMeasured={
                    isStarterRow ? onStarterDemoStartMeasured : undefined
                  }
                >
                  <Pressable
                    disabled={!canReplayCompletedSession(item)}
                    onPress={() => onStartFromCompleted(item)}
                    style={({ pressed }) => [
                      styles.startBtn,
                      !canReplayCompletedSession(item) && styles.startBtnMuted,
                      pressed &&
                        canReplayCompletedSession(item) &&
                        styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Start ${displayTitle}`}
                  >
                    <Ionicons color="#fff" name="play" size={11} />
                    <Text style={styles.startBtnText}>Start</Text>
                  </Pressable>
                </MeasuredTarget>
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
                  hitSlop={12}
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
                      size={18}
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
            <Ionicons color={theme.colors.primary} name="lock-closed" size={18} />
          </View>
          <View style={styles.historyLockCopy}>
            <Text numberOfLines={1} style={styles.historyLockTitle}>
              {lockedSessionCount} more{" "}
              {lockedSessionCount === 1 ? "session" : "sessions"} locked
            </Text>
            <Text numberOfLines={1} style={styles.historyLockSub}>
              Unlock your full history with Pro
            </Text>
          </View>
          <Ionicons color={theme.colors.primary} name="chevron-forward" size={16} />
        </Pressable>
      ) : null}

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
    sessionList: {
      gap: 12,
    },
    noMatchText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "500",
      lineHeight: 19,
      textAlign: "center",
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
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.22)"
          : theme.colors.borderSoft,
    },
    sessionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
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
      fontSize: 12,
      lineHeight: 16,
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
      width: 34,
      height: 34,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      flexShrink: 0,
    },
    closeBtn: {
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    pressed: {
      opacity: 0.85,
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
    historyLockCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    historyLockTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
      lineHeight: 19,
    },
    historyLockSub: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
