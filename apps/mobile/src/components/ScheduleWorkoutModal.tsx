import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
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
  pastWorkoutOptions?: ScheduleWorkoutTarget[];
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

type WorkoutSourceTab = "new" | "past";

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
  if (
    left.title.trim().toLowerCase() === right.title.trim().toLowerCase() &&
    left.workoutId &&
    left.workoutId === right.workoutId
  ) {
    return true;
  }
  return false;
}

function countExercises(plan: WorkoutPlan | null): number {
  if (!plan?.blocks) {
    return 0;
  }
  return plan.blocks.reduce(
    (total, block) => total + block.exercises.length,
    0,
  );
}

function formatWorkoutMeta(option: ScheduleWorkoutTarget): string {
  const exerciseCount = countExercises(option.workoutPlan);
  const sourceLabel = option.metaLeft?.trim() || "Saved";
  if (exerciseCount > 0) {
    return `${sourceLabel} • ${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`;
  }
  if (option.metaRight?.trim()) {
    return `${sourceLabel} • ${option.metaRight}`;
  }
  return sourceLabel;
}

function WorkoutTargetIcon({
  color,
  size = 42,
}: {
  color: string;
  size?: number;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          position: "absolute",
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 2,
          borderColor: color,
          opacity: 0.28,
        }}
      />
      <View
        style={{
          position: "absolute",
          width: size * 0.58,
          height: size * 0.58,
          borderRadius: (size * 0.58) / 2,
          borderWidth: 2,
          borderColor: color,
          opacity: 0.55,
        }}
      />
      <View
        style={{
          width: size * 0.22,
          height: size * 0.22,
          borderRadius: (size * 0.22) / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

function resolveInitialWorkoutTab(
  target: ScheduleWorkoutTarget | null,
  newOptions: ScheduleWorkoutTarget[],
  pastOptions: ScheduleWorkoutTarget[],
): WorkoutSourceTab {
  if (!target) {
    return "new";
  }
  const inPast = pastOptions.some((option) => targetsMatch(option, target));
  const inNew = newOptions.some((option) => targetsMatch(option, target));
  if (inPast && !inNew) {
    return "past";
  }
  return "new";
}

export function ScheduleWorkoutModal({
  visible,
  initialTarget,
  workoutOptions,
  pastWorkoutOptions = [],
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
  const [workoutSourceTab, setWorkoutSourceTab] =
    useState<WorkoutSourceTab>("new");

  const pickerOptions = useMemo(() => {
    if (!initialTarget) {
      return workoutOptions;
    }
    return workoutOptions.length > 0 ? workoutOptions : [initialTarget];
  }, [initialTarget, workoutOptions]);

  const activeWorkoutOptions = useMemo(() => {
    if (isReschedule) {
      return pickerOptions;
    }
    return workoutSourceTab === "past" ? pastWorkoutOptions : pickerOptions;
  }, [isReschedule, pastWorkoutOptions, pickerOptions, workoutSourceTab]);

  useEffect(() => {
    if (visible && !wasVisibleRef.current && initialTarget) {
      setSelectedTarget(initialTarget);
      setWorkoutSourceTab(
        resolveInitialWorkoutTab(initialTarget, pickerOptions, pastWorkoutOptions),
      );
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
    pastWorkoutOptions,
    pickerOptions,
    visible,
  ]);

  useEffect(() => {
    if (!selectedTarget || isReschedule) {
      return;
    }
    const inActiveList = activeWorkoutOptions.some((option) =>
      targetsMatch(option, selectedTarget),
    );
    if (!inActiveList && activeWorkoutOptions[0]) {
      setSelectedTarget(activeWorkoutOptions[0]);
    }
  }, [activeWorkoutOptions, isReschedule, selectedTarget]);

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
    if (selectedTarget?.title) {
      return `Schedule ${selectedTarget.title}`;
    }
    return "Schedule workout";
  }, [hasChanges, isReschedule, isScheduling, selectedTarget?.title]);

  const handleConfirm = () => {
    if (!selectedDate || isScheduling || !hasChanges || !selectedTarget) {
      return;
    }
    onConfirm(selectedDate, scheduledTimeMinutes, selectedTarget);
  };

  const headerTitle = isReschedule ? "Reschedule workout" : "Schedule workout";
  const showPastTab = !isReschedule && pastWorkoutOptions.length > 0;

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
                {!isReschedule ? (
                  <Text style={styles.subtitle}>
                    Choose a fresh routine or repeat a past session, then set when.
                  </Text>
                ) : null}

                {!isReschedule ? (
                  <View style={styles.workoutPickerBlock}>
                    <View style={styles.workoutPickerHeader}>
                      <Text style={styles.sectionLabel}>Workout</Text>
                      {showPastTab ? (
                        <View style={styles.sourceTabs}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{
                              selected: workoutSourceTab === "new",
                            }}
                            onPress={() => setWorkoutSourceTab("new")}
                            style={[
                              styles.sourceTab,
                              workoutSourceTab === "new"
                                ? styles.sourceTabSelected
                                : null,
                            ]}
                          >
                            <Text
                              style={[
                                styles.sourceTabText,
                                workoutSourceTab === "new"
                                  ? styles.sourceTabTextSelected
                                  : null,
                              ]}
                            >
                              New
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{
                              selected: workoutSourceTab === "past",
                            }}
                            onPress={() => setWorkoutSourceTab("past")}
                            style={[
                              styles.sourceTab,
                              workoutSourceTab === "past"
                                ? styles.sourceTabSelected
                                : null,
                            ]}
                          >
                            <Text
                              style={[
                                styles.sourceTabText,
                                workoutSourceTab === "past"
                                  ? styles.sourceTabTextSelected
                                  : null,
                              ]}
                            >
                              Past
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.workoutList}>
                      {activeWorkoutOptions.length > 0 ? (
                        activeWorkoutOptions.map((option) => {
                          const isSelected = targetsMatch(option, selectedTarget);
                          const meta = formatWorkoutMeta(option);

                          return (
                            <Pressable
                              key={option.id}
                              accessibilityRole="button"
                              accessibilityLabel={`Select workout: ${option.title}`}
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => setSelectedTarget(option)}
                              style={[
                                styles.workoutRow,
                                isSelected ? styles.workoutRowSelected : null,
                              ]}
                            >
                              <View style={styles.workoutRowIconWrap}>
                                <WorkoutTargetIcon
                                  color={isSelected ? accent : theme.colors.textMuted}
                                  size={28}
                                />
                              </View>
                              <View style={styles.workoutRowCopy}>
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.workoutRowTitle,
                                    !isSelected ? styles.workoutRowTitleMuted : null,
                                  ]}
                                >
                                  {option.title}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.workoutRowMeta,
                                    !isSelected ? styles.workoutRowMetaMuted : null,
                                  ]}
                                >
                                  {meta}
                                </Text>
                              </View>
                              <View
                                style={[
                                  styles.workoutRowCheck,
                                  isSelected ? styles.workoutRowCheckSelected : null,
                                ]}
                              >
                                {isSelected ? (
                                  <Ionicons color="#0A0A0A" name="checkmark" size={14} />
                                ) : null}
                              </View>
                            </Pressable>
                          );
                        })
                      ) : (
                        <View style={styles.workoutEmptyCard}>
                          <Text style={styles.workoutEmptyText}>
                            {workoutSourceTab === "past"
                              ? "No past sessions yet."
                              : "No workouts available."}
                          </Text>
                        </View>
                      )}
                    </View>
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
              </>
            ) : null}
          </ScrollView>

          {selectedTarget ? (
            <View
              style={[
                styles.footer,
                { paddingBottom: Math.max(insets.bottom, 16) },
              ]}
            >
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
                    <ActivityIndicator color="#0A0A0A" size="small" />
                    <Text style={styles.primaryButtonText}>{confirmLabel}</Text>
                  </>
                ) : (
                  <Text style={styles.primaryButtonText}>{confirmLabel}</Text>
                )}
              </Pressable>
            </View>
          ) : null}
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
      fontSize: 15,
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
      paddingTop: 12,
      paddingBottom: 20,
      gap: 14,
    },
    cardContentCompact: {
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 18,
      gap: 12,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    subtitle: {
      marginTop: -6,
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    workoutPickerBlock: {
      gap: 10,
    },
    workoutPickerHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    sourceTabs: {
      flexDirection: "row",
      borderRadius: 999,
      padding: 3,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      gap: 2,
    },
    sourceTab: {
      borderRadius: 999,
      paddingVertical: 6,
      paddingHorizontal: 14,
    },
    sourceTabSelected: {
      backgroundColor: theme.colors.primary,
    },
    sourceTabText: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sourceTabTextSelected: {
      color: theme.mode === "dark" ? "#0A0A0A" : theme.colors.surface,
    },
    workoutList: {
      gap: 8,
    },
    workoutRow: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      paddingVertical: 12,
      paddingHorizontal: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    workoutRowSelected: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
    },
    workoutRowIconWrap: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    workoutRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    workoutRowTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.25,
    },
    workoutRowTitleMuted: {
      color: theme.colors.textSecondary,
    },
    workoutRowMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    workoutRowMetaMuted: {
      opacity: 0.85,
    },
    workoutRowCheck: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    workoutRowCheckSelected: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.primary,
    },
    workoutEmptyCard: {
      width: "100%",
      borderRadius: 18,
      padding: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    workoutEmptyText: {
      color: theme.colors.textMuted,
      fontSize: 14,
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
    footer: {
      paddingHorizontal: 20,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor: theme.mode === "dark" ? "#0B0B0B" : theme.colors.background,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 18,
      paddingVertical: 12,
      ...theme.shadows.primary,
    },
    primaryButtonDisabled: {
      opacity: 0.55,
    },
    primaryButtonText: {
      color: theme.mode === "dark" ? "#0A0A0A" : theme.colors.surface,
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
      lineHeight: 18,
      textAlign: "center",
    },
  });
