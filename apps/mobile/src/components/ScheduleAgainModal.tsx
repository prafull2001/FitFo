import {
  useEffect,
  useMemo,
  useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal } from "../lib/appInsets";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { WorkoutSchedulePicker } from "./WorkoutSchedulePicker";
import { useDefaultScheduleTimeMinutes } from "./ScheduleTimePicker";
import {
  normalizeScheduleTimeMinutes,
} from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";

interface ScheduleAgainModalProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  /** When rescheduling, pre-select the workout's current calendar day/time. */
  initialScheduledFor?: string | null;
  initialScheduledTimeMinutes?: number | null;
  isScheduling?: boolean;
  error?: string | null;
  mode?: "schedule" | "reschedule";
  onClose: () => void;
  onConfirm: (scheduledFor: string, scheduledTimeMinutes: number) => void;
  themeMode?: ThemeMode;
}

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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

function normalizeInitialDateIso(
  initialScheduledFor: string | null | undefined,
  upcomingDates: Date[],
  fallbackIso: string | null,
): string | null {
  const trimmed = initialScheduledFor?.trim();
  if (!trimmed) {
    return fallbackIso;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return fallbackIso;
  }
  const [, year, month, day] = match;
  const parsed = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    0,
    0,
    0,
    0,
  );
  return toIsoDate(parsed);
}

export function ScheduleAgainModal({
  visible,
  title,
  subtitle,
  initialScheduledFor = null,
  initialScheduledTimeMinutes = null,
  isScheduling = false,
  error,
  mode = "schedule",
  onClose,
  onConfirm,
  themeMode = "light",
}: ScheduleAgainModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const isReschedule = mode === "reschedule";
  const upcomingDates = useMemo(() => buildUpcomingDates(14), []);
  const defaultDateIso = upcomingDates[0] ? toIsoDate(upcomingDates[0]) : null;
  const defaultScheduleTimeMinutes = useDefaultScheduleTimeMinutes();
  const [selectedDate, setSelectedDate] = useState<string | null>(defaultDateIso);
  const [scheduledTimeMinutes, setScheduledTimeMinutes] = useState(
    defaultScheduleTimeMinutes,
  );
  const [baselineDate, setBaselineDate] = useState<string | null>(null);
  const [baselineTimeMinutes, setBaselineTimeMinutes] = useState(
    defaultScheduleTimeMinutes,
  );

  useEffect(() => {
    if (!visible) {
      return;
    }
    const nextDate = normalizeInitialDateIso(
      initialScheduledFor,
      upcomingDates,
      defaultDateIso,
    );
    const nextTime = normalizeScheduleTimeMinutes(
      initialScheduledTimeMinutes,
      defaultScheduleTimeMinutes,
    );
    setSelectedDate(nextDate);
    setScheduledTimeMinutes(nextTime);
    setBaselineDate(nextDate);
    setBaselineTimeMinutes(nextTime);
  }, [
    defaultDateIso,
    defaultScheduleTimeMinutes,
    initialScheduledFor,
    initialScheduledTimeMinutes,
    upcomingDates,
    visible,
  ]);

  const hasChanges = useMemo(() => {
    if (!selectedDate) {
      return false;
    }
    if (!isReschedule) {
      return true;
    }
    return (
      selectedDate !== baselineDate ||
      scheduledTimeMinutes !== baselineTimeMinutes
    );
  }, [
    baselineDate,
    baselineTimeMinutes,
    isReschedule,
    scheduledTimeMinutes,
    selectedDate,
  ]);

  const confirmLabel = useMemo(() => {
    if (isScheduling) {
      return isReschedule ? "Saving…" : "Scheduling…";
    }
    if (isReschedule) {
      return hasChanges ? "Save schedule" : "No changes";
    }
    return "Schedule workout";
  }, [hasChanges, isReschedule, isScheduling]);

  const handleConfirm = () => {
    if (!selectedDate || isScheduling || !hasChanges) {
      return;
    }
    onConfirm(selectedDate, scheduledTimeMinutes);
  };

  return (
    <FitFoModal
      animationType="fade"
      visible={visible}
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Pressable
            onPress={onClose}
            style={styles.closeButton}
            disabled={isScheduling}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>

          <Text style={styles.eyebrow}>
            {isReschedule ? "Reschedule" : "Schedule"}
          </Text>
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
          {!isReschedule && subtitle ? (
            <Text style={styles.subtitle}>{subtitle}</Text>
          ) : null}

          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            style={styles.scrollBody}
            contentContainerStyle={styles.schedulerBlock}
          >
            <WorkoutSchedulePicker
              currentScheduledFor={isReschedule ? baselineDate : null}
              currentScheduledTimeMinutes={
                isReschedule ? baselineTimeMinutes : null
              }
              onDateChange={setSelectedDate}
              onTimeChange={setScheduledTimeMinutes}
              scheduledTimeMinutes={scheduledTimeMinutes}
              selectedDate={selectedDate}
              themeMode={themeMode}
            />

            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              disabled={!selectedDate || isScheduling || !hasChanges}
              onPress={handleConfirm}
              style={[
                styles.primaryButton,
                !selectedDate || isScheduling || !hasChanges
                  ? styles.primaryButtonDisabled
                  : null,
              ]}
              accessibilityRole="button"
              accessibilityLabel={confirmLabel}
            >
              {isScheduling ? (
                <>
                  <ActivityIndicator color={theme.colors.surface} size="small" />
                  <Text style={styles.primaryButtonText}>{confirmLabel}</Text>
                </>
              ) : (
                <Text style={styles.primaryButtonText}>{confirmLabel}</Text>
              )}
            </Pressable>

            <Pressable
              disabled={isScheduling}
              onPress={onClose}
              style={styles.cancelButton}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.overlay,
      padding: 24,
    },
    card: {
      width: "100%",
      maxWidth: 380,
      maxHeight: "88%",
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 8,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      top: 16,
      right: 16,
      zIndex: 2,
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
      paddingRight: 36,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
      paddingRight: 28,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
    },
    scrollBody: {
      flexGrow: 0,
    },
    schedulerBlock: {
      marginTop: 8,
      gap: 14,
      paddingBottom: 4,
    },
    errorCard: {
      borderRadius: 18,
      backgroundColor: theme.colors.errorSoft,
      padding: 14,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 18,
      paddingVertical: 12,
      ...theme.shadows.primary,
    },
    primaryButtonDisabled: {
      opacity: 0.55,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
      lineHeight: 20,
      textAlign: "center",
    },
    cancelButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 6,
    },
    cancelButtonText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
