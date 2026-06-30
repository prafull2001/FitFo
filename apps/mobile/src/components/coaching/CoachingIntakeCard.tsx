import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { Text } from "../LocalizedText";
import type { CoachingIntakeSubmission } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

type Choice = { label: string; value: string };

const GOALS: Choice[] = [
  { label: "Build muscle", value: "build_muscle" },
  { label: "Lose fat, keep muscle", value: "lose_fat_keep_muscle" },
  { label: "Build muscle & lose fat (recomp)", value: "recomp" },
  { label: "Get stronger", value: "get_stronger" },
  { label: "Strength + size", value: "strength_and_size" },
  { label: "Athletic performance", value: "athletic_performance" },
  { label: "Bring up a weak point", value: "weak_point" },
  { label: "Limited time", value: "limited_time" },
];

const TIMEFRAMES: Choice[] = [
  { label: "8–12 weeks", value: "8_12_weeks" },
  { label: "3–6 months", value: "3_6_months" },
  { label: "6+ months", value: "6_plus_months" },
  { label: "No deadline", value: "no_deadline" },
];

const PROGRAM_COMMITMENT: Choice[] = [
  { label: "4 weeks", value: "four_weeks" },
  { label: "8 weeks", value: "eight_weeks" },
  { label: "10 weeks", value: "ten_weeks" },
  { label: "12 weeks", value: "twelve_weeks" },
  { label: "Ongoing", value: "ongoing_coaching" },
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
  { label: "10k steps only", value: "ten_k_steps_only" },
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
  themeMode?: ThemeMode;
}

interface IntakeForm {
  primaryGoal: string;
  goalDetail: string;
  goalTimeframe: string;
  programCommitment: string;
  experienceLevel: string;
  recentConsistency: string;
  intensityComfort: string;
  trainingDays: string[];
  daysPerWeek: string;
  sessionLength: string;
  equipment: string[];
  exercisesToAvoid: string[];
  height: string;
  currentWeight: string;
  age: string;
  sleep: string;
  stress: string;
  soreness: string;
  painFlags: string[];
  painNotes: string;
  weakPoints: string[];
  cardioPreference: string;
  currentSteps: string;
  nutritionSupport: string;
  nutritionPhase: string;
  trackingWillingness: string[];
  foodRestrictions: string;
  extraNotes: string;
}

const EMPTY_FORM: IntakeForm = {
  primaryGoal: "",
  goalDetail: "",
  goalTimeframe: "",
  programCommitment: "",
  experienceLevel: "",
  recentConsistency: "",
  intensityComfort: "",
  trainingDays: [],
  daysPerWeek: "",
  sessionLength: "",
  equipment: [],
  exercisesToAvoid: [],
  height: "",
  currentWeight: "",
  age: "",
  sleep: "",
  stress: "",
  soreness: "",
  painFlags: [],
  painNotes: "",
  weakPoints: [],
  cardioPreference: "",
  currentSteps: "",
  nutritionSupport: "",
  nutritionPhase: "",
  trackingWillingness: [],
  foodRestrictions: "",
  extraNotes: "",
};

function labelFor(choices: Choice[], value: string): string {
  return choices.find((choice) => choice.value === value)?.label ?? value;
}

function ChoiceGrid({
  choices,
  multiselect = false,
  onChange,
  selected,
  styles,
}: {
  choices: Choice[];
  multiselect?: boolean;
  onChange: (value: string | string[]) => void;
  selected: string | string[];
  styles: ReturnType<typeof createStyles>;
}) {
  const selectedValues = Array.isArray(selected) ? selected : [selected];

  return (
    <View style={styles.choiceGrid}>
      {choices.map((choice) => {
        const isSelected = selectedValues.includes(choice.value);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            key={choice.value}
            onPress={() => {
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
              isSelected ? styles.choiceSelected : null,
              pressed ? styles.choicePressed : null,
            ]}
          >
            {isSelected ? (
              <Ionicons color={styles.choiceSelectedText.color} name="checkmark" size={14} />
            ) : null}
            <Text style={[styles.choiceText, isSelected ? styles.choiceSelectedText : null]}>
              {choice.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Field({
  label,
  multiline = false,
  onChangeText,
  placeholder,
  styles,
  value,
}: {
  label: string;
  multiline?: boolean;
  onChangeText: (text: string) => void;
  placeholder: string;
  styles: ReturnType<typeof createStyles>;
  value: string;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        multiline={multiline}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={styles.fieldPlaceholder.color}
        style={[styles.field, multiline ? styles.fieldMultiline : null]}
        textAlignVertical={multiline ? "top" : "center"}
        value={value}
      />
    </View>
  );
}

const SESSION_TO_MINUTES: Record<string, number> = {
  under_45: 30,
  fortyfive_to_60: 55,
  sixty_to_75: 70,
  seventyfive_to_90: 85,
};

export function CoachingIntakeCard({
  clientId = null,
  coachName,
  completed,
  onSubmit,
  themeMode = "dark",
}: CoachingIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<IntakeForm>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [locallyCompleted, setLocallyCompleted] = useState(false);

  const completionKey = clientId ? `fitfo.coaching-intake-complete:${clientId}` : null;

  useEffect(() => {
    let active = true;
    setLocallyCompleted(false);
    if (!completionKey) {
      return () => {
        active = false;
      };
    }
    void AsyncStorage.getItem(completionKey).then((value) => {
      if (active && value === "true") {
        setLocallyCompleted(true);
      }
    });
    return () => {
      active = false;
    };
  }, [completionKey]);

  const updateForm = <Key extends keyof IntakeForm>(key: Key, value: IntakeForm[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const close = () => {
    if (!isSubmitting) {
      setIsOpen(false);
    }
  };

  const validateStep = (): string | null => {
    if (step === 0) {
      if (!form.primaryGoal || !form.goalDetail.trim() || !form.goalTimeframe) {
        return "Tell us your goal, what success looks like, and your timeframe.";
      }
    }
    if (step === 1) {
      if (!form.experienceLevel) {
        return "Choose your training experience level.";
      }
    }
    if (step === 2) {
      if (form.trainingDays.length === 0 || !form.sessionLength) {
        return "Choose your available days and session length.";
      }
    }
    if (step === 3) {
      if (form.equipment.length === 0) {
        return "Choose the equipment you can reliably use.";
      }
    }
    if (step === 5) {
      if (!form.nutritionSupport) {
        return "Let your coach know what kind of nutrition support you want.";
      }
    }
    return null;
  };

  const continueFlow = async () => {
    const validationError = validateStep();
    if (validationError) {
      setError(validationError);
      return;
    }
    if (step < 5) {
      setStep((current) => current + 1);
      setError(null);
      return;
    }
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const minutes = SESSION_TO_MINUTES[form.sessionLength] ?? 60;
      const painFlags = form.painFlags.filter((f) => f !== "none");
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
        goal_detail: form.goalDetail.trim(),
        goal_timeframe: form.goalTimeframe,
        experience_level: form.experienceLevel,
        training_days: form.trainingDays,
        time_per_session: minutes,
        equipment: form.equipment,
        nutrition_support: form.nutritionSupport,
        food_restrictions: form.foodRestrictions.trim() || undefined,
        injuries: form.painNotes.trim() || undefined,
        extra_notes: form.extraNotes.trim() || undefined,
        extra: {
          program_commitment: form.programCommitment || undefined,
          recent_consistency: form.recentConsistency || undefined,
          intensity_comfort: form.intensityComfort || undefined,
          days_per_week: form.daysPerWeek || undefined,
          session_length: form.sessionLength || undefined,
          avoid_exercises: form.exercisesToAvoid.length ? form.exercisesToAvoid : undefined,
          pain_flags: painFlags.length ? painFlags : undefined,
          pain_notes: form.painNotes.trim() || undefined,
          recovery,
          body_data: bodyData,
          weak_points: form.weakPoints.length ? form.weakPoints : undefined,
          cardio_preference: form.cardioPreference || undefined,
          current_steps: form.currentSteps || undefined,
          nutrition_phase: form.nutritionPhase || undefined,
          tracking_willingness: form.trackingWillingness.length ? form.trackingWillingness : undefined,
        },
      });
      setLocallyCompleted(true);
      if (completionKey) {
        void AsyncStorage.setItem(completionKey, "true");
      }
      setIsOpen(false);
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

  const hasPainSelection = form.painFlags.some((f) => f !== "none");

  const stepBody = (() => {
    if (step === 0) {
      return (
        <>
          <Text style={styles.question}>What would you like to work toward?</Text>
          <ChoiceGrid
            choices={GOALS}
            onChange={(value) => updateForm("primaryGoal", value as string)}
            selected={form.primaryGoal}
            styles={styles}
          />
          <Field
            label="What would success look like for you?"
            multiline
            onChangeText={(value) => updateForm("goalDetail", value)}
            placeholder="For example: feel confident in the gym, lose 20 lb, or hit a 225 lb bench."
            styles={styles}
            value={form.goalDetail}
          />
          <Text style={styles.question}>What&apos;s your timeframe?</Text>
          <ChoiceGrid
            choices={TIMEFRAMES}
            onChange={(value) => updateForm("goalTimeframe", value as string)}
            selected={form.goalTimeframe}
            styles={styles}
          />
          <Text style={styles.question}>How long do you want to commit to a program?</Text>
          <ChoiceGrid
            choices={PROGRAM_COMMITMENT}
            onChange={(value) => updateForm("programCommitment", value as string)}
            selected={form.programCommitment}
            styles={styles}
          />
        </>
      );
    }
    if (step === 1) {
      return (
        <>
          <Text style={styles.question}>How would you describe your training experience?</Text>
          <ChoiceGrid
            choices={EXPERIENCE}
            onChange={(value) => updateForm("experienceLevel", value as string)}
            selected={form.experienceLevel}
            styles={styles}
          />
          <Text style={styles.question}>How often have you been training recently?</Text>
          <ChoiceGrid
            choices={RECENT_CONSISTENCY}
            onChange={(value) => updateForm("recentConsistency", value as string)}
            selected={form.recentConsistency}
            styles={styles}
          />
          <Text style={styles.question}>How comfortable are you pushing to failure?</Text>
          <ChoiceGrid
            choices={INTENSITY_COMFORT}
            onChange={(value) => updateForm("intensityComfort", value as string)}
            selected={form.intensityComfort}
            styles={styles}
          />
        </>
      );
    }
    if (step === 2) {
      return (
        <>
          <Text style={styles.question}>Which days can you reliably train?</Text>
          <ChoiceGrid
            choices={DAYS}
            multiselect
            onChange={(value) => updateForm("trainingDays", value as string[])}
            selected={form.trainingDays}
            styles={styles}
          />
          <Text style={styles.question}>How many days per week?</Text>
          <ChoiceGrid
            choices={DAYS_PER_WEEK}
            onChange={(value) => updateForm("daysPerWeek", value as string)}
            selected={form.daysPerWeek}
            styles={styles}
          />
          <Text style={styles.question}>How much time do you have per session?</Text>
          <ChoiceGrid
            choices={SESSION_LENGTH}
            onChange={(value) => updateForm("sessionLength", value as string)}
            selected={form.sessionLength}
            styles={styles}
          />
        </>
      );
    }
    if (step === 3) {
      return (
        <>
          <Text style={styles.question}>What equipment can you use consistently?</Text>
          <ChoiceGrid
            choices={EQUIPMENT}
            multiselect
            onChange={(value) => updateForm("equipment", value as string[])}
            selected={form.equipment}
            styles={styles}
          />
          <Text style={styles.question}>Any exercises you want to avoid?</Text>
          <ChoiceGrid
            choices={EXERCISES_TO_AVOID}
            multiselect
            onChange={(value) => updateForm("exercisesToAvoid", value as string[])}
            selected={form.exercisesToAvoid}
            styles={styles}
          />
        </>
      );
    }
    if (step === 4) {
      return (
        <>
          <Field
            label="Height (inches)"
            onChangeText={(value) => updateForm("height", value)}
            placeholder="Optional — e.g. 70"
            styles={styles}
            value={form.height}
          />
          <Field
            label="Current weight (lbs)"
            onChangeText={(value) => updateForm("currentWeight", value)}
            placeholder="Optional — e.g. 185"
            styles={styles}
            value={form.currentWeight}
          />
          <Field
            label="Age"
            onChangeText={(value) => updateForm("age", value)}
            placeholder="Optional — e.g. 28"
            styles={styles}
            value={form.age}
          />
          <Text style={styles.question}>How much sleep do you get?</Text>
          <ChoiceGrid
            choices={SLEEP}
            onChange={(value) => updateForm("sleep", value as string)}
            selected={form.sleep}
            styles={styles}
          />
          <Text style={styles.question}>What&apos;s your current stress level?</Text>
          <ChoiceGrid
            choices={STRESS}
            onChange={(value) => updateForm("stress", value as string)}
            selected={form.stress}
            styles={styles}
          />
          <Text style={styles.question}>How do you handle soreness?</Text>
          <ChoiceGrid
            choices={SORENESS}
            onChange={(value) => updateForm("soreness", value as string)}
            selected={form.soreness}
            styles={styles}
          />
          <Text style={styles.question}>Any pain or joint issues?</Text>
          <ChoiceGrid
            choices={PAIN_FLAGS}
            multiselect
            onChange={(value) => updateForm("painFlags", value as string[])}
            selected={form.painFlags}
            styles={styles}
          />
          {hasPainSelection ? (
            <Field
              label="Tell us more about the pain or injury"
              multiline
              onChangeText={(value) => updateForm("painNotes", value)}
              placeholder="Optional — describe the issue, when it started, or movements that aggravate it."
              styles={styles}
              value={form.painNotes}
            />
          ) : null}
        </>
      );
    }
    return (
      <>
        <Text style={styles.question}>Any weak points you want to bring up?</Text>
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
        <Text style={styles.question}>What&apos;s your cardio preference?</Text>
        <ChoiceGrid
          choices={CARDIO_PREFERENCE}
          onChange={(value) => updateForm("cardioPreference", value as string)}
          selected={form.cardioPreference}
          styles={styles}
        />
        <Text style={styles.question}>How many steps do you get per day?</Text>
        <ChoiceGrid
          choices={CURRENT_STEPS}
          onChange={(value) => updateForm("currentSteps", value as string)}
          selected={form.currentSteps}
          styles={styles}
        />
        <Text style={styles.question}>Do you want nutrition support too?</Text>
        <ChoiceGrid
          choices={NUTRITION}
          onChange={(value) => updateForm("nutritionSupport", value as string)}
          selected={form.nutritionSupport}
          styles={styles}
        />
        <Text style={styles.question}>What phase are you in?</Text>
        <ChoiceGrid
          choices={NUTRITION_PHASE}
          onChange={(value) => updateForm("nutritionPhase", value as string)}
          selected={form.nutritionPhase}
          styles={styles}
        />
        <Text style={styles.question}>What are you willing to track?</Text>
        <ChoiceGrid
          choices={TRACKING_WILLINGNESS}
          multiselect
          onChange={(value) => updateForm("trackingWillingness", value as string[])}
          selected={form.trackingWillingness}
          styles={styles}
        />
        <Field
          label="Allergies, restrictions, or foods you avoid"
          multiline
          onChangeText={(value) => updateForm("foodRestrictions", value)}
          placeholder="Optional — e.g. vegetarian, lactose intolerant, no seafood."
          styles={styles}
          value={form.foodRestrictions}
        />
        <Field
          label="Anything else your coach should know?"
          multiline
          onChangeText={(value) => updateForm("extraNotes", value)}
          placeholder="Schedule constraints, preferences, past plans, or anything else."
          styles={styles}
          value={form.extraNotes}
        />
      </>
    );
  })();

  if (completed || locallyCompleted) {
    return (
      <LinearGradient
        colors={
          theme.mode === "dark"
            ? ["rgba(255, 111, 34, 0.20)", "rgba(255, 111, 34, 0.05)"]
            : ["rgba(71, 88, 240, 0.14)", "rgba(71, 88, 240, 0.04)"]
        }
        style={styles.completeCard}
      >
        <View style={styles.completeIcon}>
          <Ionicons color={theme.colors.surface} name="checkmark" size={21} />
        </View>
        <View style={styles.completeCopy}>
          <Text style={styles.cardEyebrow}>BRIEF RECEIVED</Text>
          <Text style={styles.completeTitle}>Your plan is being prepared</Text>
            <Text style={styles.completeBody}>
            {coachName} has your answers. Your coach will review your program and send it when it&apos;s ready.
          </Text>
        </View>
      </LinearGradient>
    );
  }

  return (
    <>
      <Pressable
        accessibilityLabel="Start your coaching intake"
        accessibilityRole="button"
        onPress={() => setIsOpen(true)}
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
          Your goals, schedule, nutrition support, and the details that make your plan yours.
        </Text>
        <View style={styles.intakeFooter}>
          <Text style={styles.intakeMeta}>6 quick sections · about 5 min</Text>
          <View style={styles.startButton}>
            <Text style={styles.startButtonText}>Start brief</Text>
            <Ionicons color={theme.colors.surface} name="arrow-forward" size={16} />
          </View>
        </View>
      </Pressable>

      <Modal animationType="slide" transparent visible={isOpen} onRequestClose={close}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalRoot}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text style={styles.modalEyebrow}>COACHING BRIEF</Text>
                <Text style={styles.modalProgress}>Step {step + 1} of 6</Text>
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
            <View style={styles.progressRow}>
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <View
                  key={index}
                  style={[styles.progressSegment, index <= step ? styles.progressSegmentActive : null]}
                />
              ))}
            </View>

            <ScrollView
              contentContainerStyle={styles.modalBody}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.modalTitle}>
                {step === 0
                  ? "Start with the destination."
                  : step === 1
                    ? "Your training background."
                    : step === 2
                      ? "Make it fit real life."
                      : step === 3
                        ? "Equipment & exercises."
                        : step === 4
                          ? "Body & recovery."
                          : "Personalize your plan."}
              </Text>
              <Text style={styles.modalSubtitle}>
                {step === 0
                  ? "These answers give your coach a clear target to program toward."
                  : step === 1
                    ? "Help your coach understand where you're starting from."
                    : step === 2
                      ? "Consistency beats a perfect plan that doesn't fit your week."
                      : step === 3
                        ? "Your coach will build around what you actually have access to."
                        : step === 4
                          ? "Recovery details help your coach dial in volume and intensity."
                          : "A few final details help your plan work from day one."}
              </Text>
              <View style={styles.questions}>{stepBody}</View>
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
            </ScrollView>

            <View
              style={[
                styles.actions,
                Platform.OS === "android"
                  ? { paddingBottom: 18 + insets.bottom }
                  : null,
              ]}
            >
              {step > 0 ? (
                <Pressable
                  accessibilityLabel="Previous intake step"
                  accessibilityRole="button"
                  disabled={isSubmitting}
                  onPress={() => {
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
                accessibilityLabel={step === 5 ? "Send coaching brief" : "Continue intake"}
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => void continueFlow()}
                style={[styles.continueButton, isSubmitting ? styles.continueButtonDisabled : null]}
              >
                {isSubmitting ? <ActivityIndicator color={theme.colors.surface} size="small" /> : null}
                <Text style={styles.continueButtonText}>
                  {isSubmitting ? "Sending..." : step === 5 ? "Send to coach" : "Continue"}
                </Text>
                {!isSubmitting ? (
                  <Ionicons color={theme.colors.surface} name="arrow-forward" size={17} />
                ) : null}
              </Pressable>
            </View>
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
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
      lineHeight: 17,
    },
    modalRoot: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    modalSheet: {
      maxHeight: "92%",
      minHeight: "74%",
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      backgroundColor: theme.colors.background,
      paddingTop: 20,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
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
      marginTop: 16,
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
      gap: 10,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 25,
      lineHeight: 29,
      letterSpacing: -0.9,
    },
    modalSubtitle: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 14,
      lineHeight: 20,
    },
    questions: { gap: 18, marginTop: 10 },
    question: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 15,
      lineHeight: 20,
      marginBottom: -8,
    },
    choiceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    choice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minHeight: 38,
      borderRadius: 13,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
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
    },
    choiceSelectedText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 13,
    },
    fieldGroup: { gap: 7 },
    fieldLabel: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 15,
      lineHeight: 20,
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
    actions: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      borderTopWidth: 1,
      borderTopColor: theme.mode === "dark" ? theme.colors.borderSoft : "rgba(18, 18, 18, 0.08)",
      paddingHorizontal: 20,
      paddingTop: 14,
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
