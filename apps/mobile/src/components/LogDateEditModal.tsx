import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import DateTimePicker, {
  type DateTimePickerEvent,
} from "@react-native-community/datetimepicker";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { MonthCalendarPicker } from "./MonthCalendarPicker";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { toIsoDate } from "../lib/workoutCalendarDates";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

export interface WorkoutTimingResult {
  completedAtIso: string;
  /** Undefined when the original workout had no started_at to anchor a start time. */
  startedAtIso?: string;
}

interface LogDateEditModalProps {
  initialCompletedAtIso: string;
  /** Null/undefined when the workout has no recorded start time. */
  initialStartedAtIso?: string | null;
  isSaving?: boolean;
  onCancel: () => void;
  onSave: (result: WorkoutTimingResult) => void | Promise<void>;
  themeMode?: ThemeMode;
  visible: boolean;
  workoutTitle?: string | null;
  /**
   * "full" (default): edit day + start/end time, with a live duration preview.
   * "dateOnly": just move the calendar day, preserving the existing
   * time-of-day — for screens (e.g. CompletedWorkoutEditScreen) that already
   * have their own dedicated start-time/duration fields.
   */
  mode?: "full" | "dateOnly";
}

type ActivePicker = "start" | "end" | null;

function isoFromDate(date: Date): string {
  return toIsoDate(date);
}

function parseIsoToDay(iso: string): Date {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return new Date();
  }
  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function parseIsoToTime(iso: string | null | undefined, fallback: Date): Date {
  if (iso?.trim()) {
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback;
}

/** Combine a calendar day with a time-of-day into one Date. */
function combine(day: Date, time: Date): Date {
  const next = new Date(day);
  next.setHours(time.getHours(), time.getMinutes(), 0, 0);
  return next;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) {
    return "0m";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours <= 0) {
    return `${minutes}m`;
  }
  if (minutes <= 0) {
    return `${hours}h`;
  }
  return `${hours}h ${minutes}m`;
}

export function LogDateEditModal({
  initialCompletedAtIso,
  initialStartedAtIso,
  isSaving = false,
  onCancel,
  onSave,
  themeMode = "dark",
  visible,
  workoutTitle,
  mode = "full",
}: LogDateEditModalProps) {
  const insets = useScreenInsets();
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const isDateOnly = mode === "dateOnly";

  const [selectedIso, setSelectedIso] = useState(() =>
    isoFromDate(parseIsoToDay(initialCompletedAtIso)),
  );
  const [startTime, setStartTime] = useState(() =>
    parseIsoToTime(initialStartedAtIso, new Date(initialCompletedAtIso)),
  );
  const [endTime, setEndTime] = useState(() => new Date(initialCompletedAtIso));
  const [activePicker, setActivePicker] = useState<ActivePicker>(null);
  const [error, setError] = useState<string | null>(null);
  const hasStartTime = !isDateOnly && Boolean(initialStartedAtIso?.trim());

  useEffect(() => {
    if (!visible) {
      setActivePicker(null);
      return;
    }
    setSelectedIso(isoFromDate(parseIsoToDay(initialCompletedAtIso)));
    setStartTime(parseIsoToTime(initialStartedAtIso, new Date(initialCompletedAtIso)));
    setEndTime(new Date(initialCompletedAtIso));
    setError(null);
  }, [initialCompletedAtIso, initialStartedAtIso, visible]);

  const durationSeconds = useMemo(() => {
    const day = parseIsoToDay(selectedIso);
    const start = combine(day, startTime);
    const end = combine(day, endTime);
    return Math.round((end.getTime() - start.getTime()) / 1000);
  }, [selectedIso, startTime, endTime]);

  const handleTimeChange = (
    which: "start" | "end",
    event: DateTimePickerEvent,
    picked: Date | undefined,
  ) => {
    // Android's imperative dialog fires "dismissed" with no date on cancel;
    // iOS's inline spinner never dismisses on its own.
    if (Platform.OS === "android") {
      setActivePicker(null);
    }
    if (event.type === "dismissed" || !picked) {
      return;
    }
    if (which === "start") {
      setStartTime(picked);
    } else {
      setEndTime(picked);
    }
  };

  const handleSave = async () => {
    const day = parseIsoToDay(selectedIso);

    if (isDateOnly) {
      // Just relocate the day; keep the original time-of-day untouched — the
      // caller (e.g. CompletedWorkoutEditScreen) edits time separately.
      const completed = combine(day, new Date(initialCompletedAtIso));
      if (completed.getTime() > Date.now()) {
        setError("Pick a date that is not in the future.");
        return;
      }
      setError(null);
      await onSave({ completedAtIso: completed.toISOString() });
      return;
    }

    const completed = combine(day, endTime);
    const started = hasStartTime ? combine(day, startTime) : null;

    if (completed.getTime() > Date.now()) {
      setError("End time can't be in the future.");
      return;
    }
    if (started && started.getTime() >= completed.getTime()) {
      setError("Start time must be before the end time.");
      return;
    }

    setError(null);
    await onSave({
      completedAtIso: completed.toISOString(),
      startedAtIso: started ? started.toISOString() : undefined,
    });
  };

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={isSaving ? undefined : onCancel}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      visible={visible}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Platform.OS === "android" ? insets.top : 12,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            disabled={isSaving}
            hitSlop={10}
            onPress={onCancel}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>
            {isDateOnly ? "Change workout date" : "Edit workout log"}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.body}>
          {workoutTitle?.trim() ? (
            <Text numberOfLines={2} style={styles.workoutTitle}>
              {workoutTitle.trim()}
            </Text>
          ) : null}
          <Text style={styles.lead}>
            {isDateOnly
              ? "Move this session to another day. Time of day stays the same."
              : "Fix the date, start time, or end time — handy if you forgot to end a session and it logged a bogus duration."}
          </Text>

          <MonthCalendarPicker
            onSelect={setSelectedIso}
            selectedIso={selectedIso}
            themeMode={themeMode}
          />

          {!isDateOnly ? (
            <>
              <View style={styles.timeRow}>
                {hasStartTime ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActivePicker(activePicker === "start" ? null : "start")}
                    style={({ pressed }) => [
                      styles.timeButton,
                      activePicker === "start" && styles.timeButtonActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.timeLabel}>Start</Text>
                    <Text style={styles.timeValue}>{formatTime(startTime)}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setActivePicker(activePicker === "end" ? null : "end")}
                  style={({ pressed }) => [
                    styles.timeButton,
                    activePicker === "end" && styles.timeButtonActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.timeLabel}>End</Text>
                  <Text style={styles.timeValue}>{formatTime(endTime)}</Text>
                </Pressable>
              </View>

              {hasStartTime ? (
                <Text
                  style={[
                    styles.durationText,
                    durationSeconds <= 0 ? styles.errorText : null,
                  ]}
                >
                  Duration: {durationSeconds > 0 ? formatDuration(durationSeconds) : "—"}
                </Text>
              ) : null}

              {activePicker === "start" ? (
                <DateTimePicker
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  mode="time"
                  onChange={(event, picked) => handleTimeChange("start", event, picked)}
                  themeVariant={themeMode}
                  value={startTime}
                />
              ) : null}
              {activePicker === "end" ? (
                <DateTimePicker
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  mode="time"
                  onChange={(event, picked) => handleTimeChange("end", event, picked)}
                  themeVariant={themeMode}
                  value={endTime}
                />
              ) : null}
            </>
          ) : null}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={isSaving}
            onPress={() => void handleSave()}
            style={({ pressed }) => [
              styles.saveButton,
              isSaving && styles.saveButtonDisabled,
              pressed && !isSaving ? styles.pressed : null,
            ]}
          >
            {isSaving ? (
              <ActivityIndicator color={theme.colors.surface} size="small" />
            ) : (
              <Text style={styles.saveButtonText}>
                {isDateOnly ? "Save date" : "Save"}
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 52,
      paddingHorizontal: 16,
      paddingBottom: 8,
    },
    closeButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 19,
      height: 38,
      justifyContent: "center",
      width: 38,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      textAlign: "center",
    },
    headerSpacer: {
      width: 38,
    },
    body: {
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.3,
      textAlign: "center",
    },
    lead: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
    },
    timeRow: {
      flexDirection: "row",
      gap: 10,
    },
    timeButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flex: 1,
      gap: 4,
      paddingVertical: 12,
    },
    timeButtonActive: {
      borderColor: theme.colors.primary,
    },
    timeLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    timeValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    durationText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      textAlign: "center",
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
    },
    saveButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      justifyContent: "center",
      marginTop: 4,
      minHeight: 54,
      ...theme.shadows.primary,
    },
    saveButtonDisabled: {
      opacity: 0.75,
    },
    saveButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.88,
    },
  });
