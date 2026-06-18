import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WorkoutSchedulePicker } from "./WorkoutSchedulePicker";
import { useDefaultScheduleTimeMinutes } from "./ScheduleTimePicker";
import { getBrandAccent } from "./WorkoutCard";
import { getWorkoutImage } from "../lib/workoutImages";
import { normalizeScheduleTimeMinutes } from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";
import type { WorkoutPlan } from "../types";

export interface ScheduleWorkoutTarget {
  id: string;
  title: string;
  description: string | null;
  workoutId: string | null;
  jobId: string | null;
  sourceUrl: string | null;
  workoutPlan: WorkoutPlan | null;
  metaLeft: string;
  metaRight: string;
  badgeLabel: string | null;
  thumbnailUrl?: string | null;
  savedWorkoutId: string | null;
  scheduledWorkoutId?: string | null;
  initialScheduledFor?: string | null;
  initialScheduledTimeMinutes?: number | null;
  mode?: "schedule" | "reschedule";
}

interface ScheduleWorkoutModalProps {
  visible: boolean;
  initialTarget: ScheduleWorkoutTarget | null;
  workoutOptions: ScheduleWorkoutTarget[];
  isScheduling?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (
    scheduledFor: string,
    scheduledTimeMinutes: number,
    target: ScheduleWorkoutTarget,
  ) => void;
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

function targetsMatch(
  left: ScheduleWorkoutTarget,
  right: ScheduleWorkoutTarget,
): boolean {
  if (left.id === right.id) {
    return true;
  }
  if (left.savedWorkoutId && left.savedWorkoutId === right.savedWorkoutId) {
    return true;
  }
  return false;
}

export function ScheduleWorkoutModal({
  visible,
  initialTarget,
  workoutOptions,
  isScheduling = false,
  error,
  onClose,
  onConfirm,
  themeMode = "light",
}: ScheduleWorkoutModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const isCompactPhone = screenWidth <= 430;
  const isReschedule = initialTarget?.mode === "reschedule";
  const upcomingDates = useMemo(() => buildUpcomingDates(14), []);
  const defaultDateIso = upcomingDates[0] ? toIsoDate(upcomingDates[0]) : null;
  const defaultScheduleTimeMinutes = useDefaultScheduleTimeMinutes();
  const wasVisibleRef = useRef(visible);

  const [selectedTarget, setSelectedTarget] = useState<ScheduleWorkoutTarget | null>(
    initialTarget,
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(defaultDateIso);
  const [scheduledTimeMinutes, setScheduledTimeMinutes] = useState(
    defaultScheduleTimeMinutes,
  );
  const [baselineDate, setBaselineDate] = useState<string | null>(null);
  const [baselineTimeMinutes, setBaselineTimeMinutes] = useState(
    defaultScheduleTimeMinutes,
  );

  useEffect(() => {
    if (visible && !wasVisibleRef.current && initialTarget) {
      setSelectedTarget(initialTarget);
      const nextDate = normalizeInitialDateIso(
        initialTarget.initialScheduledFor,
        defaultDateIso,
      );
      const nextTime = normalizeScheduleTimeMinutes(
        initialTarget.initialScheduledTimeMinutes,
        defaultScheduleTimeMinutes,
      );
      setSelectedDate(nextDate);
      setScheduledTimeMinutes(nextTime);
      setBaselineDate(nextDate);
      setBaselineTimeMinutes(nextTime);
    }
    wasVisibleRef.current = visible;
  }, [
    defaultDateIso,
    defaultScheduleTimeMinutes,
    initialTarget,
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
    if (!selectedDate || isScheduling || !hasChanges || !selectedTarget) {
      return;
    }
    onConfirm(selectedDate, scheduledTimeMinutes, selectedTarget);
  };

  const pickerOptions = useMemo(() => {
    if (!initialTarget) {
      return workoutOptions;
    }
    return workoutOptions.length > 0 ? workoutOptions : [initialTarget];
  }, [initialTarget, workoutOptions]);

  const headerTitle = isReschedule ? "Reschedule workout" : "Schedule workout";

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={[styles.pageRoot, { paddingTop: insets.top }]}>
        <View style={styles.pageSafeArea}>
          <View style={styles.pageHeader}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              disabled={isScheduling}
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [
                styles.headerCloseButton,
                pressed ? styles.headerCloseButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name="close" size={20} />
            </Pressable>
            <Text style={styles.headerTitle}>{headerTitle}</Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={[
              styles.cardContent,
              isCompactPhone ? styles.cardContentCompact : null,
            ]}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={styles.cardScroll}
          >
            {selectedTarget ? (
              <>
                <Text style={styles.title}>
                  {isReschedule ? selectedTarget.title : "Pick a workout"}
                </Text>
                {!isReschedule && selectedTarget.description ? (
                  <Text style={styles.subtitle}>{selectedTarget.description}</Text>
                ) : null}

                {!isReschedule ? (
                  <View style={styles.workoutPickerBlock}>
                    <Text style={styles.sectionLabel}>Workout</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.workoutStrip}
                    >
                      {pickerOptions.map((option) => {
                        const isSelected = targetsMatch(option, selectedTarget);
                        const exercises = option.workoutPlan?.blocks?.flatMap(
                          (block) => block.exercises.map((exercise) => exercise.name),
                        );
                        const thumbSource = getWorkoutImage(option.title, exercises);
                        const meta = [option.metaLeft, option.metaRight]
                          .filter(Boolean)
                          .join(" · ");

                        return (
                          <Pressable
                            key={option.id}
                            accessibilityRole="button"
                            accessibilityLabel={`Select workout: ${option.title}`}
                            accessibilityState={{ selected: isSelected }}
                            onPress={() => setSelectedTarget(option)}
                            style={[
                              styles.workoutCard,
                              isSelected ? styles.workoutCardSelected : null,
                            ]}
                          >
                            {thumbSource ? (
                              <Image source={thumbSource} style={styles.workoutThumb} />
                            ) : (
                              <View style={styles.workoutThumbFallback}>
                                <Ionicons
                                  color={accent}
                                  name="barbell-outline"
                                  size={18}
                                />
                              </View>
                            )}
                            <Text
                              numberOfLines={2}
                              style={styles.workoutCardTitle}
                            >
                              {option.title}
                            </Text>
                            {meta ? (
                              <Text numberOfLines={1} style={styles.workoutCardMeta}>
                                {meta}
                              </Text>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                ) : null}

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
                  accessibilityLabel={confirmLabel}
                  accessibilityRole="button"
                  disabled={!selectedDate || isScheduling || !hasChanges}
                  onPress={handleConfirm}
                  style={[
                    styles.primaryButton,
                    !selectedDate || isScheduling || !hasChanges
                      ? styles.primaryButtonDisabled
                      : null,
                  ]}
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
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    pageRoot: {
      flex: 1,
      backgroundColor: theme.mode === "dark" ? "#0B0B0B" : theme.colors.background,
    },
    pageSafeArea: {
      flex: 1,
    },
    pageHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 6,
    },
    headerCloseButton: {
      height: 38,
      width: 38,
      borderRadius: 19,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    headerCloseButtonPressed: {
      opacity: 0.7,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    headerSpacer: {
      width: 38,
    },
    cardScroll: {
      width: "100%",
      flex: 1,
    },
    cardContent: {
      paddingHorizontal: 20,
      paddingTop: 14,
      paddingBottom: 48,
      gap: 18,
    },
    cardContentCompact: {
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 40,
      gap: 16,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 32,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    subtitle: {
      marginTop: -8,
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    workoutPickerBlock: {
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    workoutStrip: {
      gap: 10,
      paddingRight: 8,
    },
    workoutCard: {
      width: 148,
      borderRadius: 18,
      padding: 12,
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    workoutCardSelected: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
    },
    workoutThumb: {
      width: "100%",
      height: 72,
      borderRadius: 12,
    },
    workoutThumbFallback: {
      width: "100%",
      height: 72,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    workoutCardTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
      minHeight: 38,
    },
    workoutCardMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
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
      marginTop: 4,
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
  });
