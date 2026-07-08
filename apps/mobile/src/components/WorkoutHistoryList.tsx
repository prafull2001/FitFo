import { useMemo, useState } from "react";
import {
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
import { getRoutineDisplayTitle } from "../lib/fitfo";
import { getImportSourceShortLabel, getImportSourcePlatform } from "../lib/importSource";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, SavedRoutinePreview } from "../types";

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
  onSavePastSession?: (workout: CompletedWorkoutRecord) => Promise<void>;
  onScheduleAgain?: (workout: CompletedWorkoutRecord) => void;
  onStartFromCompleted?: (workout: CompletedWorkoutRecord) => void;
  onStarterDemoStartMeasured?: (rect: WorkoutHistoryMeasureRect | null) => void;
  savedWorkouts?: SavedRoutinePreview[];
  savedPastSessionIds?: ReadonlySet<string>;
  savingCompletedWorkoutId?: string | null;
  schedulingWorkoutId?: string | null;
  searchQuery?: string;
  starterDemoTitle?: string | null;
  themeMode?: ThemeMode;
  workouts: CompletedWorkoutRecord[];
}

const ROW_HEIGHT = 52;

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

function formatSessionExerciseNames(
  exercises: CompletedWorkoutRecord["exercises"],
): string | null {
  if (exercises.length === 0) {
    return null;
  }
  const preview = exercises.slice(0, 4).map((exercise) => exercise.name);
  if (exercises.length > 4) {
    return `${preview.join(", ")} +${exercises.length - 4} more`;
  }
  return preview.join(", ");
}

export function WorkoutHistoryList({
  deletingCompletedWorkoutId = null,
  onDeleteCompletedSession,
  onOpenWorkout,
  searchQuery = "",
  themeMode = "light",
  workouts,
}: WorkoutHistoryListProps) {
  const { isPro, promptUpgrade } = useEntitlements();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [pendingDeleteWorkout, setPendingDeleteWorkout] =
    useState<CompletedWorkoutRecord | null>(null);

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
      <View style={styles.list}>
        {visibleSessions.map((item, index) => {
          const displayTitle = getRoutineDisplayTitle({
            sourceUrl: item.source_url,
            title: item.title,
            workoutPlan: item.workout_plan,
          });
          const isLast = index === visibleSessions.length - 1;

          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Open workout log: ${displayTitle}`}
              onPress={() => onOpenWorkout(item)}
              style={({ pressed }) => [
                styles.row,
                !isLast ? styles.rowBorder : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text numberOfLines={1} style={styles.rowTitle}>
                {displayTitle}
              </Text>
              <Ionicons
                color={theme.colors.textMuted}
                name="chevron-forward"
                size={14}
              />
            </Pressable>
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
    list: {
      borderRadius: 12,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.03)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    noMatchText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "500",
      lineHeight: 19,
      textAlign: "center",
    },
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      minHeight: ROW_HEIGHT,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowBorder: {
      borderBottomColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "600",
      letterSpacing: -0.2,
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
