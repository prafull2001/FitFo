import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";

import {
  completeLaunchCalendarTask,
  uncompleteLaunchCalendarTask,
  type LaunchCalendar,
  type LaunchCalendarTask,
} from "../../lib/coachApi";
import { getTheme, type ThemeMode } from "../../theme";

function formatTaskDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (!Number.isFinite(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d);
}

function TaskCard({
  task,
  busy,
  theme,
  onToggle,
}: {
  task: LaunchCalendarTask;
  busy: boolean;
  theme: ReturnType<typeof getTheme>;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(task.status === "due_today" || task.status === "overdue");
  const [copied, setCopied] = useState(false);
  const copiedTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimeout.current), []);
  const done = task.status === "done";
  const accent =
    task.status === "due_today"
      ? theme.colors.primary
      : task.status === "overdue"
        ? "#f87171"
        : theme.colors.border;

  return (
    <View
      style={[
        styles.task,
        {
          borderColor: accent,
          backgroundColor:
            task.status === "due_today"
              ? `${theme.colors.primary}14`
              : theme.colors.surface,
        },
      ]}
    >
      <View style={styles.taskRow}>
        <Pressable
          disabled={busy}
          hitSlop={6}
          onPress={onToggle}
          style={[
            styles.check,
            {
              borderColor: done ? "#34d399" : theme.colors.border,
              backgroundColor: done ? "#34d399" : "transparent",
              opacity: busy ? 0.5 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator color={theme.colors.textMuted} size="small" />
          ) : done ? (
            <Ionicons color="#000" name="checkmark" size={14} />
          ) : null}
        </Pressable>
        <View style={styles.taskBody}>
          <View style={styles.taskMeta}>
            <Text
              style={[
                styles.taskTitle,
                { color: done ? theme.colors.textMuted : theme.colors.textPrimary },
                done ? styles.taskTitleDone : null,
              ]}
            >
              {task.title}
            </Text>
            <Text style={[styles.taskDate, { color: theme.colors.textMuted }]}>
              {formatTaskDate(task.date)}
            </Text>
          </View>
          {task.status === "due_today" || task.status === "overdue" ? (
            <Text
              style={[
                styles.badge,
                {
                  color: task.status === "overdue" ? "#f87171" : theme.colors.primary,
                },
              ]}
            >
              {task.status === "overdue" ? "Overdue" : "Due today"}
            </Text>
          ) : null}
          <Text style={[styles.summary, { color: theme.colors.textSecondary }]}>
            {task.summary}
          </Text>
          <Pressable hitSlop={6} onPress={() => setOpen((v) => !v)} style={styles.detailsBtn}>
            <Text style={[styles.detailsLabel, { color: theme.colors.textMuted }]}>
              {open ? "Hide details" : "Caption & examples"}
            </Text>
            <Ionicons
              color={theme.colors.textMuted}
              name={open ? "chevron-up" : "chevron-down"}
              size={14}
            />
          </Pressable>
          {open ? (
            <View style={[styles.details, { borderTopColor: theme.colors.border }]}>
              {task.examples ? (
                <Text style={[styles.detailText, { color: theme.colors.textSecondary }]}>
                  {task.examples}
                </Text>
              ) : null}
              {task.caption ? (
                <View
                  style={[
                    styles.captionBox,
                    { backgroundColor: theme.colors.background, borderColor: theme.colors.border },
                  ]}
                >
                  <Pressable
                    hitSlop={8}
                    onPress={async () => {
                      try {
                        await Clipboard.setStringAsync(task.caption!);
                        setCopied(true);
                        clearTimeout(copiedTimeout.current);
                        copiedTimeout.current = setTimeout(() => setCopied(false), 1500);
                      } catch {
                        /* ignore */
                      }
                    }}
                    style={styles.copyBtn}
                  >
                    <Ionicons color={theme.colors.textMuted} name="copy-outline" size={14} />
                    <Text style={[styles.copyLabel, { color: theme.colors.textMuted }]}>
                      {copied ? "Copied" : "Copy caption"}
                    </Text>
                  </Pressable>
                  <Text style={[styles.detailText, { color: theme.colors.textSecondary }]}>
                    {task.caption}
                  </Text>
                </View>
              ) : null}
              {task.notes ? (
                <Text style={[styles.notes, { color: theme.colors.textMuted }]}>{task.notes}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function LaunchCalendarCard({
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
  const [calendar, setCalendar] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tipsOpen, setTipsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCalendar(initial);
  }, [initial]);

  const pct =
    calendar.total_count > 0
      ? Math.round((calendar.completed_count / calendar.total_count) * 100)
      : 0;

  async function toggle(task: LaunchCalendarTask) {
    setBusyId(task.id);
    setError(null);
    try {
      const next =
        task.status === "done"
          ? await uncompleteLaunchCalendarTask(token, task.id)
          : await completeLaunchCalendarTask(token, task.id);
      setCalendar(next);
      onChange?.(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: `${theme.colors.primary}55` },
      ]}
    >
      <View style={styles.header}>
        <View
          style={[styles.iconWrap, { backgroundColor: `${theme.colors.primary}22` }]}
        >
          <Ionicons color={theme.colors.primary} name="calendar-outline" size={18} />
        </View>
        <View style={styles.headerText}>
          <View style={styles.headerTop}>
            <Text style={[styles.title, { color: theme.colors.textPrimary }]}>{calendar.title}</Text>
            <Text style={[styles.count, { color: theme.colors.textSecondary }]}>
              {calendar.completed_count}/{calendar.total_count}
            </Text>
          </View>
          <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>
            {calendar.subtitle}
          </Text>
          <View style={[styles.track, { backgroundColor: theme.colors.border }]}>
            <View
              style={[
                styles.fill,
                { width: `${pct}%`, backgroundColor: theme.colors.primary },
              ]}
            />
          </View>
          {calendar.all_done ? (
            <Text style={styles.doneMsg}>All posts checked off — ready for launch day.</Text>
          ) : calendar.next_due ? (
            <Text style={[styles.nextUp, { color: theme.colors.textSecondary }]}>
              Next:{" "}
              <Text style={{ color: theme.colors.textPrimary, fontWeight: "600" }}>
                {calendar.next_due.title}
              </Text>
              {calendar.next_due.status === "overdue" ? " (overdue)" : null}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.list}>
        {calendar.tasks.map((task) => (
          <TaskCard
            key={task.id}
            busy={busyId === task.id}
            onToggle={() => void toggle(task)}
            task={task}
            theme={theme}
          />
        ))}
      </View>

      {calendar.tips.length > 0 ? (
        <Pressable onPress={() => setTipsOpen((v) => !v)} style={styles.tipsToggle}>
          <Text style={[styles.tipsLabel, { color: theme.colors.textMuted }]}>
            In-between day ideas
          </Text>
          <Ionicons
            color={theme.colors.textMuted}
            name={tipsOpen ? "chevron-up" : "chevron-down"}
            size={14}
          />
        </Pressable>
      ) : null}
      {tipsOpen
        ? calendar.tips.map((tip) => (
            <Text key={tip} style={[styles.tip, { color: theme.colors.textSecondary }]}>
              · {tip}
            </Text>
          ))
        : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 14,
    overflow: "hidden",
    padding: 14,
  },
  header: { flexDirection: "row", gap: 12 },
  iconWrap: {
    alignItems: "center",
    borderRadius: 12,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  headerText: { flex: 1, minWidth: 0 },
  headerTop: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: "700" },
  count: { fontSize: 13, fontWeight: "600" },
  subtitle: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  track: { borderRadius: 999, height: 5, marginTop: 10, overflow: "hidden" },
  fill: { borderRadius: 999, height: "100%" },
  doneMsg: { color: "#6ee7b7", fontSize: 12, fontWeight: "600", marginTop: 8 },
  nextUp: { fontSize: 12, marginTop: 8 },
  list: { gap: 8, marginTop: 14 },
  task: { borderRadius: 12, borderWidth: 1, padding: 12 },
  taskRow: { flexDirection: "row", gap: 10 },
  check: {
    alignItems: "center",
    borderRadius: 7,
    borderWidth: 1.5,
    height: 24,
    justifyContent: "center",
    marginTop: 1,
    width: 24,
  },
  taskBody: { flex: 1, minWidth: 0 },
  taskMeta: {
    alignItems: "baseline",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  taskTitle: { fontSize: 14, fontWeight: "600" },
  taskTitleDone: { textDecorationLine: "line-through" },
  taskDate: { fontSize: 11 },
  badge: { fontSize: 11, fontWeight: "700", marginTop: 2 },
  summary: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  detailsBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    marginTop: 8,
  },
  detailsLabel: { fontSize: 12, fontWeight: "500" },
  details: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8, marginTop: 10, paddingTop: 10 },
  detailText: { fontSize: 12, lineHeight: 17 },
  captionBox: { borderRadius: 10, borderWidth: 1, padding: 10 },
  copyBtn: { alignItems: "center", flexDirection: "row", gap: 4, marginBottom: 6 },
  copyLabel: { fontSize: 11, fontWeight: "600" },
  notes: { fontSize: 11, fontStyle: "italic", lineHeight: 16 },
  tipsToggle: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    marginTop: 12,
  },
  tipsLabel: { fontSize: 12, fontWeight: "500" },
  tip: { fontSize: 12, lineHeight: 17, marginTop: 6 },
  error: { color: "#f87171", fontSize: 12, marginTop: 8 },
});
