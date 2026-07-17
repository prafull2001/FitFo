import {
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  CUSTOM_PROGRAM_DEFAULT_DURATION_WEEKS,
  CUSTOM_PROGRAM_DURATION_OPTIONS,
  CUSTOM_PROGRAM_FREQUENCIES,
  CUSTOM_PROGRAM_GOAL_OPTIONS,
  CUSTOM_PROGRAM_MIN_WEEKS,
  CUSTOM_PROGRAM_WEEKDAY_LABELS,
  coerceCustomProgramDurationWeeks,
  formatProgramScheduleLabel,
  formatProgramScheduleReviewLabel,
  getCustomProgramDurationOptions,
  getDefaultProgramWeekdays,
  getProgramCurrentWeek,
  getProgramSplitLabel,
  getProgramTrainingWeekPreview,
  getSupportedProgramGoalsFromOnboarding,
  isCustomProgramSupportedGoal,
  resolveProgramEquipment,
  sortProgramWeekdays,
  validateCustomProgramConfig,
  type CustomProgramBuildResult,
  type CustomProgramConfig,
  type CustomProgramDurationWeeks,
  type CustomProgramFrequency,
  type CustomProgramGenerationMode,
  type CustomProgramSupportedGoal,
  type CustomProgramWeekday,
  type StoredCustomProgramRecord,
} from "../lib/customProgram";
import { EquipmentSelector } from "./EquipmentSelector";
import { ProLock } from "./ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import { getProPitch } from "../lib/fitfoProContent";
import { formatEquipmentSummary, normalizeEquipmentList } from "../lib/equipment";
import type { EquipmentToken } from "../lib/equipment";
import { formatScheduleDateLabel } from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";
import type { ExperienceLevel, UserProfile } from "../types";

interface CustomProgramBuilderModalProps {
  generationMode?: CustomProgramGenerationMode;
  initialConfig?: CustomProgramConfig | null;
  initialProgram?: StoredCustomProgramRecord | null;
  onClose: () => void;
  onGenerate: (config: CustomProgramConfig) => Promise<CustomProgramBuildResult>;
  onOpenWorkouts?: () => void;
  profile: UserProfile;
  themeMode?: ThemeMode;
  visible: boolean;
  presentation?: "modal" | "page";
}

type BuilderStep =
  | "duration"
  | "frequency"
  | "goals"
  | "experience"
  | "equipment"
  | "schedule"
  | "review"
  | "complete";

const STEPS: readonly BuilderStep[] = [
  "duration",
  "frequency",
  "goals",
  "experience",
  "equipment",
  "schedule",
  "review",
] as const;

const EXPERIENCE_OPTIONS: ReadonlyArray<{
  label: string;
  subtitle: string;
  value: ExperienceLevel;
}> = [
  { label: "Beginner", subtitle: "Under 1 year", value: "beginner" },
  { label: "Intermediate", subtitle: "2-5 years", value: "intermediate" },
  { label: "Advanced", subtitle: "5+ years", value: "advanced" },
];

function coerceFrequency(value: number | null | undefined): CustomProgramFrequency {
  return CUSTOM_PROGRAM_FREQUENCIES.includes(value as CustomProgramFrequency)
    ? (value as CustomProgramFrequency)
    : 4;
}

function resolveInitialGoals(
  profile: UserProfile,
  initialConfig?: CustomProgramConfig | null,
): CustomProgramSupportedGoal[] {
  if (initialConfig?.goals.length) {
    return initialConfig.goals;
  }
  const onboardingGoals = getSupportedProgramGoalsFromOnboarding(
    profile.onboarding?.goals,
  );
  return onboardingGoals.length > 0 ? onboardingGoals : ["build_muscle"];
}

function resolveInitialWeekdays(
  frequency: CustomProgramFrequency,
  initialConfig?: CustomProgramConfig | null,
): CustomProgramWeekday[] {
  if (
    initialConfig?.frequency === frequency &&
    initialConfig.weekdays.length === frequency
  ) {
    return sortProgramWeekdays(initialConfig.weekdays);
  }
  return [];
}

function resolveInitialDurationWeeks(
  initialConfig: CustomProgramConfig | null | undefined,
  minimumWeeks: number,
): CustomProgramDurationWeeks {
  const selected = coerceCustomProgramDurationWeeks(
    initialConfig?.durationWeeks,
    CUSTOM_PROGRAM_DEFAULT_DURATION_WEEKS,
  );
  return selected >= minimumWeeks
    ? selected
    : (CUSTOM_PROGRAM_DURATION_OPTIONS.find(
        (durationWeeks) => durationWeeks >= minimumWeeks,
      ) ??
      CUSTOM_PROGRAM_DURATION_OPTIONS[
        CUSTOM_PROGRAM_DURATION_OPTIONS.length - 1
      ]);
}

function stepTitle(step: BuilderStep): string {
  switch (step) {
    case "duration":
      return "How long do you want your program to be?";
    case "frequency":
      return "How many days can you train?";
    case "goals":
      return "Your training goals";
    case "experience":
      return "Lifting experience";
    case "equipment":
      return "What equipment do you have?";
    case "schedule":
      return "Pick your gym days";
    case "review":
      return "Ready to build";
    case "complete":
      return "Program built";
    default:
      return "Custom Program";
  }
}

function stepSubtitle(
  step: BuilderStep,
  profile: UserProfile,
  options: {
    durationWeeks: number;
    frequency: CustomProgramFrequency;
    goals: CustomProgramSupportedGoal[];
    experienceLevel: ExperienceLevel;
    availableEquipment: EquipmentToken[];
    generationMode: CustomProgramGenerationMode;
    scheduleMode: "fixed" | "flexible";
  },
): string {
  const profileGoals = getSupportedProgramGoalsFromOnboarding(
    profile.onboarding?.goals,
  );
  const profileEquipment = normalizeEquipmentList(
    profile.onboarding?.available_equipment,
  );

  switch (step) {
    case "complete":
      return "Your custom program is already on the calendar.";
    case "review":
      return `A ${options.durationWeeks}-week calendar that progresses automatically. Here's how your week looks.`;
    case "duration":
      return options.generationMode === "update"
        ? "Choose the total program length from your original start date."
        : "Choose a program length from 4 to 16 weeks.";
    case "schedule":
      return options.scheduleMode === "flexible"
        ? "No set gym days? We'll schedule around your week."
        : `Pick ${options.frequency} days for your training week.`;
    case "goals":
      return profileGoals.length > 0
        ? `From your profile: ${profileGoals.map((goal) => (goal === "build_muscle" ? "Build Muscle" : "Lose Fat")).join(" + ")}. Adjust if needed.`
        : "Pick at least one goal. Muscle Building is required for now.";
    case "experience":
      return profile.onboarding?.experience_level
        ? `From your profile: ${profile.onboarding.experience_level}. Adjust if this changed.`
        : "This sets volume and exercise difficulty.";
    case "equipment":
      return profileEquipment.length > 0
        ? `From your profile: ${formatEquipmentSummary(profileEquipment)}. Your program only uses what you select here.`
        : "Your program only uses equipment you can actually access.";
    case "frequency":
      return profile.onboarding?.days_per_week
        ? `From your profile: ${profile.onboarding.days_per_week} days/week. Adjust if your schedule changed.`
        : "We'll match your split to this frequency.";
    default:
      return "We make the workout work with what you have.";
  }
}

export function CustomProgramBuilderModal({
  generationMode = "restart",
  initialConfig = null,
  initialProgram = null,
  onClose,
  onGenerate,
  onOpenWorkouts,
  presentation = "modal",
  profile,
  themeMode = "light",
  visible,
}: CustomProgramBuilderModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useScreenInsets();
  const { isPro, promptUpgrade } = useEntitlements();
  const proPitch = useMemo(() => getProPitch("program_generation"), []);
  const isBuilderLocked = !isPro;
  const minimumDurationWeeks =
    generationMode === "update"
      ? getProgramCurrentWeek(initialProgram)
      : CUSTOM_PROGRAM_MIN_WEEKS;
  const [step, setStep] = useState<BuilderStep>("duration");
  const [durationWeeks, setDurationWeeks] = useState<CustomProgramDurationWeeks>(
    () => resolveInitialDurationWeeks(initialConfig, minimumDurationWeeks),
  );
  const [frequency, setFrequency] = useState<CustomProgramFrequency>(() =>
    coerceFrequency(initialConfig?.frequency ?? profile.onboarding?.days_per_week),
  );
  const [goals, setGoals] = useState<CustomProgramSupportedGoal[]>(() =>
    resolveInitialGoals(profile, initialConfig),
  );
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(
    () =>
      initialConfig?.experienceLevel ||
      profile.onboarding?.experience_level ||
      "intermediate",
  );
  const [scheduleMode, setScheduleMode] = useState<"fixed" | "flexible">(() =>
    initialConfig?.scheduleMode ?? "fixed",
  );
  const [weekdays, setWeekdays] = useState<CustomProgramWeekday[]>(() =>
    resolveInitialWeekdays(
      coerceFrequency(initialConfig?.frequency ?? profile.onboarding?.days_per_week),
      initialConfig,
    ),
  );
  const [availableEquipment, setAvailableEquipment] = useState<EquipmentToken[]>(() =>
    resolveProgramEquipment(initialConfig, profile.onboarding?.available_equipment),
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [buildResult, setBuildResult] =
    useState<CustomProgramBuildResult | null>(null);
  const wasVisibleRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) {
      return;
    }
    wasVisibleRef.current = true;

    const nextFrequency = coerceFrequency(
      initialConfig?.frequency ?? profile.onboarding?.days_per_week,
    );
    setStep("duration");
    setDurationWeeks(
      resolveInitialDurationWeeks(initialConfig, minimumDurationWeeks),
    );
    setFrequency(nextFrequency);
    setGoals(resolveInitialGoals(profile, initialConfig));
    setExperienceLevel(
      initialConfig?.experienceLevel ||
        profile.onboarding?.experience_level ||
        "intermediate",
    );
    setScheduleMode(initialConfig?.scheduleMode ?? "fixed");
    setWeekdays(resolveInitialWeekdays(nextFrequency, initialConfig));
    setAvailableEquipment(
      resolveProgramEquipment(initialConfig, profile.onboarding?.available_equipment),
    );
    setError(null);
    setIsSubmitting(false);
    setBuildResult(null);
  }, [initialConfig, minimumDurationWeeks, profile, visible]);

  const stepIndex = step === "complete" ? STEPS.length : STEPS.indexOf(step);
  const selectedWeekdays = weekdays;
  const hasBuildMuscle = goals.includes("build_muscle");
  const hasFatLoss = goals.includes("lose_fat");
  const availableDurationWeeks = useMemo(
    () => getCustomProgramDurationOptions(minimumDurationWeeks),
    [minimumDurationWeeks],
  );

  const config = useMemo<CustomProgramConfig>(
    () => ({
      durationWeeks,
      frequency,
      goals,
      experienceLevel,
      scheduleMode,
      weekdays: selectedWeekdays,
      availableEquipment,
    }),
    [
      availableEquipment,
      durationWeeks,
      experienceLevel,
      frequency,
      goals,
      scheduleMode,
      selectedWeekdays,
    ],
  );

  const canAdvance = useMemo(() => {
    if (step === "goals") {
      return hasBuildMuscle;
    }
    if (step === "equipment") {
      return availableEquipment.length > 0;
    }
    if (step === "schedule") {
      return scheduleMode === "flexible" || selectedWeekdays.length === frequency;
    }
    return true;
  }, [availableEquipment.length, frequency, hasBuildMuscle, scheduleMode, selectedWeekdays.length, step]);

  const handleSelectFrequency = (next: CustomProgramFrequency) => {
    setFrequency(next);
    setWeekdays((current) => sortProgramWeekdays(current).slice(0, next));
    setError(null);
  };

  const toggleGoal = (value: string) => {
    if (!isCustomProgramSupportedGoal(value)) {
      return;
    }
    setGoals((current) =>
      current.includes(value)
        ? current.filter((goal) => goal !== value)
        : [...current, value],
    );
    setError(null);
  };

  const toggleWeekday = (weekday: CustomProgramWeekday) => {
    setScheduleMode("fixed");
    setWeekdays((current) => {
      if (current.includes(weekday)) {
        return current.filter((day) => day !== weekday);
      }
      if (current.length >= frequency) {
        return current;
      }
      return sortProgramWeekdays([...current, weekday]);
    });
    setError(null);
  };

  const goToStep = (target: BuilderStep) => {
    if (isSubmitting) {
      return;
    }
    setStep(target);
    setError(null);
  };

  const goBack = () => {
    if (isSubmitting) {
      return;
    }
    if (step === "complete") {
      onClose();
      return;
    }
    if (stepIndex <= 0) {
      onClose();
      return;
    }
    setStep(STEPS[stepIndex - 1]);
    setError(null);
  };

  const goNext = async () => {
    if (isSubmitting) {
      return;
    }
    if (isBuilderLocked) {
      promptUpgrade("program_generation");
      return;
    }
    if (step === "goals" && !hasBuildMuscle) {
      setError(
        "Muscle Building is required for this program. Add it to continue, or check back soon for fat-loss-only programming.",
      );
      return;
    }
    if (
      step === "schedule" &&
      scheduleMode === "fixed" &&
      selectedWeekdays.length !== frequency
    ) {
      setError(`Pick exactly ${frequency} training days, or choose flexible schedule.`);
      return;
    }
    if (step !== "review") {
      setStep(STEPS[stepIndex + 1]);
      setError(null);
      return;
    }

    const validation = validateCustomProgramConfig(config);
    if (validation) {
      setError(validation);
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const result = await onGenerate(config);
      setBuildResult(result);
      setStep("complete");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to build your program right now.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderStep = () => {
    switch (step) {
      case "duration":
        return (
          <View style={styles.stack}>
            <View style={styles.optionGrid}>
              {availableDurationWeeks.map((value) => {
                const active = durationWeeks === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => {
                      setDurationWeeks(value);
                      setError(null);
                    }}
                    style={[
                      styles.frequencyButton,
                      active ? styles.frequencyButtonActive : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.frequencyNumber,
                        active ? styles.frequencyNumberActive : null,
                      ]}
                    >
                      {value}
                    </Text>
                    <Text
                      style={[
                        styles.frequencyLabel,
                        active ? styles.frequencyLabelActive : null,
                      ]}
                    >
                      weeks
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {generationMode === "update" ? (
              <Text style={styles.helperText}>
                You are in Week {minimumDurationWeeks}, so your program must be at
                least {minimumDurationWeeks} weeks long.
              </Text>
            ) : null}
          </View>
        );
      case "frequency":
        return (
          <View style={styles.optionGrid}>
            {CUSTOM_PROGRAM_FREQUENCIES.map((value) => {
              const active = frequency === value;
              return (
                <Pressable
                  key={value}
                  onPress={() => handleSelectFrequency(value)}
                  style={[
                    styles.frequencyButton,
                    active ? styles.frequencyButtonActive : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.frequencyNumber,
                      active ? styles.frequencyNumberActive : null,
                    ]}
                  >
                    {value}
                  </Text>
                  <Text
                    style={[
                      styles.frequencyLabel,
                      active ? styles.frequencyLabelActive : null,
                    ]}
                  >
                    days/week
                  </Text>
                </Pressable>
              );
            })}
          </View>
        );
      case "goals":
        return (
          <View style={styles.goalGrid}>
            {CUSTOM_PROGRAM_GOAL_OPTIONS.map((goal) => {
              const active =
                goal.supported &&
                goals.includes(goal.value as CustomProgramSupportedGoal);
              return (
                <Pressable
                  key={goal.value}
                  disabled={!goal.supported}
                  onPress={() => toggleGoal(goal.value)}
                  style={[
                    styles.goalButton,
                    active ? styles.goalButtonActive : null,
                    !goal.supported ? styles.goalButtonDisabled : null,
                  ]}
                >
                  <View style={styles.goalTextCol}>
                    <Text
                      style={[
                        styles.goalLabel,
                        active ? styles.goalLabelActive : null,
                        !goal.supported ? styles.goalLabelDisabled : null,
                      ]}
                    >
                      {goal.label}
                    </Text>
                    {!goal.supported ? (
                      <Text style={styles.comingSoon}>Coming Soon</Text>
                    ) : null}
                  </View>
                  {active ? (
                    <Ionicons
                      color={theme.colors.surface}
                      name="checkmark-circle"
                      size={19}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        );
      case "experience":
        return (
          <View style={styles.stack}>
            {EXPERIENCE_OPTIONS.map((option) => {
              const active = experienceLevel === option.value;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setExperienceLevel(option.value)}
                  style={[
                    styles.rowOption,
                    active ? styles.rowOptionActive : null,
                  ]}
                >
                  <View>
                    <Text
                      style={[
                        styles.rowOptionTitle,
                        active ? styles.rowOptionTitleActive : null,
                      ]}
                    >
                      {option.label}
                    </Text>
                    <Text
                      style={[
                        styles.rowOptionSubtitle,
                        active ? styles.rowOptionSubtitleActive : null,
                      ]}
                    >
                      {option.subtitle}
                    </Text>
                  </View>
                  {active ? (
                    <Ionicons
                      color={theme.colors.surface}
                      name="checkmark"
                      size={18}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        );
      case "equipment":
        return (
          <EquipmentSelector
            onChange={setAvailableEquipment}
            selected={availableEquipment}
            themeMode={themeMode}
          />
        );
      case "schedule":
        return (
          <View style={styles.stack}>
            <Pressable
              onPress={() => {
                setScheduleMode("fixed");
                setWeekdays((current) =>
                  current.length > 0
                    ? current
                    : getDefaultProgramWeekdays(frequency),
                );
                setError(null);
              }}
              style={[
                styles.flexibleButton,
                scheduleMode === "fixed" ? styles.flexibleButtonActive : null,
              ]}
            >
              <Ionicons
                color={
                  scheduleMode === "fixed"
                    ? theme.colors.surface
                    : theme.colors.primary
                }
                name="calendar"
                size={22}
              />
              <View style={styles.flexibleCopy}>
                <Text
                  style={[
                    styles.flexibleTitle,
                    scheduleMode === "fixed" ? styles.flexibleTitleActive : null,
                  ]}
                >
                  Set gym days
                </Text>
                <Text
                  style={[
                    styles.flexibleSubtitle,
                    scheduleMode === "fixed" ? styles.flexibleSubtitleActive : null,
                  ]}
                >
                  I train on the same days each week.
                </Text>
              </View>
              {scheduleMode === "fixed" ? (
                <Ionicons color={theme.colors.surface} name="checkmark" size={18} />
              ) : null}
            </Pressable>

            {scheduleMode === "fixed" ? (
              <>
                <View style={styles.weekdayGrid}>
                  {sortProgramWeekdays(MONDAY_FIRST_WEEKDAYS).map((weekday) => {
                    const active = selectedWeekdays.includes(weekday);
                    const locked = !active && weekdays.length >= frequency;
                    return (
                      <Pressable
                        key={weekday}
                        disabled={locked}
                        onPress={() => toggleWeekday(weekday)}
                        style={[
                          styles.weekdayButton,
                          active ? styles.weekdayButtonActive : null,
                          locked ? styles.weekdayButtonDisabled : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.weekdayText,
                            active ? styles.weekdayTextActive : null,
                          ]}
                        >
                          {CUSTOM_PROGRAM_WEEKDAY_LABELS[weekday].short}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.helperText}>
                  {selectedWeekdays.length === 0
                    ? "Tap days above to build your weekly schedule."
                    : `${selectedWeekdays.length} of ${frequency} days selected.`}
                </Text>
              </>
            ) : null}

            <Pressable
              onPress={() => {
                setScheduleMode("flexible");
                setWeekdays([]);
                setError(null);
              }}
              style={[
                styles.flexibleButton,
                scheduleMode === "flexible" ? styles.flexibleButtonActive : null,
              ]}
            >
              <Ionicons
                color={
                  scheduleMode === "flexible"
                    ? theme.colors.surface
                    : theme.colors.primary
                }
                name="calendar-outline"
                size={22}
              />
              <View style={styles.flexibleCopy}>
                <Text
                  style={[
                    styles.flexibleTitle,
                    scheduleMode === "flexible" ? styles.flexibleTitleActive : null,
                  ]}
                >
                  Flexible schedule
                </Text>
                <Text
                  style={[
                    styles.flexibleSubtitle,
                    scheduleMode === "flexible"
                      ? styles.flexibleSubtitleActive
                      : null,
                  ]}
                >
                  I don't train on the same days each week.
                </Text>
              </View>
              {scheduleMode === "flexible" ? (
                <Ionicons color={theme.colors.surface} name="checkmark" size={18} />
              ) : null}
            </Pressable>

            {scheduleMode === "flexible" ? (
              <Text style={styles.helperText}>
                We'll spread {frequency} sessions each week on your calendar.
                You can move workouts anytime.
              </Text>
            ) : null}
          </View>
        );
      case "review":
        return (
          <ProgramReviewPanel
            availableEquipment={availableEquipment}
            config={config}
            experienceLevel={experienceLevel}
            frequency={frequency}
            goalLabel={hasFatLoss ? "Build Muscle + Lose Fat" : "Build Muscle"}
            onEditStep={goToStep}
            scheduleLabel={formatProgramScheduleReviewLabel({
              scheduleMode,
              weekdays: selectedWeekdays,
              frequency,
            })}
            splitLabel={getProgramSplitLabel(frequency)}
            theme={theme}
          />
        );
      case "complete":
        return (
          <ProgramReadySummary
            generationMode={generationMode}
            result={buildResult}
            themeMode={themeMode}
            onClose={onClose}
            onOpenWorkouts={onOpenWorkouts}
          />
        );
      default:
        return null;
    }
  };

  if (!visible) {
    return null;
  }

  const isPagePresentation = presentation === "page";
  const closeIconName =
    stepIndex === 0
      ? isPagePresentation
        ? "chevron-back"
        : "close"
      : "chevron-back";

  const content = (
      <View style={styles.container}>
        <View
          style={[
            styles.header,
            isPagePresentation
              ? { paddingTop: Math.max(insets.top, 12) }
              : null,
          ]}
        >
          <Pressable onPress={goBack} disabled={isSubmitting} style={styles.iconButton}>
            <Ionicons
              color={theme.colors.textPrimary}
              name={closeIconName}
              size={22}
            />
          </Pressable>
          <View style={styles.progressDots}>
            {STEPS.map((item) => (
              <View
                key={item}
                style={[
                  styles.progressDot,
                  step === "complete" || STEPS.indexOf(item) <= stepIndex
                    ? styles.progressDotActive
                    : null,
                ]}
              />
            ))}
          </View>
          <View style={styles.iconButton} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.titleBlock}>
            <Text style={styles.eyebrow}>Custom Program</Text>
            <Text style={styles.title}>{stepTitle(step)}</Text>
            <Text style={styles.subtitle}>
              {stepSubtitle(step, profile, {
                availableEquipment,
                durationWeeks,
                experienceLevel,
                frequency,
                generationMode,
                goals,
                scheduleMode,
              })}
            </Text>
          </View>

          {step === "complete" ? (
            renderStep()
          ) : (
            <ProLock
              locked={isBuilderLocked}
              minHeight={280}
              onUnlock={() => promptUpgrade("program_generation")}
              subtitle={proPitch.subtitle}
              themeMode={themeMode}
              title={proPitch.title}
            >
              {renderStep()}
            </ProLock>
          )}

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>

        {step !== "complete" && !isBuilderLocked ? (
          <View
            style={[
              styles.footer,
              Platform.OS === "android"
                ? { paddingBottom: 20 + insets.bottom }
                : null,
            ]}
          >
            <Pressable
              disabled={isSubmitting}
              onPress={goNext}
              style={[
                styles.primaryButton,
                (!canAdvance || isSubmitting) && step !== "review"
                  ? styles.primaryButtonMuted
                  : null,
              ]}
            >
              {isSubmitting ? (
                <ActivityIndicator color={theme.colors.surface} size="small" />
              ) : (
                <Ionicons
                  color={theme.colors.surface}
                  name={step === "review" ? "calendar" : "arrow-forward"}
                  size={18}
                />
              )}
              <Text style={styles.primaryButtonText}>
                {isSubmitting
                  ? "Building..."
                  : step === "review"
                    ? generationMode === "update"
                      ? "Update program"
                      : "Build program"
                    : "Continue"}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
  );

  if (isPagePresentation) {
    return content;
  }

  return (
    <FitFoModal
      animationType="slide"
      visible={visible}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={goBack}
    >
      {content}
    </FitFoModal>
  );
}

function ProgramReadySummary({
  generationMode,
  onClose,
  onOpenWorkouts,
  result,
  themeMode,
}: {
  generationMode: CustomProgramGenerationMode;
  onClose: () => void;
  onOpenWorkouts?: () => void;
  result: CustomProgramBuildResult | null;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createReadyStyles(theme);
  const frequency = result?.config.frequency ?? 0;
  const split = result ? getProgramSplitLabel(result.config.frequency) : "";
  const schedule = result
    ? formatProgramScheduleLabel(result.config)
    : "";
  const dateRange = result
    ? `${formatScheduleDateLabel(result.startDateIso)} to ${formatScheduleDateLabel(
        result.endDateIso,
      )}`
    : "";
  const goalLabel = result?.config.goals.includes("lose_fat")
    ? "Muscle Building + Fat Loss"
    : "Muscle Building";
  const updateLabel =
    generationMode === "update" && result?.startWeek
      ? `Your program has been updated from Week ${result.startWeek}.`
      : result
        ? `Fitfo built your ${result.config.durationWeeks}-week plan.`
        : "Fitfo built your plan.";
  const scheduleLabel =
    generationMode === "update"
      ? "every remaining session is scheduled for you."
      : "every session is scheduled for you.";

  return (
    <View style={styles.wrap}>
      <View style={styles.hero}>
        <View style={styles.checkCircle}>
          <Ionicons color={theme.colors.surface} name="checkmark" size={28} />
        </View>
        <Text style={styles.heroTitle}>Your program is ready</Text>
        <Text style={styles.heroBody}>
          {updateLabel} It is saved to the Workouts screen, and {scheduleLabel}
        </Text>
      </View>

      <View style={styles.summaryGrid}>
        <ReadyStat label="Schedule" styles={styles} value={schedule || "Set"} />
        <ReadyStat label="Split" styles={styles} value={split || "Custom"} />
        <ReadyStat label="Goal" styles={styles} value={goalLabel} />
        <ReadyStat
          label="Length"
          styles={styles}
          value={result ? `${result.config.durationWeeks} weeks` : "Set"}
        />
        <ReadyStat
          label="Calendar"
          styles={styles}
          value={dateRange || "Multi-month"}
        />
      </View>

      <View style={styles.nextCard}>
        <View style={styles.nextIcon}>
          <Ionicons
            color={theme.colors.primary}
            name="calendar-outline"
            size={20}
          />
        </View>
        <View style={styles.nextCopy}>
          <Text style={styles.nextTitle}>What happens now</Text>
          <Text style={styles.nextBody}>
            Go to Workouts, tap today's session, and start. Sets, reps, and
            notes are ready.
          </Text>
        </View>
      </View>

      <View style={styles.noteCard}>
        <View style={styles.noteIcon}>
          <Ionicons
            color={theme.colors.primary}
            name="swap-horizontal"
            size={18}
          />
        </View>
        <Text style={styles.noteText}>
          Need a swap or form cue? Ask AI Coach during your workout.
        </Text>
      </View>

      <View style={styles.actions}>
        <Pressable
          onPress={onOpenWorkouts ?? onClose}
          style={styles.primaryButton}
        >
          <Ionicons color={theme.colors.surface} name="barbell" size={17} />
          <Text style={styles.primaryButtonText}>Go to Workouts</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ReadyStat({
  label,
  styles,
  value,
}: {
  label: string;
  styles: ReturnType<typeof createReadyStyles>;
  value: string;
}) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function formatExperienceLabel(level: ExperienceLevel): string {
  return level.charAt(0).toUpperCase() + level.slice(1);
}

function ProgramReviewPanel({
  availableEquipment,
  config,
  experienceLevel,
  frequency,
  goalLabel,
  onEditStep,
  scheduleLabel,
  splitLabel,
  theme,
}: {
  availableEquipment: EquipmentToken[];
  config: CustomProgramConfig;
  experienceLevel: ExperienceLevel;
  frequency: CustomProgramFrequency;
  goalLabel: string;
  onEditStep: (step: BuilderStep) => void;
  scheduleLabel: string;
  splitLabel: string;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createReviewStyles(theme);
  const weekPreview = useMemo(
    () => getProgramTrainingWeekPreview(config),
    [config],
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Your training week</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.weekStrip}
        >
          {weekPreview.map((day) => (
            <View
              key={day.weekday}
              style={[
                styles.weekDayCard,
                day.isRest ? styles.weekDayCardRest : styles.weekDayCardActive,
              ]}
            >
              <Text
                style={[
                  styles.weekDayLabel,
                  day.isRest ? styles.weekDayLabelRest : null,
                ]}
              >
                {day.dayShort}
              </Text>
              <Text
                style={[
                  styles.weekSessionLabel,
                  day.isRest ? styles.weekSessionLabelRest : null,
                ]}
              >
                {day.sessionLabel}
              </Text>
            </View>
          ))}
        </ScrollView>
      </View>

      <View style={styles.section}>
        <View style={styles.setupHeader}>
          <Text style={styles.sectionLabel}>Your setup</Text>
          <Text style={styles.setupHint}>Tap any card to change</Text>
        </View>

        <View style={styles.setupGrid}>
          <ReviewEditCard
            label="Goal"
            onPress={() => onEditStep("goals")}
            styles={styles}
            theme={theme}
            value={goalLabel}
          />
          <ReviewEditCard
            label="Experience"
            onPress={() => onEditStep("experience")}
            styles={styles}
            theme={theme}
            value={formatExperienceLabel(experienceLevel)}
          />
          <ReviewEditCard
            label="Equipment"
            onPress={() => onEditStep("equipment")}
            styles={styles}
            theme={theme}
            value={formatEquipmentSummary(availableEquipment)}
          />
          <ReviewEditCard
            label="Schedule"
            onPress={() => onEditStep("schedule")}
            styles={styles}
            theme={theme}
            value={scheduleLabel}
          />
          <ReviewEditCard
            label="Program length"
            onPress={() => onEditStep("duration")}
            styles={styles}
            theme={theme}
            value={`${config.durationWeeks} weeks`}
          />
          <ReviewEditCard
            fullWidth
            label={`Split · ${frequency} days / week`}
            onPress={() => onEditStep("frequency")}
            styles={styles}
            theme={theme}
            value={splitLabel}
          />
        </View>
      </View>
    </View>
  );
}

function ReviewEditCard({
  fullWidth = false,
  label,
  onPress,
  styles,
  theme,
  value,
}: {
  fullWidth?: boolean;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createReviewStyles>;
  theme: ReturnType<typeof getTheme>;
  value: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Edit ${label}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.setupCard,
        fullWidth ? styles.setupCardFull : null,
        pressed ? styles.setupCardPressed : null,
      ]}
    >
      <View style={styles.setupCardHeader}>
        <Text style={styles.setupCardLabel}>{label}</Text>
        <Ionicons color={theme.colors.textMuted} name="pencil" size={14} />
      </View>
      <Text numberOfLines={2} style={styles.setupCardValue}>
        {value}
      </Text>
    </Pressable>
  );
}

const createReviewStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: {
      gap: 22,
    },
    section: {
      gap: 14,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    weekStrip: {
      gap: 8,
      paddingRight: 8,
    },
    weekDayCard: {
      minWidth: 72,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 12,
      alignItems: "center",
      gap: 6,
      backgroundColor: theme.colors.surface,
    },
    weekDayCardActive: {
      borderColor: theme.colors.primary,
    },
    weekDayCardRest: {
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.03)"
          : theme.colors.surfaceMuted,
    },
    weekDayLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
    },
    weekDayLabelRest: {
      color: theme.colors.textMuted,
    },
    weekSessionLabel: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    weekSessionLabelRest: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    setupHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    setupHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    setupGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    setupCard: {
      flexGrow: 1,
      flexBasis: "47%",
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6,
    },
    setupCardFull: {
      flexBasis: "100%",
    },
    setupCardPressed: {
      opacity: 0.88,
    },
    setupCardHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    setupCardLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
      textTransform: "uppercase",
      flex: 1,
    },
    setupCardValue: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
  });

const createReadyStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: {
      gap: 16,
    },
    hero: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
    },
    checkCircle: {
      width: 58,
      height: 58,
      borderRadius: 29,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    heroTitle: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 32,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textAlign: "center",
    },
    heroBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
      paddingHorizontal: 6,
    },
    summaryGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    statCard: {
      width: "48%",
      minHeight: 86,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      justifyContent: "center",
      gap: 5,
    },
    statLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    statValue: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    nextCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 16,
      flexDirection: "row",
      gap: 12,
    },
    nextIcon: {
      width: 42,
      height: 42,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    nextCopy: {
      flex: 1,
      gap: 4,
    },
    nextTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    nextBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    noteCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 16,
      flexDirection: "row",
      gap: 12,
      alignItems: "flex-start",
    },
    noteIcon: {
      width: 42,
      height: 42,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    noteText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    actions: {
      gap: 10,
      paddingTop: 4,
    },
    primaryButton: {
      minHeight: 54,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });

const MONDAY_FIRST_WEEKDAYS: readonly CustomProgramWeekday[] = [
  1,
  2,
  3,
  4,
  5,
  6,
  0,
] as const;

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    header: {
      minHeight: 58,
      paddingHorizontal: 16,
      paddingTop: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: theme.colors.background,
    },
    iconButton: {
      width: 42,
      height: 42,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 21,
    },
    progressDots: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    progressDot: {
      width: 22,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.track,
    },
    progressDotActive: {
      backgroundColor: theme.colors.primary,
    },
    scroll: {
      flex: 1,
    },
    content: {
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 20,
      gap: 14,
    },
    titleBlock: {
      gap: 5,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.3,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 30,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    optionGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    frequencyButton: {
      width: "30.8%",
      minHeight: 78,
      alignItems: "center",
      justifyContent: "center",
      gap: 2,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    frequencyButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    frequencyNumber: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    frequencyNumberActive: {
      color: theme.colors.surface,
    },
    frequencyLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
    },
    frequencyLabelActive: {
      color: theme.colors.surface,
    },
    goalGrid: {
      gap: 10,
    },
    goalButton: {
      minHeight: 62,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: theme.colors.surface,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    goalButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    goalButtonDisabled: {
      opacity: 0.54,
    },
    goalTextCol: {
      gap: 3,
      flex: 1,
    },
    goalLabel: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    goalLabelActive: {
      color: theme.colors.surface,
    },
    goalLabelDisabled: {
      color: theme.colors.textMuted,
    },
    comingSoon: {
      alignSelf: "flex-start",
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
    },
    stack: {
      gap: 10,
    },
    rowOption: {
      minHeight: 70,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    rowOptionActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    rowOptionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    rowOptionTitleActive: {
      color: theme.colors.surface,
    },
    rowOptionSubtitle: {
      marginTop: 3,
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    rowOptionSubtitleActive: {
      color: theme.colors.surface,
    },
    flexibleButton: {
      minHeight: 72,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    flexibleButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    flexibleCopy: {
      flex: 1,
      gap: 3,
    },
    flexibleTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    flexibleTitleActive: {
      color: theme.colors.surface,
    },
    flexibleSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    flexibleSubtitleActive: {
      color: theme.colors.surface,
    },
    weekdayGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    weekdayButton: {
      width: "22.8%",
      minHeight: 52,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    weekdayButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    weekdayButtonDisabled: {
      opacity: 0.55,
    },
    weekdayText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    weekdayTextActive: {
      color: theme.colors.surface,
    },
    helperText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    errorBox: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.errorSoft,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    footer: {
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 20,
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
    },
    primaryButton: {
      minHeight: 50,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      ...theme.shadows.primary,
    },
    primaryButtonMuted: {
      opacity: 0.72,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
