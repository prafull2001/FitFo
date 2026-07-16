import { useMemo } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { ProLock } from "../components/ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import {
  formatCompletedWorkoutDate,
  getCompletedWorkoutDurationSeconds,
  getCompletedWorkoutMeta,
  getCompletedWorkoutSetCount,
  getRoutineDisplayTitle,
} from "../lib/fitfo";
import { useScreenTopInset } from "../lib/appInsets";
import { FREE_HISTORY_SESSIONS } from "../lib/freemium";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

interface WorkoutHistoryTimelineScreenProps {
  onBack: () => void;
  onOpenWorkout: (workout: CompletedWorkoutRecord) => void;
  themeMode?: ThemeMode;
  workouts: CompletedWorkoutRecord[];
}

type TimelineGroup = {
  key: string;
  label: string;
  items: CompletedWorkoutRecord[];
};

function formatDurationLabel(record: CompletedWorkoutRecord): string | null {
  const seconds = getCompletedWorkoutDurationSeconds(record);
  if (seconds == null || seconds < 30) {
    return null;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours}h ${remainder}m` : `${hours}h`;
}

function groupWorkoutsByMonth(workouts: CompletedWorkoutRecord[]): TimelineGroup[] {
  const sorted = [...workouts].sort((left, right) =>
    right.completed_at.localeCompare(left.completed_at),
  );
  const groups = new Map<string, TimelineGroup>();

  for (const workout of sorted) {
    const parsed = new Date(workout.completed_at);
    const key = Number.isNaN(parsed.getTime())
      ? "unknown"
      : `${parsed.getFullYear()}-${parsed.getMonth()}`;
    const label = Number.isNaN(parsed.getTime())
      ? "Earlier"
      : parsed.toLocaleDateString(undefined, { month: "long", year: "numeric" });

    const existing = groups.get(key);
    if (existing) {
      existing.items.push(workout);
    } else {
      groups.set(key, { key, label, items: [workout] });
    }
  }

  return Array.from(groups.values());
}

export function WorkoutHistoryTimelineScreen({
  onBack,
  onOpenWorkout,
  themeMode = "dark",
  workouts,
}: WorkoutHistoryTimelineScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useScreenTopInset(8);
  const { isPro, promptUpgrade } = useEntitlements();

  const groups = useMemo(() => groupWorkoutsByMonth(workouts), [workouts]);
  const visibleWorkouts = isPro ? workouts : workouts.slice(0, FREE_HISTORY_SESSIONS);
  const visibleIds = new Set(visibleWorkouts.map((workout) => workout.id));
  const lockedCount = isPro ? 0 : Math.max(0, workouts.length - FREE_HISTORY_SESSIONS);

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad, paddingTop: topInset },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed ? styles.pressed : null]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <Text style={styles.headerTitle}>Workout history</Text>
        <View style={styles.headerSpacer} />
      </View>

      <Text style={styles.subtitle}>
        Tap a session to view details and edit sets, times, and notes.
      </Text>

      {workouts.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons color={theme.colors.textMuted} name="time-outline" size={28} />
          <Text style={styles.emptyTitle}>No workouts yet</Text>
          <Text style={styles.emptyBody}>
            Finish a session and it will show up here on your timeline.
          </Text>
        </View>
      ) : (
        <ProLock
          locked={!isPro && lockedCount > 0}
          minHeight={120}
          onUnlock={() => promptUpgrade("history")}
          subtitle={`Go Pro to unlock all ${workouts.length} sessions.`}
          themeMode={themeMode}
          title="Unlock full workout history"
        >
          <View style={styles.timeline}>
            {groups.map((group) => (
              <View key={group.key} style={styles.group}>
                <Text style={styles.groupLabel}>{group.label}</Text>
                {group.items.map((workout, index) => {
                  const locked = !visibleIds.has(workout.id);
                  const title = getRoutineDisplayTitle({
                    sourceUrl: workout.source_url,
                    title: workout.title,
                    workoutPlan: workout.workout_plan,
                  });
                  const meta = getCompletedWorkoutMeta(workout);
                  const duration = formatDurationLabel(workout);
                  const setCount = getCompletedWorkoutSetCount(workout.exercises);
                  const isLastInGroup = index === group.items.length - 1;

                  return (
                    <View key={workout.id} style={styles.timelineRow}>
                      <View style={styles.timelineRail}>
                        <View style={styles.timelineDot} />
                        {!isLastInGroup ? <View style={styles.timelineLine} /> : null}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        disabled={locked}
                        onPress={() => onOpenWorkout(workout)}
                        style={({ pressed }) => [
                          styles.sessionCard,
                          locked ? styles.sessionCardLocked : null,
                          pressed && !locked ? styles.pressed : null,
                        ]}
                      >
                        <View style={styles.sessionTopRow}>
                          <Text numberOfLines={1} style={styles.sessionTitle}>
                            {title}
                          </Text>
                          <Ionicons
                            color={theme.colors.textMuted}
                            name="chevron-forward"
                            size={16}
                          />
                        </View>
                        <Text style={styles.sessionDate}>
                          {formatCompletedWorkoutDate(workout.completed_at)}
                        </Text>
                        <Text numberOfLines={1} style={styles.sessionMeta}>
                          {[duration, `${setCount} sets`, meta.metaLeft]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </ProLock>
      )}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    content: {
      gap: 16,
      paddingHorizontal: 20,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    backButton: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.2,
      textAlign: "center",
    },
    headerSpacer: {
      width: 40,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      marginTop: -8,
    },
    emptyCard: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      gap: 8,
      paddingHorizontal: 24,
      paddingVertical: 32,
      ...theme.shadows.softCard,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    timeline: {
      gap: 20,
    },
    group: {
      gap: 10,
    },
    groupLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    timelineRow: {
      flexDirection: "row",
      gap: 12,
    },
    timelineRail: {
      alignItems: "center",
      width: 14,
    },
    timelineDot: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      height: 10,
      marginTop: 16,
      width: 10,
    },
    timelineLine: {
      backgroundColor: theme.colors.borderSoft,
      flex: 1,
      marginTop: 4,
      width: 2,
    },
    sessionCard: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flex: 1,
      gap: 4,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 12,
      ...theme.shadows.softCard,
    },
    sessionCardLocked: {
      opacity: 0.45,
    },
    sessionTopRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
    },
    sessionTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: -0.2,
    },
    sessionDate: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.2,
    },
    sessionMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    pressed: {
      opacity: 0.72,
    },
  });
