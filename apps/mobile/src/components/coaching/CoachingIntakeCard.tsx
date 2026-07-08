import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useDeviceInsets } from "../../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import type { CoachingIntakeSubmission, UserOnboarding } from "../../types";
import { F } from "../../lib/fonts";
import {
  EMPTY_INTAKE_PREFILL,
  getFirstIncompleteIntakeStep,
  intakeText,
  mergeIntakeFormPrefill,
  mapOnboardingToIntakePrefill,
  type IntakeFormPrefill,
} from "../../lib/coachingIntakePrefill";
import { getTheme, type ThemeMode } from "../../theme";

type Choice = { label: string; value: string };

// "Limited time" is intentionally not a goal — session length already tells us
// that. Goals describe what the client is training FOR.
const GOALS: Choice[] = [
  { label: "Build muscle", value: "build_muscle" },
  { label: "Lose fat, keep muscle", value: "lose_fat_keep_muscle" },
  { label: "Build muscle & lose fat (recomp)", value: "recomp" },
  { label: "Get stronger", value: "get_stronger" },
  { label: "Strength + size", value: "strength_and_size" },
  { label: "Athletic performance", value: "athletic_performance" },
  { label: "Bring up a weak point", value: "weak_point" },
];

const PAIN_SEVERITY: Choice[] = [
  { label: "Mild — barely notice it", value: "mild" },
  { label: "Managing it", value: "moderate" },
  { label: "Serious — limits training", value: "severe" },
];

const TIMEFRAMES: Choice[] = [
  { label: "8–12 weeks", value: "8_12_weeks" },
  { label: "3–6 months", value: "3_6_months" },
  { label: "6+ months", value: "6_plus_months" },
  { label: "No deadline", value: "no_deadline" },
];

const EXPERIENCE: Choice[] = [
  { label: "New (0–3 months)", value: "zero_to_three_months" },
  { label: "Beginner (3–12 months)", value: "three_to_twelve_months" },
  { label: "Intermediate (1–3 years)", value: "one_to_three_years" },
  { label: "Advanced (3+ years)", value: "three_plus_years" },
  { label: "Returning after a break", value: "returning_after_layoff" },
];

const RECENT_CONSISTENCY: Choice[] = [
  { label: "0 / week", value: "zero_per_week" },
  { label: "1–2 / week", value: "one_to_two_per_week" },
  { label: "3–4 / week", value: "three_to_four_per_week" },
  { label: "5+ / week", value: "five_plus_per_week" },
  { label: "Restarting / inconsistent", value: "inconsistent_restart" },
];

const INTENSITY_COMFORT: Choice[] = [
  { label: "I don't know what failure feels like", value: "does_not_know_failure" },
  { label: "I can push with guidance", value: "can_push_with_guidance" },
  { label: "I train 1–2 reps from failure", value: "trains_one_to_two_rir" },
  { label: "I can train to failure safely", value: "can_train_to_failure_safely" },
];

const DAYS: Choice[] = [
  { label: "M", value: "mon" },
  { label: "T", value: "tue" },
  { label: "W", value: "wed" },
  { label: "T", value: "thu" },
  { label: "F", value: "fri" },
  { label: "S", value: "sat" },
  { label: "S", value: "sun" },
];

const DAYS_PER_WEEK: Choice[] = [
  { label: "2", value: "2" },
  { label: "3", value: "3" },
  { label: "4", value: "4" },
  { label: "5", value: "5" },
  { label: "6", value: "6" },
];

const SESSION_LENGTH: Choice[] = [
  { label: "Under 45 min", value: "under_45" },
  { label: "45–60 min", value: "fortyfive_to_60" },
  { label: "60–75 min", value: "sixty_to_75" },
  { label: "75–90 min", value: "seventyfive_to_90" },
];

const TRAINING_SPLIT: Choice[] = [
  { label: "Push / Pull / Legs", value: "ppl" },
  { label: "Upper / Lower", value: "upper_lower" },
  { label: "Bro split", value: "bro_split" },
  { label: "Full body", value: "full_body" },
  { label: "5/3/1", value: "five_three_one" },
  { label: "Arnold split", value: "arnold_split" },
  { label: "Custom", value: "custom" },
];

const KEEP_CURRENT_SPLIT: Choice[] = [
  { label: "Yes — build around my current split", value: "yes" },
  { label: "No — recommend something new", value: "no" },
];

const EQUIPMENT: Choice[] = [
  { label: "Full commercial gym", value: "full_commercial_gym" },
  { label: "Barbell", value: "barbell" },
  { label: "Dumbbells", value: "dumbbells" },
  { label: "Adjustable dumbbells", value: "adjustable_dumbbells" },
  { label: "Machines", value: "machines" },
  { label: "Cables", value: "cables" },
  { label: "Bench", value: "bench" },
  { label: "Pull-up bar", value: "pullup_bar" },
  { label: "Bands", value: "bands" },
  { label: "Bodyweight only", value: "bodyweight_only" },
];

const EXERCISES_TO_AVOID: Choice[] = [
  { label: "None", value: "none" },
  { label: "Barbell squat", value: "barbell_squat" },
  { label: "Deadlift / RDL", value: "deadlift_rdl" },
  { label: "Bench press", value: "bench_press" },
  { label: "Overhead press", value: "overhead_press" },
  { label: "Pull-ups", value: "pullups" },
  { label: "Lunges / split squats", value: "lunges_bulgarian_split_squats" },
  { label: "Leg press", value: "leg_press" },
  { label: "Hack squat", value: "hack_squat" },
  { label: "Dips", value: "dips" },
];

const SLEEP: Choice[] = [
  { label: "Under 5 hr", value: "under_5" },
  { label: "5–6 hr", value: "five_to_6" },
  { label: "6–7 hr", value: "six_to_7" },
  { label: "7–8 hr", value: "seven_to_8" },
  { label: "8+ hr", value: "eight_plus" },
];

const STRESS: Choice[] = [
  { label: "Low", value: "low" },
  { label: "Medium", value: "medium" },
  { label: "High", value: "high" },
];

const SORENESS: Choice[] = [
  { label: "Rarely sore", value: "rarely_sore" },
  { label: "Normal", value: "normal" },
  { label: "Always sore", value: "always_sore" },
  { label: "Soreness affects my workouts", value: "soreness_affects_workouts" },
];

const PAIN_FLAGS: Choice[] = [
  { label: "None", value: "none" },
  { label: "Shoulder", value: "shoulder" },
  { label: "Elbow", value: "elbow" },
  { label: "Wrist", value: "wrist" },
  { label: "Lower back", value: "lower_back" },
  { label: "Hip", value: "hip" },
  { label: "Knee", value: "knee" },
  { label: "Ankle", value: "ankle" },
  { label: "Neck", value: "neck" },
];

const WEAK_POINTS: Choice[] = [
  { label: "Chest", value: "chest" },
  { label: "Back", value: "back" },
  { label: "Shoulders", value: "shoulders" },
  { label: "Arms", value: "arms" },
  { label: "Glutes", value: "glutes" },
  { label: "Quads", value: "quads" },
  { label: "Hamstrings", value: "hamstrings" },
  { label: "Calves", value: "calves" },
  { label: "Core", value: "core" },
  { label: "Overall physique", value: "overall_physique" },
  { label: "Main-lift strength", value: "main_lift_strength" },
  { label: "Conditioning", value: "conditioning" },
];

const CARDIO_PREFERENCE: Choice[] = [
  { label: "10k steps as cardio", value: "ten_k_steps_only" },
  { label: "Incline treadmill after lifting", value: "incline_treadmill_after_lifting" },
  { label: "Zone 2 cardio", value: "zone_2_cardio" },
  { label: "Short conditioning finishers", value: "short_conditioning_finishers" },
  { label: "Running", value: "running" },
  { label: "Cycling", value: "cycling" },
  { label: "No cardio", value: "no_cardio" },
];

const CURRENT_STEPS: Choice[] = [
  { label: "Under 3k", value: "under_3k" },
  { label: "3–6k", value: "three_to_6k" },
  { label: "6–9k", value: "six_to_9k" },
  { label: "9–12k", value: "nine_to_12k" },
  { label: "12k+", value: "twelve_k_plus" },
];

const NUTRITION_PHASE: Choice[] = [
  { label: "Small surplus / lean bulk", value: "small_surplus_lean_bulk" },
  { label: "Maintenance", value: "maintenance" },
  { label: "Fat-loss deficit", value: "fat_loss_deficit" },
  { label: "Not sure", value: "not_sure" },
  { label: "No nutrition guidance", value: "no_nutrition_guidance" },
];

const TRACKING_WILLINGNESS: Choice[] = [
  { label: "Workouts", value: "workouts" },
  { label: "Bodyweight", value: "bodyweight" },
  { label: "Calories", value: "calories" },
  { label: "Protein", value: "protein" },
  { label: "Steps", value: "steps" },
  { label: "Progress photos", value: "progress_photos" },
  { label: "Sleep", value: "sleep" },
  { label: "Nothing except workouts", value: "nothing_except_workouts" },
];

const NUTRITION: Choice[] = [
  { label: "Yes — build me a nutrition plan", value: "nutrition_plan" },
  { label: "Guidance, not a full plan", value: "nutrition_guidance" },
  { label: "Training only", value: "training_only" },
];

interface CoachingIntakeCardProps {
  clientId?: string | null;
  coachName: string;
  completed: boolean;
  onSubmit: (submission: CoachingIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<CoachingIntakeSubmission | null>;
  onCompleted?: () => void;
  blocking?: boolean;
  forceOpen?: boolean;
  onboardingPrefill?: UserOnboarding | null;
  themeMode?: ThemeMode;
  /** When set, copy targets clients updating an existing plan rather than first-time intake. */
  variant?: "default" | "plan-update";
}

type IntakeForm = IntakeFormPrefill;

const EMPTY_FORM: IntakeForm = EMPTY_INTAKE_PREFILL;

// Section list for the edit hub — one entry per wizard step, in step order.
const SECTION_HUB: {
  label: string;
  sub: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { label: "Goals", sub: "Main goal, success, timeline", icon: "flag-outline" },
  { label: "Training background", sub: "Experience and consistency", icon: "barbell-outline" },
  { label: "Schedule & split", sub: "Days, session length, split", icon: "calendar-outline" },
  { label: "Equipment & exercises", sub: "What you can use and avoid", icon: "construct-outline" },
  { label: "Body & recovery", sub: "Pain areas, sleep, stress", icon: "pulse-outline" },
  { label: "Personal details", sub: "Cardio, steps, final notes", icon: "sparkles-outline" },
];

const STEP_COPY: { title: string; subtitle: string }[] = [
  {
    title: "Your goals",
    subtitle: "Pick a goal, describe success, and choose a timeline.",
  },
  {
    title: "Your training background.",
    subtitle: "Help your coach understand where you're starting from.",
  },
  {
    title: "Make it fit real life.",
    subtitle: "Consistency beats a perfect plan that doesn't fit your week.",
  },
  {
    title: "Equipment & exercises.",
    subtitle: "Your coach will build around what you actually have access to.",
  },
  {
    title: "Body & recovery.",
    subtitle: "Recovery details help your coach dial in volume and intensity.",
  },
  {
    title: "Personalize your plan.",
    subtitle: "A few final details help your plan work from day one.",
  },
];

function labelFor(choices: Choice[], value: string): string {
  return choices.find((choice) => choice.value === value)?.label ?? value;
}

function timeframeToProgramCommitment(timeframe: string): string | undefined {
  switch (timeframe) {
    case "8_12_weeks":
      return "twelve_weeks";
    case "3_6_months":
    case "6_plus_months":
    case "no_deadline":
      return "ongoing_coaching";
    default:
      return undefined;
  }
}

function ChoiceGrid({
  choices,
  multiselect = false,
  onChange,
  selected,
  styles,
  variant = "chips",
}: {
  choices: Choice[];
  multiselect?: boolean;
  onChange: (value: string | string[]) => void;
  selected: string | string[];
  styles: ReturnType<typeof createStyles>;
  /**
   * chips — wrapping pills for short labels.
   * list  — one full-width row per option, for long labels that need reading.
   * compact — fixed-size square cells (day picker, numbers).
   */
  variant?: "chips" | "list" | "compact";
}) {
  const selectedValues = Array.isArray(selected) ? selected : [selected];

  return (
    <View style={variant === "list" ? styles.choiceList : styles.choiceGrid}>
      {choices.map((choice) => {
        const isSelected = selectedValues.includes(choice.value);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            key={choice.value}
            onPress={() => {
              Keyboard.dismiss();
              if (!multiselect) {
                onChange(choice.value);
                return;
              }
              onChange(
                isSelected
                  ? selectedValues.filter((value) => value !== choice.value)
                  : [...selectedValues, choice.value],
              );
            }}
            style={({ pressed }) => [
              styles.choice,
              variant === "list" ? styles.choiceRow : null,
              variant === "compact" ? styles.choiceCompact : null,
              isSelected ? styles.choiceSelected : null,
              pressed ? styles.choicePressed : null,
            ]}
          >
            {variant === "list" ? (
              <View style={[styles.radioOuter, isSelected ? styles.radioOuterSelected : null]}>
                {isSelected ? <View style={styles.radioInner} /> : null}
              </View>
            ) : null}
            <Text
              style={[
                styles.choiceText,
                variant === "compact" ? styles.choiceCompactText : null,
                isSelected ? styles.choiceSelectedText : null,
              ]}
            >
              {choice.label}
            </Text>
            {variant !== "list" && variant !== "compact" && isSelected ? (
              <Ionicons color={styles.choiceSelectedText.color} name="checkmark" size={14} />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function QuestionSection({
  label,
  hint,
  optional = false,
  children,
  styles,
  flat = false,
}: {
  label?: string;
  hint?: string;
  optional?: boolean;
  children: React.ReactNode;
  styles: ReturnType<typeof createStyles>;
  flat?: boolean;
}) {
  return (
    <View style={flat ? styles.questionSectionFlat : styles.questionSection}>
      {label ? (
        <View style={styles.questionHeader}>
          <Text style={styles.question}>{label}</Text>
          {optional ? <Text style={styles.optionalTag}>Optional</Text> : null}
        </View>
      ) : null}
      {hint ? <Text style={styles.questionHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function Field({
  label,
  hint,
  optional = false,
  multiline = false,
  keyboardType,
  onChangeText,
  placeholder,
  styles,
  value,
}: {
  label: string;
  hint?: string;
  optional?: boolean;
  multiline?: boolean;
  keyboardType?: "numeric" | "default";
  onChangeText: (text: string) => void;
  placeholder?: string;
  styles: ReturnType<typeof createStyles>;
  value: string;
}) {
  return (
    <QuestionSection label={label} hint={hint} optional={optional} flat styles={styles}>
      <TextInput
        keyboardType={keyboardType}
        multiline={multiline}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={styles.fieldPlaceholder.color}
        style={[styles.field, multiline ? styles.fieldMultiline : null]}
        textAlignVertical={multiline ? "top" : "center"}
        value={value}
      />
    </QuestionSection>
  );
}

const SESSION_TO_MINUTES: Record<string, number> = {
  under_45: 30,
  fortyfive_to_60: 55,
  sixty_to_75: 70,
  seventyfive_to_90: 85,
};

function minutesToSessionLength(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  const match = Object.entries(SESSION_TO_MINUTES).find(([, value]) => value === minutes);
  if (match) return match[0];
  if (minutes <= 45) return "under_45";
  if (minutes <= 60) return "fortyfive_to_60";
  if (minutes <= 75) return "sixty_to_75";
  return "seventyfive_to_90";
}

function mapSubmissionToForm(submission: CoachingIntakeSubmission): IntakeForm {
  const extra = submission.extra ?? {};
  const recovery =
    extra.recovery && typeof extra.recovery === "object"
      ? (extra.recovery as { sleep?: string; stress?: string; soreness?: string })
      : {};
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as { height_inches?: string; weight_lbs?: string; age?: string })
      : {};
  const painFlags = Array.isArray(extra.pain_flags) ? extra.pain_flags.map(String) : [];
  const painSeverity =
    extra.pain_severity && typeof extra.pain_severity === "object"
      ? Object.fromEntries(
          Object.entries(extra.pain_severity as Record<string, unknown>).map(([k, v]) => [
            k,
            String(v),
          ]),
        )
      : {};
  return {
    primaryGoal: submission.primary_goal ?? "",
    secondaryGoal: String(extra.secondary_goal ?? ""),
    goalDetail: submission.goal_detail ?? "",
    goalTimeframe: submission.goal_timeframe ?? "",
    programCommitment: String(extra.program_commitment ?? ""),
    experienceLevel: submission.experience_level ?? "",
    recentConsistency: String(extra.recent_consistency ?? ""),
    intensityComfort: String(extra.intensity_comfort ?? ""),
    trainingDays: submission.training_days ?? [],
    daysPerWeek: String(extra.days_per_week ?? ""),
    sessionLength:
      String(extra.session_length ?? "") || minutesToSessionLength(submission.time_per_session),
    currentSplit: String(extra.current_split ?? ""),
    keepCurrentSplit: String(extra.keep_current_split ?? ""),
    customSplitNotes: String(extra.custom_split_notes ?? ""),
    equipment: submission.equipment ?? [],
    exercisesToAvoid: Array.isArray(extra.avoid_exercises)
      ? extra.avoid_exercises.map(String)
      : [],
    height: String(bodyData.height_inches ?? ""),
    currentWeight: String(bodyData.weight_lbs ?? ""),
    age: String(bodyData.age ?? ""),
    sleep: String(recovery.sleep ?? ""),
    stress: String(recovery.stress ?? ""),
    soreness: String(recovery.soreness ?? ""),
    painFlags: painFlags.length ? painFlags : ["none"],
    painSeverity,
    painNotes: String(extra.pain_notes ?? submission.injuries ?? ""),
    weakPoints: Array.isArray(extra.weak_points) ? extra.weak_points.map(String) : [],
    cardioPreference: String(extra.cardio_preference ?? ""),
    currentSteps: String(extra.current_steps ?? ""),
    nutritionSupport: submission.nutrition_support ?? "",
    nutritionPhase: String(extra.nutrition_phase ?? ""),
    trackingWillingness: Array.isArray(extra.tracking_willingness)
      ? extra.tracking_willingness.map(String)
      : [],
    foodRestrictions: submission.food_restrictions ?? "",
    extraNotes: submission.extra_notes ?? "",
  };
}

export function CoachingIntakeCard({
  clientId = null,
  coachName,
  completed,
  onSubmit,
  onLoadIntake,
  onCompleted,
  blocking = false,
  forceOpen = false,
  onboardingPrefill = null,
  themeMode = "dark",
  variant = "default",
}: CoachingIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useDeviceInsets();
  const { height: windowHeight } = useWindowDimensions();
  const sheetHeight = Math.round(windowHeight * 0.92);
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState(0);
  // Section hub: shown when editing an already-submitted questionnaire so the
  // client can jump straight to any of the 6 sections instead of re-walking
  // the whole wizard.
  const [showHub, setShowHub] = useState(false);
  const [fromHub, setFromHub] = useState(false);
  // Keep the optional "second focus" collapsed by default so the goals step
  // isn't a wall of chips; expands on tap or when an answer already exists.
  const [showSecondFocus, setShowSecondFocus] = useState(false);
  const [form, setForm] = useState<IntakeForm>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingIntake, setIsLoadingIntake] = useState(false);
  const didForcePrefillRef = useRef(false);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  useEffect(() => () => clearAutoAdvance(), []);

  const hydrateForm = async (options: { fromOnboarding: boolean; loadSaved: boolean }) => {
    let next = mergeIntakeFormPrefill(
      { ...EMPTY_FORM },
      options.fromOnboarding ? mapOnboardingToIntakePrefill(onboardingPrefill) : null,
    );

    if (options.loadSaved && onLoadIntake) {
      setIsLoadingIntake(true);
      try {
        const saved = await onLoadIntake();
        if (saved) {
          next = mergeIntakeFormPrefill(next, mapSubmissionToForm(saved));
        }
      } catch {
        // Keep onboarding defaults when saved intake cannot be loaded.
      } finally {
        setIsLoadingIntake(false);
      }
    }

    setForm({ ...EMPTY_FORM, ...next });
    setStep(getFirstIncompleteIntakeStep({ ...EMPTY_FORM, ...next }));
  };

  useEffect(() => {
    if (!forceOpen || completed || didForcePrefillRef.current) {
      return;
    }
    didForcePrefillRef.current = true;
    setIsOpen(true);
    void hydrateForm({ fromOnboarding: true, loadSaved: false });
  }, [completed, forceOpen, onboardingPrefill]);

  const openIntake = async (prefill = false) => {
    setError(null);
    const editingCompleted = prefill && completed;
    setShowHub(editingCompleted);
    setFromHub(false);
    await hydrateForm({ fromOnboarding: true, loadSaved: prefill });
    setIsOpen(true);
  };

  const openSection = (index: number) => {
    setStep(index);
    setFromHub(true);
    setShowHub(false);
    setError(null);
  };

  const backToHub = () => {
    Keyboard.dismiss();
    setShowHub(true);
    setFromHub(false);
    setError(null);
  };

  const close = () => {
    if (!isSubmitting && !blocking) {
      setIsOpen(false);
    }
  };

  const updateForm = <Key extends keyof IntakeForm>(
    key: Key,
    value: IntakeForm[Key],
    options?: { autoAdvance?: boolean },
  ) => {
    patchForm({ [key]: value } as Partial<IntakeForm>, options);
  };

  const validateStepIndex = (index: number, formState: IntakeForm = form): string | null => {
    if (index === 0) {
      if (!formState.primaryGoal) {
        return "Pick your main goal.";
      }
      if (!intakeText(formState.goalDetail)) {
        return "Describe what success looks like for you.";
      }
      if (!formState.goalTimeframe) {
        return "Pick a timeframe.";
      }
    }
    if (index === 1) {
      if (!formState.experienceLevel) {
        return "Choose your training experience level.";
      }
    }
    if (index === 2) {
      if (formState.trainingDays.length === 0 || !formState.sessionLength) {
        return "Choose your available days and session length.";
      }
      if (!formState.currentSplit) {
        return "Tell us what split you follow now.";
      }
      if (formState.currentSplit === "custom" && !intakeText(formState.customSplitNotes)) {
        return "Describe your custom split so we can program around it.";
      }
      if (!formState.keepCurrentSplit) {
        return "Let us know if you want to keep your current split.";
      }
    }
    if (index === 3) {
      if (formState.equipment.length === 0) {
        return "Choose the equipment you can reliably use.";
      }
    }
    if (index === 4) {
      const missingSeverity = formState.painFlags.filter(
        (flag) => flag !== "none" && !formState.painSeverity[flag],
      );
      if (missingSeverity.length > 0) {
        return "Rate how serious each pain issue is so your program handles it correctly.";
      }
    }
    if (index === 5) {
      if (!formState.cardioPreference) {
        return "Choose how you want to handle cardio.";
      }
    }
    return null;
  };

  const scheduleAutoAdvance = (nextForm: IntakeForm) => {
    if (fromHub || showHub || isSubmitting) {
      return;
    }
    clearAutoAdvance();
    autoAdvanceTimerRef.current = setTimeout(() => {
      if (validateStepIndex(step, nextForm)) {
        return;
      }
      if (step >= 5) {
        return;
      }
      Keyboard.dismiss();
      let next = step + 1;
      while (next < 5 && getFirstIncompleteIntakeStep(nextForm) > next) {
        next += 1;
      }
      setStep(next);
      setError(null);
    }, 420);
  };

  const patchForm = (patch: Partial<IntakeForm>, options?: { autoAdvance?: boolean }) => {
    setForm((current) => {
      const next = { ...current, ...patch };
      if (options?.autoAdvance) {
        scheduleAutoAdvance(next);
      }
      return next;
    });
    setError(null);
  };

  const validateStep = (): string | null => validateStepIndex(step);

  const submitForm = async () => {
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const minutes = SESSION_TO_MINUTES[form.sessionLength] ?? 60;
      const painFlags = form.painFlags.filter((f) => f !== "none");
      const painSeverity = Object.fromEntries(
        Object.entries(form.painSeverity).filter(([flag]) => painFlags.includes(flag)),
      );
      const recovery =
        form.sleep || form.stress || form.soreness
          ? {
              sleep: form.sleep || undefined,
              stress: form.stress || undefined,
              soreness: form.soreness || undefined,
            }
          : undefined;
      const bodyData =
        form.height || form.currentWeight || form.age
          ? {
              height_inches: form.height || undefined,
              weight_lbs: form.currentWeight || undefined,
              age: form.age || undefined,
            }
          : undefined;

      await onSubmit({
        primary_goal: form.primaryGoal,
        goal_detail: intakeText(form.goalDetail),
        goal_timeframe: form.goalTimeframe,
        experience_level: form.experienceLevel,
        training_days: form.trainingDays,
        time_per_session: minutes,
        equipment: form.equipment,
        nutrition_support: form.nutritionSupport || "no_nutrition_guidance",
        food_restrictions: intakeText(form.foodRestrictions) || undefined,
        injuries: intakeText(form.painNotes) || undefined,
        extra_notes: intakeText(form.extraNotes) || undefined,
        extra: {
          secondary_goal: form.secondaryGoal || undefined,
          program_commitment:
            form.programCommitment ||
            timeframeToProgramCommitment(form.goalTimeframe) ||
            undefined,
          recent_consistency: form.recentConsistency || undefined,
          intensity_comfort: form.intensityComfort || undefined,
          days_per_week: form.daysPerWeek || undefined,
          session_length: form.sessionLength || undefined,
          current_split: form.currentSplit || undefined,
          keep_current_split: form.keepCurrentSplit || undefined,
          custom_split_notes: intakeText(form.customSplitNotes) || undefined,
          avoid_exercises: form.exercisesToAvoid.length ? form.exercisesToAvoid : undefined,
          pain_flags: painFlags.length ? painFlags : undefined,
          pain_severity: Object.keys(painSeverity).length ? painSeverity : undefined,
          pain_notes: intakeText(form.painNotes) || undefined,
          recovery,
          body_data: bodyData,
          weak_points: form.weakPoints.length ? form.weakPoints : undefined,
          cardio_preference: form.cardioPreference || undefined,
          current_steps: form.currentSteps || undefined,
          nutrition_support: form.nutritionSupport || undefined,
          food_restrictions: intakeText(form.foodRestrictions) || undefined,
        },
      });
      setIsOpen(false);
      setShowHub(false);
      setFromHub(false);
      onCompleted?.();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "We couldn't send your brief. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const continueFlow = async () => {
    const validationError = validateStep();
    if (validationError) {
      setError(validationError);
      return;
    }
    // Editing a single section from the hub: save the answer in place and
    // return to the section list instead of walking the rest of the wizard.
    if (fromHub) {
      backToHub();
      return;
    }
    if (step < 5) {
      Keyboard.dismiss();
      let next = step + 1;
      while (next < 5 && getFirstIncompleteIntakeStep(form) > next) {
        next += 1;
      }
      setStep(next);
      setError(null);
      return;
    }
    await submitForm();
  };

  const submitFromHub = async () => {
    // Validate every section; jump to the first incomplete one if needed.
    for (let index = 0; index <= 5; index += 1) {
      const validationError = validateStepIndex(index);
      if (validationError) {
        openSection(index);
        setError(validationError);
        return;
      }
    }
    await submitForm();
  };

  const hasPainSelection = form.painFlags.some((f) => f !== "none");
  const selectedPainFlags = form.painFlags.filter((f) => f !== "none");

  const setTrainingDays = (days: string[]) => {
    setForm((current) => {
      const autoSynced =
        !current.daysPerWeek || current.daysPerWeek === String(current.trainingDays.length);
      const clamped = Math.max(2, Math.min(6, days.length));
      const next = {
        ...current,
        trainingDays: days,
        daysPerWeek:
          autoSynced && days.length > 0 ? String(clamped) : current.daysPerWeek,
      };
      scheduleAutoAdvance(next);
      return next;
    });
    setError(null);
  };

  const setPainFlags = (flags: string[]) => {
    setForm((current) => {
      const active = flags.filter((f) => f !== "none");
      const severity = Object.fromEntries(
        Object.entries(current.painSeverity).filter(([flag]) => active.includes(flag)),
      );
      const next = { ...current, painFlags: flags, painSeverity: severity };
      if (active.length === 0 && flags.includes("none")) {
        scheduleAutoAdvance(next);
      }
      return next;
    });
    setError(null);
  };

  const stepBody = (() => {
    if (step === 0) {
      return (
        <>
          <QuestionSection label="What's your main goal?" flat styles={styles}>
            <ChoiceGrid
              choices={GOALS}
              onChange={(value) => {
                const goal = value as string;
                patchForm({
                  primaryGoal: goal,
                  secondaryGoal: form.secondaryGoal === goal ? "" : form.secondaryGoal,
                });
              }}
              selected={form.primaryGoal}
              styles={styles}
            />
          </QuestionSection>
          {form.primaryGoal ? (
            showSecondFocus || form.secondaryGoal ? (
              <QuestionSection
                label="Anything else you're chasing?"
                hint="Optional second focus."
                optional
                flat
                styles={styles}
              >
                <ChoiceGrid
                  choices={GOALS.filter((g) => g.value !== form.primaryGoal)}
                  onChange={(value) =>
                    updateForm(
                      "secondaryGoal",
                      form.secondaryGoal === value ? "" : (value as string),
                    )
                  }
                  selected={form.secondaryGoal}
                  styles={styles}
                />
              </QuestionSection>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add a second focus"
                onPress={() => setShowSecondFocus(true)}
                style={({ pressed }) => [
                  styles.addFocusButton,
                  pressed ? styles.addFocusButtonPressed : null,
                ]}
              >
                <Ionicons color={theme.colors.primary} name="add" size={16} />
                <Text style={styles.addFocusText}>Add a second focus (optional)</Text>
              </Pressable>
            )
          ) : null}
          <Field
            label="What would success look like?"
            hint="Numbers, dates, or how you want to look or perform."
            multiline
            onChangeText={(value) => updateForm("goalDetail", value)}
            placeholder="e.g. 225 lb bench, lose 20 lb by summer, fill out my shirts."
            styles={styles}
            value={form.goalDetail}
          />
          <QuestionSection label="When do you want to get there?" flat styles={styles}>
            <ChoiceGrid
              choices={TIMEFRAMES}
              onChange={(value) =>
                updateForm("goalTimeframe", value as string, { autoAdvance: true })
              }
              selected={form.goalTimeframe}
              styles={styles}
            />
          </QuestionSection>
        </>
      );
    }
    if (step === 1) {
      return (
        <>
          <QuestionSection label="How long have you been training?" flat styles={styles}>
            <ChoiceGrid
              choices={EXPERIENCE}
              onChange={(value) =>
                updateForm("experienceLevel", value as string, { autoAdvance: true })
              }
              selected={form.experienceLevel}
              styles={styles}
              variant="list"
            />
          </QuestionSection>
          <QuestionSection
            label="How often have you trained lately?"
            hint="Anywhere counts — not just workouts logged here."
            optional
            flat
            styles={styles}
          >
            <ChoiceGrid
              choices={RECENT_CONSISTENCY}
              onChange={(value) => updateForm("recentConsistency", value as string)}
              selected={form.recentConsistency}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection label="How hard can you push a set?" optional flat styles={styles}>
            <ChoiceGrid
              choices={INTENSITY_COMFORT}
              onChange={(value) => updateForm("intensityComfort", value as string)}
              selected={form.intensityComfort}
              styles={styles}
              variant="list"
            />
          </QuestionSection>
        </>
      );
    }
    if (step === 2) {
      const showDaysPerWeek =
        form.trainingDays.length === 0 ||
        !form.daysPerWeek ||
        form.daysPerWeek !== String(Math.max(2, Math.min(6, form.trainingDays.length)));
      return (
        <>
          <QuestionSection label="Which days can you train?" flat styles={styles}>
            <ChoiceGrid
              choices={DAYS}
              multiselect
              onChange={(value) => setTrainingDays(value as string[])}
              selected={form.trainingDays}
              styles={styles}
              variant="compact"
            />
          </QuestionSection>
          {showDaysPerWeek ? (
            <QuestionSection label="How many days per week?" flat styles={styles}>
              <ChoiceGrid
                choices={DAYS_PER_WEEK}
                onChange={(value) => updateForm("daysPerWeek", value as string)}
                selected={form.daysPerWeek}
                styles={styles}
                variant="compact"
              />
            </QuestionSection>
          ) : null}
          <QuestionSection label="How long per session?" flat styles={styles}>
            <ChoiceGrid
              choices={SESSION_LENGTH}
              onChange={(value) => updateForm("sessionLength", value as string)}
              selected={form.sessionLength}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection label="What split are you on now?" flat styles={styles}>
            <ChoiceGrid
              choices={TRAINING_SPLIT}
              onChange={(value) => updateForm("currentSplit", value as string)}
              selected={form.currentSplit}
              styles={styles}
            />
          </QuestionSection>
          {form.currentSplit === "custom" ? (
            <Field
              label="Describe your custom split"
              multiline
              onChangeText={(value) => updateForm("customSplitNotes", value)}
              placeholder="e.g. Mon chest, Tue back, Wed legs, Thu shoulders, Fri arms"
              styles={styles}
              value={form.customSplitNotes}
            />
          ) : null}
          <QuestionSection label="Keep this split or try something new?" flat styles={styles}>
            <ChoiceGrid
              choices={KEEP_CURRENT_SPLIT}
              onChange={(value) =>
                updateForm("keepCurrentSplit", value as string, { autoAdvance: true })
              }
              selected={form.keepCurrentSplit}
              styles={styles}
              variant="list"
            />
          </QuestionSection>
        </>
      );
    }
    if (step === 3) {
      return (
        <>
          <QuestionSection label="What equipment do you have?" flat styles={styles}>
            <ChoiceGrid
              choices={EQUIPMENT}
              multiselect
              onChange={(value) => updateForm("equipment", value as string[])}
              selected={form.equipment}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection
            label="Exercises to avoid?"
            hint="We'll swap in a similar movement."
            optional
            flat
            styles={styles}
          >
            <ChoiceGrid
              choices={EXERCISES_TO_AVOID}
              multiselect
              onChange={(value) => updateForm("exercisesToAvoid", value as string[])}
              selected={form.exercisesToAvoid}
              styles={styles}
            />
          </QuestionSection>
        </>
      );
    }
    if (step === 4) {
      return (
        <>
          <QuestionSection label="Body stats" optional flat styles={styles}>
            <View style={styles.statRow}>
              <View style={styles.statField}>
                <Text style={styles.statLabel}>Height (in)</Text>
                <TextInput
                  keyboardType="numeric"
                  onChangeText={(value) => updateForm("height", value)}
                  placeholder="70"
                  placeholderTextColor={styles.fieldPlaceholder.color}
                  style={styles.field}
                  value={form.height}
                />
              </View>
              <View style={styles.statField}>
                <Text style={styles.statLabel}>Weight (lb)</Text>
                <TextInput
                  keyboardType="numeric"
                  onChangeText={(value) => updateForm("currentWeight", value)}
                  placeholder="185"
                  placeholderTextColor={styles.fieldPlaceholder.color}
                  style={styles.field}
                  value={form.currentWeight}
                />
              </View>
              <View style={styles.statField}>
                <Text style={styles.statLabel}>Age</Text>
                <TextInput
                  keyboardType="numeric"
                  onChangeText={(value) => updateForm("age", value)}
                  placeholder="28"
                  placeholderTextColor={styles.fieldPlaceholder.color}
                  style={styles.field}
                  value={form.age}
                />
              </View>
            </View>
          </QuestionSection>
          <QuestionSection label="Sleep most nights?" optional flat styles={styles}>
            <ChoiceGrid
              choices={SLEEP}
              onChange={(value) => updateForm("sleep", value as string)}
              selected={form.sleep}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection label="Stress level?" optional flat styles={styles}>
            <ChoiceGrid
              choices={STRESS}
              onChange={(value) => updateForm("stress", value as string)}
              selected={form.stress}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection label="Soreness?" optional flat styles={styles}>
            <ChoiceGrid
              choices={SORENESS}
              onChange={(value) => updateForm("soreness", value as string)}
              selected={form.soreness}
              styles={styles}
            />
          </QuestionSection>
          <QuestionSection label="Any pain or joint issues?" flat styles={styles}>
            <ChoiceGrid
              choices={PAIN_FLAGS}
              multiselect
              onChange={(value) => setPainFlags(value as string[])}
              selected={form.painFlags}
              styles={styles}
            />
          </QuestionSection>
          {selectedPainFlags.map((flag) => (
            <QuestionSection
              key={flag}
              label={`${labelFor(PAIN_FLAGS, flag)} — how serious?`}
              flat
              styles={styles}
            >
              <ChoiceGrid
                choices={PAIN_SEVERITY}
                onChange={(value) =>
                  updateForm("painSeverity", { ...form.painSeverity, [flag]: value as string })
                }
                selected={form.painSeverity[flag] ?? ""}
                styles={styles}
              />
            </QuestionSection>
          ))}
          {hasPainSelection ? (
            <Field
              label="Tell us more about the pain or injury"
              optional
              multiline
              onChangeText={(value) => updateForm("painNotes", value)}
              placeholder="When it started, and which movements aggravate it."
              styles={styles}
              value={form.painNotes}
            />
          ) : null}
        </>
      );
    }
    return (
      <>
        <QuestionSection
          label="Weak points to prioritize?"
          hint="Pick up to 3."
          optional
          flat
          styles={styles}
        >
          <ChoiceGrid
            choices={WEAK_POINTS}
            multiselect
            onChange={(value) => {
              const next = value as string[];
              if (next.length > 3 && next.length > form.weakPoints.length) {
                return;
              }
              updateForm("weakPoints", next);
            }}
            selected={form.weakPoints}
            styles={styles}
          />
        </QuestionSection>
        <QuestionSection label="Cardio preference?" flat styles={styles}>
          <ChoiceGrid
            choices={CARDIO_PREFERENCE}
            onChange={(value) =>
              updateForm("cardioPreference", value as string, { autoAdvance: false })
            }
            selected={form.cardioPreference}
            styles={styles}
          />
        </QuestionSection>
        <QuestionSection label="Steps per day?" optional flat styles={styles}>
          <ChoiceGrid
            choices={CURRENT_STEPS}
            onChange={(value) => updateForm("currentSteps", value as string)}
            selected={form.currentSteps}
            styles={styles}
            variant="compact"
          />
        </QuestionSection>
        <QuestionSection label="Nutrition support?" optional flat styles={styles}>
          <ChoiceGrid
            choices={NUTRITION}
            onChange={(value) => updateForm("nutritionSupport", value as string)}
            selected={form.nutritionSupport}
            styles={styles}
          />
        </QuestionSection>
        <Field
          label="Any food restrictions or allergies?"
          optional
          onChangeText={(value) => updateForm("foodRestrictions", value)}
          placeholder="e.g. vegetarian, dairy-free, no shellfish"
          styles={styles}
          value={form.foodRestrictions}
        />
        <Field
          label="Anything else your coach should know?"
          optional
          multiline
          onChangeText={(value) => updateForm("extraNotes", value)}
          placeholder="Schedule constraints, preferences, past plans, or anything else."
          styles={styles}
          value={form.extraNotes}
        />
      </>
    );
  })();

  const stepCopy = STEP_COPY[step] ?? STEP_COPY[0];

  const renderProgressRow = () => (
    <View style={styles.progressRow}>
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <View
          key={index}
          style={[styles.progressSegment, index <= step ? styles.progressSegmentActive : null]}
        />
      ))}
    </View>
  );

  const renderStepContent = (compact = false) => (
    <>
      {!compact ? (
        <>
          <Text style={styles.modalTitle}>{stepCopy.title}</Text>
          <Text style={styles.modalSubtitle}>{stepCopy.subtitle}</Text>
        </>
      ) : (
        <Text style={styles.stepHint}>{stepCopy.subtitle}</Text>
      )}
      <View style={styles.questions}>{stepBody}</View>
    </>
  );

  const renderFooter = () => (
    <View
      style={[
        styles.footerWrap,
        { paddingBottom: Math.max(14, insets.bottom + (Platform.OS === "ios" ? 8 : 0)) },
      ]}
    >
      {error ? <Text style={styles.errorTextInline}>{error}</Text> : null}
      <View style={styles.actions}>
      {fromHub ? (
        <Pressable
          accessibilityLabel="Back to all sections"
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={backToHub}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="arrow-back" size={18} />
          <Text style={styles.backButtonText}>Sections</Text>
        </Pressable>
      ) : step > 0 ? (
        <Pressable
          accessibilityLabel="Previous intake step"
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={() => {
            clearAutoAdvance();
            setStep((current) => current - 1);
            setError(null);
          }}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="arrow-back" size={18} />
          <Text style={styles.backButtonText}>Back</Text>
        </Pressable>
      ) : (
        <View />
      )}
      <Pressable
        accessibilityLabel={
          fromHub ? "Save section" : step === 5 ? "Send coaching brief" : "Continue intake"
        }
        accessibilityRole="button"
        disabled={isSubmitting}
        onPress={() => void continueFlow()}
        style={[styles.continueButton, isSubmitting ? styles.continueButtonDisabled : null]}
      >
        {isSubmitting ? <ActivityIndicator color={theme.colors.surface} size="small" /> : null}
        <Text style={styles.continueButtonText}>
          {isSubmitting
            ? "Sending..."
            : fromHub
              ? "Save section"
              : step === 5
                ? isPlanUpdate
                  ? "Submit updates"
                  : "Send to coach"
                : "Continue"}
        </Text>
        {!isSubmitting ? (
          <Ionicons
            color={theme.colors.surface}
            name={fromHub ? "checkmark" : "arrow-forward"}
            size={17}
          />
        ) : null}
      </Pressable>
      </View>
    </View>
  );

  const renderHub = () => (
    <>
      <Text style={styles.modalTitle}>Edit your questionnaire</Text>
      <Text style={styles.modalSubtitle}>
        Jump to any section, update your answers, then submit so your coach can rebuild your
        program.
      </Text>
      <View style={styles.hubList}>
        {SECTION_HUB.map((section, index) => (
          <Pressable
            key={section.label}
            accessibilityLabel={`Edit ${section.label}`}
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={() => openSection(index)}
            style={({ pressed }) => [styles.hubItem, pressed ? styles.hubItemPressed : null]}
          >
            <View style={styles.hubIcon}>
              <Ionicons color={theme.colors.primary} name={section.icon} size={19} />
            </View>
            <View style={styles.hubItemCopy}>
              <Text style={styles.hubItemTitle}>{section.label}</Text>
              <Text style={styles.hubItemSub}>{section.sub}</Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </Pressable>
        ))}
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </>
  );

  const renderHubFooter = () => (
    <View
      style={[
        styles.actions,
        { paddingBottom: Math.max(14, insets.bottom + (Platform.OS === "ios" ? 8 : 0)) },
      ]}
    >
      <View />
      <Pressable
        accessibilityLabel="Submit questionnaire updates"
        accessibilityRole="button"
        disabled={isSubmitting}
        onPress={() => void submitFromHub()}
        style={[styles.continueButton, isSubmitting ? styles.continueButtonDisabled : null]}
      >
        {isSubmitting ? <ActivityIndicator color={theme.colors.surface} size="small" /> : null}
        <Text style={styles.continueButtonText}>
          {isSubmitting ? "Sending..." : "Submit updates"}
        </Text>
        {!isSubmitting ? (
          <Ionicons color={theme.colors.surface} name="arrow-forward" size={17} />
        ) : null}
      </Pressable>
    </View>
  );

  const isPlanUpdate = variant === "plan-update";

  if (completed && !isOpen) {
    return (
      <LinearGradient
        colors={
          theme.mode === "dark"
            ? ["rgba(255, 111, 34, 0.20)", "rgba(255, 111, 34, 0.05)"]
            : ["rgba(71, 88, 240, 0.14)", "rgba(71, 88, 240, 0.04)"]
        }
        style={styles.completeCard}
      >
        {isPlanUpdate ? null : (
          <View style={styles.completeIcon}>
            <Ionicons color={theme.colors.surface} name="checkmark" size={21} />
          </View>
        )}
        <View style={styles.completeCopy}>
          <Text style={styles.cardEyebrow}>
            {isPlanUpdate ? "UPDATE YOUR PLAN" : "BRIEF RECEIVED"}
          </Text>
          <Text style={styles.completeTitle}>
            {isPlanUpdate ? "Need a different direction?" : "Your plan is being prepared"}
          </Text>
          <Text style={styles.completeBody}>
            {isPlanUpdate
              ? "Edit your questionnaire and your coach will rebuild your program from your latest answers."
              : `${coachName} has your answers. Your coach will review your program and send it when it's ready.`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPlanUpdate ? "Edit questionnaire" : "Edit coaching brief"}
            onPress={() => void openIntake(true)}
            style={({ pressed }) => [styles.editButton, pressed ? styles.editButtonPressed : null]}
          >
            <Ionicons color={theme.colors.primary} name="create-outline" size={16} />
            <Text style={styles.editButtonText}>
              {isPlanUpdate ? "Edit questionnaire" : "Update my brief"}
            </Text>
          </Pressable>
        </View>
      </LinearGradient>
    );
  }

  if (blocking && !completed) {
    return (
      <Modal
        animationType="slide"
        presentationStyle="fullScreen"
        visible
        onRequestClose={close}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={insets.top}
          style={[styles.modalRoot, styles.modalRootBlocking]}
        >
          <View style={[styles.modalSheetBlocking, { paddingTop: insets.top + 12 }]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text style={styles.modalEyebrow}>WELCOME</Text>
                <Text style={styles.blockingTitle}>
                  Tell {coachName.split(" ")[0] || "your coach"} about you
                </Text>
                <Text style={styles.blockingSubtitle}>
                  Complete this brief so your coach can build your program. About 5 minutes.
                </Text>
                <Text style={styles.modalProgress}>Step {step + 1} of 6</Text>
              </View>
            </View>
            {renderProgressRow()}
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalBodyBlocking}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {renderStepContent(true)}
            </ScrollView>
            {renderFooter()}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  }

  return (
    <>
      {!isOpen ? (
        <Pressable
          accessibilityLabel="Start your coaching intake"
          accessibilityRole="button"
          onPress={() => void openIntake(false)}
          style={({ pressed }) => [styles.intakeCard, pressed ? styles.intakeCardPressed : null]}
        >
        <LinearGradient
          colors={
            theme.mode === "dark"
              ? ["rgba(255, 111, 34, 0.24)", "rgba(255, 111, 34, 0.06)"]
              : ["rgba(71, 88, 240, 0.16)", "rgba(71, 88, 240, 0.05)"]
          }
          pointerEvents="none"
          style={styles.intakeGlow}
        />
        <View style={styles.intakeTopRow}>
          <View style={styles.intakeIcon}>
            <Ionicons color={theme.colors.surface} name="clipboard-outline" size={21} />
          </View>
          <View style={styles.requiredPill}>
            <View style={styles.requiredDot} />
            <Text style={styles.requiredText}>START HERE</Text>
          </View>
        </View>
        <Text style={styles.cardEyebrow}>YOUR COACHING BRIEF</Text>
        <Text style={styles.intakeTitle}>Tell {coachName.split(" ")[0] || "your coach"} what you need</Text>
        <Text style={styles.intakeBody}>
          Your goals, schedule, and the details that make your plan yours.
        </Text>
        <View style={styles.intakeFooter}>
          <Text style={styles.intakeMeta}>6 quick sections · about 5 min</Text>
          <View style={styles.startButton}>
            <Text style={styles.startButtonText}>Start brief</Text>
            <Ionicons color={theme.colors.surface} name="arrow-forward" size={16} />
          </View>
        </View>
      </Pressable>
      ) : null}

      <Modal animationType="slide" transparent visible={isOpen} onRequestClose={close}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={insets.top}
          style={styles.modalRoot}
        >
          <View style={[styles.modalSheet, { height: sheetHeight }]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text style={styles.modalEyebrow}>COACHING BRIEF</Text>
                <Text style={styles.modalProgress}>
                  {showHub ? "6 sections" : `Step ${step + 1} of 6`}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Close coaching intake"
                accessibilityRole="button"
                disabled={isSubmitting}
                hitSlop={8}
                onPress={close}
                style={styles.closeButton}
              >
                <Ionicons color={theme.colors.textMuted} name="close" size={21} />
              </Pressable>
            </View>
            {showHub ? null : renderProgressRow()}
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalBody}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {showHub ? renderHub() : renderStepContent(false)}
            </ScrollView>
            {showHub ? renderHubFooter() : renderFooter()}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    intakeCard: {
      borderRadius: 24,
      padding: 18,
      gap: 9,
      overflow: "hidden",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.40)" : "rgba(71, 88, 240, 0.24)",
      backgroundColor: theme.colors.surface,
      ...theme.shadows.card,
    },
    intakeCardPressed: { opacity: 0.9, transform: [{ scale: 0.992 }] },
    intakeGlow: { ...StyleSheet.absoluteFillObject, borderRadius: 24 },
    intakeTopRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    intakeIcon: {
      height: 42,
      width: 42,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    requiredPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(18, 18, 18, 0.06)",
    },
    requiredDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.primary,
    },
    requiredText: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 0.75,
    },
    cardEyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 1.15,
    },
    intakeTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 22,
      lineHeight: 25,
      letterSpacing: -0.7,
    },
    intakeBody: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
      lineHeight: 18,
    },
    intakeFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      marginTop: 3,
    },
    intakeMeta: {
      flex: 1,
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 11,
    },
    startButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 9,
      backgroundColor: theme.colors.primary,
    },
    startButtonText: {
      color: theme.colors.surface,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 12,
    },
    completeCard: {
      borderRadius: 24,
      padding: 18,
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.32)" : "rgba(71, 88, 240, 0.22)",
    },
    completeIcon: {
      width: 42,
      height: 42,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    completeCopy: { flex: 1, gap: 2 },
    completeTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 17,
      letterSpacing: -0.3,
    },
    completeBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
    },
    editButton: {
      marginTop: 14,
      alignSelf: "flex-end",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    editButtonPressed: { opacity: 0.88 },
    editButtonText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: theme.colors.primary,
    },
    modalRootBlocking: {
      backgroundColor: theme.colors.background,
    },
    modalSheetBlocking: {
      flex: 1,
      flexDirection: "column",
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      backgroundColor: theme.colors.background,
    },
    blockingTitle: {
      fontFamily: F.display,
      fontSize: 28,
      lineHeight: 32,
      color: theme.colors.textPrimary,
      marginTop: 6,
    },
    blockingSubtitle: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      marginTop: 8,
      marginBottom: 4,
    },
    stepHint: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      marginTop: 4,
    },
    loadingWrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    modalRoot: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    modalSheet: {
      width: "100%",
      flexDirection: "column",
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      backgroundColor: theme.colors.background,
      paddingTop: 20,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
    },
    modalScroll: {
      flex: 1,
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 20,
    },
    modalHeaderCopy: { gap: 2 },
    modalEyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 1.2,
    },
    modalProgress: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 14,
    },
    closeButton: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
    },
    progressRow: {
      flexDirection: "row",
      gap: 5,
      paddingHorizontal: 20,
      marginTop: 12,
      marginBottom: 4,
    },
    progressSegment: {
      flex: 1,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    progressSegmentActive: { backgroundColor: theme.colors.primary },
    modalBody: {
      paddingHorizontal: 20,
      paddingTop: 22,
      paddingBottom: 22,
      gap: 0,
    },
    modalBodyBlocking: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 16,
      gap: 0,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 25,
      marginTop: 8,
      lineHeight: 29,
      letterSpacing: -0.9,
    },
    modalSubtitle: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 14,
      lineHeight: 20,
      marginTop: 8,
    },
    questions: { gap: 14, marginTop: 10 },
    addFocusButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "flex-start",
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.08)" : "rgba(71, 88, 240, 0.06)",
    },
    addFocusButtonPressed: { opacity: 0.7 },
    addFocusText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 13,
    },
    hubList: { gap: 6, marginTop: 18, marginBottom: 12 },
    hubItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 16,
      paddingVertical: 12,
      paddingHorizontal: 12,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surface,
    },
    hubItemPressed: {
      opacity: 0.9,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.07)" : theme.colors.surfaceMuted,
    },
    hubIcon: {
      width: 36,
      height: 36,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.10)" : "rgba(71, 88, 240, 0.08)",
    },
    hubItemCopy: { flex: 1, gap: 2 },
    hubItemTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 15,
      letterSpacing: -0.2,
    },
    hubItemSub: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12.5,
      lineHeight: 17,
    },
    questionSectionFlat: {
      gap: 8,
    },
    questionSection: {
      borderRadius: 18,
      padding: 14,
      gap: 10,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "rgba(18, 18, 18, 0.06)",
    },
    questionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    question: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 15,
      lineHeight: 20,
    },
    optionalTag: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 10,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.07)" : "rgba(18, 18, 18, 0.05)",
      overflow: "hidden",
    },
    questionHint: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
      lineHeight: 16,
      marginTop: -5,
    },
    choiceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    choiceList: { gap: 8 },
    choice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 42,
      borderRadius: 12,
      paddingHorizontal: 13,
      paddingVertical: 9,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    choiceRow: {
      alignSelf: "stretch",
      gap: 10,
      minHeight: 48,
      paddingHorizontal: 14,
    },
    choiceCompact: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 0,
      paddingVertical: 0,
      alignItems: "center",
      justifyContent: "center",
    },
    choiceCompactText: {
      textAlign: "center",
      fontSize: 14,
    },
    radioOuter: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: theme.colors.textMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    radioOuterSelected: { borderColor: theme.colors.primary },
    radioInner: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.primary,
    },
    choiceSelected: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.18)" : "rgba(71, 88, 240, 0.12)",
      borderColor: theme.colors.primary,
    },
    choicePressed: { opacity: 0.78 },
    choiceText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 13,
      flexShrink: 1,
    },
    choiceSelectedText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 13,
    },
    statRow: { flexDirection: "row", gap: 10 },
    statField: { flex: 1, gap: 6 },
    statLabel: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 11,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    field: {
      minHeight: 48,
      borderRadius: 15,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.colors.surfaceMuted,
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
    },
    fieldMultiline: { minHeight: 86 },
    fieldPlaceholder: { color: theme.colors.textMuted },
    errorTextInline: {
      color: theme.colors.error,
      fontFamily: F.semiBold,
      fontSize: 13,
      lineHeight: 18,
      paddingHorizontal: 20,
      paddingBottom: 8,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 13,
      lineHeight: 18,
      padding: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.errorSoft,
    },
    footerWrap: {
      flexShrink: 0,
      borderTopWidth: 1,
      borderTopColor: theme.mode === "dark" ? theme.colors.borderSoft : "rgba(18, 18, 18, 0.08)",
    },
    actions: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      flexShrink: 0,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: Platform.OS === "ios" ? 28 : 18,
    },
    backButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 8,
      minHeight: 48,
    },
    backButtonText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 14,
    },
    continueButton: {
      minHeight: 50,
      borderRadius: 16,
      paddingHorizontal: 17,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    continueButtonDisabled: { opacity: 0.75 },
    continueButtonText: {
      color: theme.colors.surface,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 14,
    },
  });
