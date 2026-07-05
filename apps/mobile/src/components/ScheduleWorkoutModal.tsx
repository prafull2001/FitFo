import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LinearGradient } from "expo-linear-gradient";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useDeviceInsets } from "../lib/appInsets";

import { WorkoutSchedulePicker } from "./WorkoutSchedulePicker";
import { useDefaultScheduleTimeMinutes } from "./ScheduleTimePicker";
import { getBrandAccent } from "./WorkoutCard";
import {
  buildQuickStartScheduleTarget,
  buildTemplateScheduleTargets,
  countScheduleChoicesByCategory,
  filterScheduleChoices,
  formatScheduleChoiceMeta,
  getScheduleOptionCategory,
  mergeScheduleChoices,
  QUICK_START_SCHEDULE_ID,
  SCHEDULE_WORKOUT_FILTERS,
  scheduleTargetsMatch,
  type ScheduleWorkoutCategory,
  type ScheduleWorkoutTarget,
} from "../lib/scheduleWorkoutPicker";
import {
  formatScheduleDateHeading,
  formatScheduleDateOrbParts,
  getScheduleDateRelativeKind,
  normalizeScheduleTimeMinutes,
} from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";

export const HUB_SCHEDULE_PLACEHOLDER_ID = "__hub_schedule__";
export { QUICK_START_SCHEDULE_ID, buildQuickStartScheduleTarget };
export type { ScheduleWorkoutTarget };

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
    scheduledTimeMinutes: number | null,
    target: ScheduleWorkoutTarget,
  ) => void;
  themeMode?: ThemeMode;
}

function isPlaceholderTarget(target: ScheduleWorkoutTarget | null | undefined): boolean {
  return target?.id === HUB_SCHEDULE_PLACEHOLDER_ID;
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

function resolveInitialScheduleTarget(
  initialTarget: ScheduleWorkoutTarget | null,
  choices: ScheduleWorkoutTarget[],
): ScheduleWorkoutTarget | null {
  if (choices.length === 0) {
    return isPlaceholderTarget(initialTarget) ? null : initialTarget;
  }
  if (
    initialTarget &&
    !isPlaceholderTarget(initialTarget) &&
    choices.some((option) => scheduleTargetsMatch(option, initialTarget))
  ) {
    return initialTarget;
  }
  return choices[0] ?? null;
}

function buildScheduleDateStepCopy(
  selectedDate: string | null,
  workoutTitle: string | null | undefined,
  isReschedule: boolean,
): { headline: string; subline: string } {
  if (isReschedule) {
    return {
      headline: "Pick your new day",
      subline: "Move this session to when you'll actually get it done.",
    };
  }

  const workout = workoutTitle?.trim();
  const relative = getScheduleDateRelativeKind(selectedDate);

  if (relative === "today") {
    return {
      headline: workout ? `${workout} today. Let's go.` : "Show up today.",
      subline: "Lock in the day while you're motivated. Then just execute.",
    };
  }
  if (relative === "tomorrow") {
    return {
      headline: workout ? `${workout} tomorrow. You in?` : "Tomorrow's the move",
      subline: "Future you is already proud. Commit now, show up later.",
    };
  }
  return {
    headline: workout ? `Plan your ${workout} day` : "Claim your training day",
    subline: "Scheduled beats spontaneous. Pick when you'll show up.",
  };
}

function scheduleOptionIcon(
  option: ScheduleWorkoutTarget,
  pastOptions: ScheduleWorkoutTarget[],
): keyof typeof Ionicons.glyphMap {
  const category = getScheduleOptionCategory(option, pastOptions);
  if (category === "template") {
    return option.id === QUICK_START_SCHEDULE_ID ? "create-outline" : "flash-outline";
  }
  if (category === "past") {
    return "time-outline";
  }
  if (option.sourceUrl) {
    return "link-outline";
  }
  return "bookmark-outline";
}

export type ScheduleWorkoutStep = "workout" | "date" | "time";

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
  const insets = useDeviceInsets();
  const isReschedule = initialTarget?.mode === "reschedule";
  const upcomingDates = useMemo(() => buildUpcomingDates(14), []);
  const defaultDateIso = upcomingDates[0] ? toIsoDate(upcomingDates[0]) : null;
  const defaultScheduleTimeMinutes = useDefaultScheduleTimeMinutes();
  const wasVisibleRef = useRef(visible);
  const initialStep: ScheduleWorkoutStep = isReschedule ? "date" : "workout";

  const [step, setStep] = useState<ScheduleWorkoutStep>(initialStep);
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
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ScheduleWorkoutCategory>("all");

  const savedWorkoutOptions = useMemo(
    () => workoutOptions.filter((option) => !isPlaceholderTarget(option)),
    [workoutOptions],
  );

  const templateOptions = useMemo(() => {
    if (!visible || isReschedule) {
      return [];
    }
    return buildTemplateScheduleTargets();
  }, [isReschedule, visible]);

  const scheduleChoices = useMemo(() => {
    if (isReschedule) {
      return initialTarget ? [initialTarget] : [];
    }
    const userWorkouts = mergeScheduleChoices(pastWorkoutOptions, savedWorkoutOptions);
    return [
      buildQuickStartScheduleTarget(),
      ...templateOptions,
      ...userWorkouts,
    ];
  }, [
    initialTarget,
    isReschedule,
    pastWorkoutOptions,
    savedWorkoutOptions,
    templateOptions,
  ]);

  const categoryCounts = useMemo(
    () => countScheduleChoicesByCategory(scheduleChoices, pastWorkoutOptions),
    [pastWorkoutOptions, scheduleChoices],
  );

  const visibleFilters = useMemo(
    () =>
      SCHEDULE_WORKOUT_FILTERS.filter(
        (filter) =>
          filter.id === "all" ||
          categoryCounts[filter.id as Exclude<ScheduleWorkoutCategory, "all">] > 0,
      ),
    [categoryCounts],
  );

  const filteredChoices = useMemo(
    () =>
      filterScheduleChoices({
        choices: scheduleChoices,
        pastOptions: pastWorkoutOptions,
        query: searchQuery,
        category: activeFilter,
      }),
    [activeFilter, pastWorkoutOptions, scheduleChoices, searchQuery],
  );

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setStep(initialStep);
      setSearchQuery("");
      setActiveFilter("all");
    }
    if (visible && !wasVisibleRef.current && initialTarget) {
      setSelectedTarget(
        isReschedule
          ? initialTarget
          : resolveInitialScheduleTarget(initialTarget, scheduleChoices),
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
    initialStep,
    initialTarget,
    isReschedule,
    scheduleChoices,
    visible,
  ]);

  useEffect(() => {
    if (isReschedule || scheduleChoices.length === 0) {
      return;
    }
    if (
      !selectedTarget ||
      isPlaceholderTarget(selectedTarget) ||
      !scheduleChoices.some((option) => scheduleTargetsMatch(option, selectedTarget))
    ) {
      setSelectedTarget(scheduleChoices[0] ?? null);
    }
  }, [isReschedule, scheduleChoices, selectedTarget]);

  useEffect(() => {
    if (
      filteredChoices.length === 0 ||
      !selectedTarget ||
      filteredChoices.some((option) => scheduleTargetsMatch(option, selectedTarget))
    ) {
      return;
    }
    setSelectedTarget(filteredChoices[0] ?? null);
  }, [filteredChoices, selectedTarget]);

  const hasRescheduleChanges = useMemo(
    () =>
      selectedDate !== baselineDate ||
      scheduledTimeMinutes !== baselineTimeMinutes,
    [baselineDate, baselineTimeMinutes, scheduledTimeMinutes, selectedDate],
  );

  const hasRescheduleChangesWithoutTime = useMemo(
    () => selectedDate !== baselineDate || baselineTimeMinutes != null,
    [baselineDate, baselineTimeMinutes, selectedDate],
  );

  const canContinueWorkout = Boolean(
    selectedTarget && !isPlaceholderTarget(selectedTarget),
  );

  const canContinueDate = Boolean(selectedDate);

  const primaryFooterLabel = useMemo(() => {
    if (isScheduling) {
      if (step === "time") {
        return isReschedule ? "Saving…" : "Scheduling…";
      }
      return "Continue…";
    }
    if (step === "workout") {
      return "Continue";
    }
    if (step === "date") {
      return "Continue";
    }
    if (isReschedule) {
      return hasRescheduleChanges ? "Save schedule" : "No changes";
    }
    if (selectedTarget?.title) {
      return `Schedule ${selectedTarget.title}`;
    }
    return "Schedule workout";
  }, [
    hasRescheduleChanges,
    isReschedule,
    isScheduling,
    selectedTarget?.title,
    step,
  ]);

  const canPressPrimary = useMemo(() => {
    if (isScheduling) {
      return false;
    }
    if (step === "workout") {
      return canContinueWorkout;
    }
    if (step === "date") {
      return canContinueDate;
    }
    if (!selectedDate || !selectedTarget || isPlaceholderTarget(selectedTarget)) {
      return false;
    }
    if (isReschedule) {
      return hasRescheduleChanges;
    }
    return true;
  }, [
    canContinueDate,
    canContinueWorkout,
    hasRescheduleChanges,
    isReschedule,
    isScheduling,
    selectedDate,
    selectedTarget,
    step,
  ]);

  const canSkipTime = useMemo(() => {
    if (step !== "time" || isScheduling) {
      return false;
    }
    if (!selectedDate || !selectedTarget || isPlaceholderTarget(selectedTarget)) {
      return false;
    }
    if (isReschedule) {
      return hasRescheduleChangesWithoutTime;
    }
    return true;
  }, [
    hasRescheduleChangesWithoutTime,
    isReschedule,
    isScheduling,
    selectedDate,
    selectedTarget,
    step,
  ]);

  const skipTimeLabel = isReschedule ? "Save without time" : "Skip. No specific time.";

  const stepTitle = useMemo(() => {
    if (step === "workout") {
      return "Pick a workout";
    }
    if (step === "time") {
      return "Pick a time";
    }
    return "";
  }, [step]);

  const dateStepCopy = useMemo(
    () =>
      buildScheduleDateStepCopy(
        selectedDate,
        selectedTarget?.title,
        isReschedule,
      ),
    [isReschedule, selectedDate, selectedTarget?.title],
  );

  const selectedDateOrb = useMemo(
    () => (selectedDate ? formatScheduleDateOrbParts(selectedDate) : null),
    [selectedDate],
  );

  const stepSubtitle =
    step === "time" ? "Optional. Add a reminder time or skip." : null;

  const canGoBack =
    !isScheduling && (step === "time" || (step === "date" && !isReschedule));

  const handleBack = () => {
    if (step === "time") {
      setStep("date");
      return;
    }
    if (step === "date") {
      setStep("workout");
    }
  };

  const handlePrimary = () => {
    if (step === "workout") {
      if (canContinueWorkout) {
        setStep("date");
      }
      return;
    }
    if (step === "date") {
      if (canContinueDate) {
        setStep("time");
      }
      return;
    }
    handleConfirm(scheduledTimeMinutes);
  };

  const handleSkipTime = () => {
    handleConfirm(null);
  };

  const handleConfirm = (timeMinutes: number | null) => {
    if (
      !selectedDate ||
      isScheduling ||
      !selectedTarget ||
      isPlaceholderTarget(selectedTarget)
    ) {
      return;
    }
    if (step === "time") {
      if (timeMinutes == null) {
        if (!canSkipTime) {
          return;
        }
      } else if (!canPressPrimary) {
        return;
      }
    }
    onConfirm(selectedDate, timeMinutes, selectedTarget);
  };

  const headerTitle = isReschedule ? "Reschedule workout" : "Schedule workout";

  const showFooter = step === "workout" ? canContinueWorkout : true;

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
            {canGoBack ? (
              <Pressable
                accessibilityLabel="Back"
                accessibilityRole="button"
                disabled={isScheduling}
                hitSlop={10}
                onPress={handleBack}
                style={({ pressed }) => [
                  styles.headerCloseButton,
                  pressed ? styles.headerCloseButtonPressed : null,
                ]}
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="arrow-back"
                  size={20}
                />
              </Pressable>
            ) : (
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
            )}
            <Text style={styles.headerTitle}>{headerTitle}</Text>
            <View style={styles.headerSpacer} />
          </View>

          <View style={styles.stepBody}>
            {step === "date" ? (
              <View style={styles.dateStepHero}>
                <Text style={styles.dateStepHeadline}>{dateStepCopy.headline}</Text>
                <Text style={styles.dateStepSubline}>{dateStepCopy.subline}</Text>
                {selectedDateOrb ? (
                  <View
                    accessibilityLabel={
                      selectedDate
                        ? formatScheduleDateHeading(selectedDate)
                        : undefined
                    }
                    style={styles.dateOrbWrap}
                  >
                    <LinearGradient
                      colors={
                        theme.mode === "dark"
                          ? ["#FF9A52", "#FF6F22", "#E05612"]
                          : ["#7B86FF", "#4758F0", "#3A48D6"]
                      }
                      end={{ x: 1, y: 1 }}
                      start={{ x: 0, y: 0 }}
                      style={styles.dateOrb}
                    >
                      <Text style={styles.dateOrbWeekday}>
                        {selectedDateOrb.weekday}
                      </Text>
                      <Text style={styles.dateOrbDay}>{selectedDateOrb.day}</Text>
                      <Text style={styles.dateOrbMonth}>
                        {selectedDateOrb.month}
                      </Text>
                    </LinearGradient>
                  </View>
                ) : null}
              </View>
            ) : stepTitle ? (
              <View style={styles.stepHeading}>
                <Text style={styles.title}>{stepTitle}</Text>
                {stepSubtitle ? (
                  <Text style={styles.subtitle}>{stepSubtitle}</Text>
                ) : null}
              </View>
            ) : null}

            {step === "workout" && !isReschedule ? (
              <View style={styles.workoutPickerShell}>
                <View style={styles.searchBar}>
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="search"
                    size={18}
                  />
                  <TextInput
                    autoCorrect={false}
                    onChangeText={setSearchQuery}
                    placeholder="Search workouts"
                    placeholderTextColor={theme.colors.textMuted}
                    returnKeyType="search"
                    style={styles.searchInput}
                    value={searchQuery}
                  />
                  {searchQuery ? (
                    <Pressable
                      accessibilityLabel="Clear search"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => setSearchQuery("")}
                      style={({ pressed }) => [
                        styles.searchClearButton,
                        pressed ? styles.searchClearButtonPressed : null,
                      ]}
                    >
                      <Ionicons
                        color={theme.colors.textMuted}
                        name="close-circle"
                        size={18}
                      />
                    </Pressable>
                  ) : null}
                </View>

                {visibleFilters.length > 1 ? (
                  <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.filterRow}
                    style={styles.filterScroll}
                  >
                    {visibleFilters.map((filter) => {
                      const isActive = activeFilter === filter.id;
                      return (
                        <Pressable
                          key={filter.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActive }}
                          onPress={() => setActiveFilter(filter.id)}
                          style={[
                            styles.filterPill,
                            isActive ? styles.filterPillActive : null,
                          ]}
                        >
                          <Text
                            style={[
                              styles.filterPillText,
                              isActive ? styles.filterPillTextActive : null,
                            ]}
                          >
                            {filter.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  style={styles.workoutListScroll}
                  contentContainerStyle={styles.workoutList}
                >
                  {filteredChoices.length > 0 ? (
                    filteredChoices.map((option) => {
                      const isSelected = Boolean(
                        selectedTarget &&
                          scheduleTargetsMatch(option, selectedTarget),
                      );
                      const meta = formatScheduleChoiceMeta(option, pastWorkoutOptions);
                      const iconName = scheduleOptionIcon(option, pastWorkoutOptions);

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
                          <View
                            style={[
                              styles.workoutRowIconWrap,
                              isSelected ? styles.workoutRowIconWrapSelected : null,
                            ]}
                          >
                            <Ionicons
                              color={isSelected ? accent : theme.colors.textMuted}
                              name={iconName}
                              size={18}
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
                    <View style={styles.emptyResults}>
                      <Text style={styles.emptyResultsText}>
                        No workouts match your search.
                      </Text>
                    </View>
                  )}
                </ScrollView>
              </View>
            ) : null}

            {step === "date" ? (
              <WorkoutSchedulePicker
                currentScheduledFor={isReschedule ? baselineDate : null}
                currentScheduledTimeMinutes={
                  isReschedule ? baselineTimeMinutes : null
                }
                embedded
                hideSectionLabels
                mode="date"
                selectedDayVariant="circle"
                onDateChange={setSelectedDate}
                onTimeChange={setScheduledTimeMinutes}
                scheduledTimeMinutes={scheduledTimeMinutes}
                selectedDate={selectedDate}
                themeMode={themeMode}
              />
            ) : null}

            {step === "time" ? (
              <WorkoutSchedulePicker
                currentScheduledFor={isReschedule ? baselineDate : null}
                currentScheduledTimeMinutes={
                  isReschedule ? baselineTimeMinutes : null
                }
                embedded
                mode="time"
                onDateChange={setSelectedDate}
                onTimeChange={setScheduledTimeMinutes}
                scheduledTimeMinutes={scheduledTimeMinutes}
                selectedDate={selectedDate}
                themeMode={themeMode}
              />
            ) : null}

            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </View>

          {showFooter ? (
            <View
              style={[
                styles.footer,
                { paddingBottom: Math.max(insets.bottom, 16) },
              ]}
            >
              <Pressable
                accessibilityLabel={primaryFooterLabel}
                accessibilityRole="button"
                disabled={!canPressPrimary || isScheduling}
                onPress={handlePrimary}
                style={[
                  styles.primaryButton,
                  !canPressPrimary || isScheduling ? styles.primaryButtonDisabled : null,
                ]}
              >
                {isScheduling ? (
                  <>
                    <ActivityIndicator color="#FFFFFF" size="small" />
                    <Text style={styles.primaryButtonText}>{primaryFooterLabel}</Text>
                  </>
                ) : (
                  <Text style={styles.primaryButtonText}>{primaryFooterLabel}</Text>
                )}
              </Pressable>

              {step === "time" ? (
                <Pressable
                  accessibilityLabel={skipTimeLabel}
                  accessibilityRole="button"
                  disabled={!canSkipTime || isScheduling}
                  hitSlop={8}
                  onPress={handleSkipTime}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    !canSkipTime || isScheduling ? styles.secondaryButtonDisabled : null,
                    pressed ? styles.secondaryButtonPressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.secondaryButtonText,
                      !canSkipTime || isScheduling
                        ? styles.secondaryButtonTextDisabled
                        : null,
                    ]}
                  >
                    {skipTimeLabel}
                  </Text>
                </Pressable>
              ) : null}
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
    stepBody: {
      flex: 1,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 12,
      gap: 14,
    },
    stepHeading: {
      gap: 6,
    },
    dateStepHero: {
      alignItems: "center",
      gap: 10,
      paddingBottom: 6,
    },
    dateStepHeadline: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 24,
      fontWeight: "800",
      letterSpacing: -0.45,
      lineHeight: 30,
      textAlign: "center",
    },
    dateStepSubline: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      lineHeight: 22,
      textAlign: "center",
      maxWidth: 320,
    },
    dateOrbWrap: {
      marginTop: 10,
      ...theme.shadows.primary,
    },
    dateOrb: {
      width: 136,
      height: 136,
      borderRadius: 68,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
    },
    dateOrbWeekday: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Black",
      fontSize: 11,
      fontWeight: "900",
      letterSpacing: 1.6,
      opacity: 0.92,
    },
    dateOrbDay: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontSize: 52,
      fontWeight: "800",
      letterSpacing: -1.5,
      lineHeight: 54,
      marginTop: -2,
    },
    dateOrbMonth: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontSize: 12,
      fontWeight: "800",
      letterSpacing: 1.4,
      marginTop: -2,
      opacity: 0.9,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    workoutPickerShell: {
      flex: 1,
      borderRadius: 18,
      backgroundColor:
        theme.mode === "dark" ? "#1A1A1A" : theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 12,
      gap: 10,
    },
    searchBar: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      flexGrow: 0,
      flexShrink: 0,
      gap: 8,
      minHeight: 42,
      paddingHorizontal: 12,
    },
    searchInput: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      paddingVertical: 8,
    },
    searchClearButton: {
      alignItems: "center",
      justifyContent: "center",
    },
    searchClearButtonPressed: {
      opacity: 0.75,
    },
    filterScroll: {
      flexGrow: 0,
      flexShrink: 0,
      maxHeight: 36,
    },
    filterRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      paddingBottom: 2,
    },
    filterPill: {
      alignSelf: "flex-start",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    filterPillActive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.1)",
      borderColor: theme.colors.primary,
    },
    filterPillText: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 12,
      fontWeight: "700",
    },
    filterPillTextActive: {
      color: theme.colors.primary,
    },
    workoutListScroll: {
      flex: 1,
    },
    workoutList: {
      gap: 6,
    },
    workoutRow: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 10,
      backgroundColor: "transparent",
    },
    workoutRowSelected: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
    },
    workoutRowIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
    },
    workoutRowIconWrapSelected: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(71, 88, 240, 0.12)",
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
    emptyResults: {
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 12,
      paddingVertical: 28,
    },
    emptyResultsText: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "600",
      textAlign: "center",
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
      gap: 10,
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
      color: "#FFFFFF",
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
      lineHeight: 18,
      textAlign: "center",
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    secondaryButtonDisabled: {
      opacity: 0.45,
    },
    secondaryButtonPressed: {
      opacity: 0.75,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "700",
      textAlign: "center",
    },
    secondaryButtonTextDisabled: {
      color: theme.colors.textMuted,
    },
  });
