import { useEffect, useMemo, useState } from "react";
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  UIManager,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import {
  completeLaunchCalendarTask,
  uncompleteLaunchCalendarTask,
  type LaunchCalendar,
  type LaunchCalendarTask,
} from "../../lib/coachApi";
import { getTheme, type ThemeMode } from "../../theme";

if (Platform.OS === "android") {
  UIManager.setLayoutAnimationEnabledExperimental?.(true);
}

function withTaskDone(
  calendar: LaunchCalendar,
  taskId: string,
  done: boolean,
): LaunchCalendar {
  const tasks = calendar.tasks.map((task) =>
    task.id === taskId
      ? {
          ...task,
          status: (done ? "done" : "upcoming") as LaunchCalendarTask["status"],
          completed_at: done ? new Date().toISOString() : null,
        }
      : task,
  );
  const completed = tasks.filter((task) => task.status === "done").length;
  return {
    ...calendar,
    tasks,
    completed_count: completed,
    all_done: calendar.total_count > 0 && completed >= calendar.total_count,
  };
}

/**
 * The Overview centerpiece — the coach's launch steps as one simple checklist.
 * Tap a step to check it off; it drops to the bottom crossed out (tap again to
 * undo). Optimistic toggle, then the server's calendar is authoritative.
 */
export function LaunchChecklistCard({
  calendar: initial,
  token,
  themeMode = "dark",
  onChange,
}: {
  calendar: LaunchCalendar;
  token: string;
  themeMode?: ThemeMode;
  onChange?: (next: LaunchCalendar) => void;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [calendar, setCalendar] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCalendar(initial);
  }, [initial]);

  const ordered = useMemo(() => {
    const open = calendar.tasks.filter((task) => task.status !== "done");
    const done = calendar.tasks.filter((task) => task.status === "done");
    return [...open, ...done];
  }, [calendar.tasks]);

  const remaining = Math.max(0, calendar.total_count - calendar.completed_count);
  const pct =
    calendar.total_count > 0
      ? Math.round((calendar.completed_count / calendar.total_count) * 100)
      : 0;

  const toggle = (task: LaunchCalendarTask) => {
    if (busyId) return;
    const makeDone = task.status !== "done";
    setBusyId(task.id);
    setError(null);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setCalendar((prev) => withTaskDone(prev, task.id, makeDone));
    const call = makeDone ? completeLaunchCalendarTask : uncompleteLaunchCalendarTask;
    call(token, task.id)
      .then((next) => {
        setCalendar(next);
        onChange?.(next);
      })
      .catch(() => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setCalendar((prev) => withTaskDone(prev, task.id, !makeDone));
        setError("Couldn't update — try again.");
      })
      .finally(() => setBusyId(null));
  };

  return (
    <View style={styles.card}>
      <LinearGradient
        colors={[`${theme.colors.primary}30`, "transparent"]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0.1, y: 0.85 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={styles.headerRow}>
        <Text style={styles.kicker}>LAUNCH CHECKLIST</Text>
        <Text translate={false} style={styles.countText}>
          {calendar.completed_count}/{calendar.total_count}
        </Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${pct}%` }]} />
      </View>
      <Text translate={false} style={styles.remainingText}>
        {calendar.all_done
          ? "All steps done — you're fully launched."
          : remaining === 1
            ? "1 step left to fully launch"
            : `${remaining} steps left to fully launch`}
      </Text>
      <View style={styles.list}>
        {ordered.map((task) => {
          const done = task.status === "done";
          return (
            <Pressable
              key={task.id}
              disabled={busyId === task.id}
              onPress={() => toggle(task)}
              style={({ pressed }) => [styles.taskRow, pressed ? styles.taskRowPressed : null]}
            >
              <View style={[styles.check, done ? styles.checkDone : null]}>
                {done ? (
                  <Ionicons color={theme.colors.background} name="checkmark" size={16} />
                ) : null}
              </View>
              <Text
                numberOfLines={2}
                translate={false}
                style={[styles.taskTitle, done ? styles.taskTitleDone : null]}
              >
                {task.title}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? (
        <Text translate={false} style={styles.errorText}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: `${colors.primary}40`,
      borderRadius: 18,
      borderWidth: 1,
      gap: 12,
      overflow: "hidden",
      padding: 16,
    },
    headerRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    kicker: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 1,
    },
    countText: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 20,
    },
    track: {
      backgroundColor: colors.track,
      borderRadius: 4,
      height: 8,
      overflow: "hidden",
    },
    fill: {
      backgroundColor: colors.primary,
      borderRadius: 4,
      height: "100%",
    },
    remainingText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    list: {
      gap: 4,
      marginTop: 2,
    },
    taskRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingVertical: 7,
    },
    taskRowPressed: {
      opacity: 0.8,
    },
    check: {
      alignItems: "center",
      borderColor: colors.border,
      borderRadius: 15,
      borderWidth: 1.5,
      height: 30,
      justifyContent: "center",
      width: 30,
    },
    checkDone: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    taskTitle: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14.5,
    },
    taskTitleDone: {
      color: colors.textMuted,
      textDecorationLine: "line-through",
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 12,
    },
  });
}
