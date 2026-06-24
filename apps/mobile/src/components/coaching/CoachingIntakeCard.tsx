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
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { Text } from "../LocalizedText";
import type { CoachingIntakeSubmission } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

type Choice = { label: string; value: string };

const GOALS: Choice[] = [
  { label: "Build muscle", value: "muscle" },
  { label: "Lose fat", value: "fat_loss" },
  { label: "Get stronger", value: "strength" },
  { label: "Feel healthier", value: "health" },
];

const TIMEFRAMES: Choice[] = [
  { label: "8–12 weeks", value: "8_12_weeks" },
  { label: "3–6 months", value: "3_6_months" },
  { label: "6+ months", value: "6_plus_months" },
  { label: "No deadline", value: "no_deadline" },
];

const EXPERIENCE: Choice[] = [
  { label: "New to training", value: "beginner" },
  { label: "Some experience", value: "intermediate" },
  { label: "Very experienced", value: "advanced" },
];

const DURATIONS: Choice[] = [
  { label: "30 min", value: "30" },
  { label: "45 min", value: "45" },
  { label: "60 min", value: "60" },
  { label: "75+ min", value: "75" },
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

const EQUIPMENT: Choice[] = [
  { label: "Full gym", value: "full_gym" },
  { label: "Home gym", value: "home_gym" },
  { label: "Dumbbells", value: "dumbbells" },
  { label: "Bodyweight", value: "bodyweight" },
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
  experienceLevel: string;
  trainingDays: string[];
  timePerSession: number | null;
  equipment: string[];
  nutritionSupport: string;
  foodRestrictions: string;
  injuries: string;
  extraNotes: string;
}

const EMPTY_FORM: IntakeForm = {
  primaryGoal: "",
  goalDetail: "",
  goalTimeframe: "",
  experienceLevel: "",
  trainingDays: [],
  timePerSession: null,
  equipment: [],
  nutritionSupport: "",
  foodRestrictions: "",
  injuries: "",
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

export function CoachingIntakeCard({
  clientId = null,
  coachName,
  completed,
  onSubmit,
  themeMode = "dark",
}: CoachingIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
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
      if (!form.experienceLevel || form.trainingDays.length === 0 || !form.timePerSession) {
        return "Choose your training experience, available days, and session length.";
      }
    }
    if (step === 2 && !form.nutritionSupport) {
      return "Let your coach know what kind of nutrition support you want.";
    }
    if (step === 3 && form.equipment.length === 0) {
      return "Choose the equipment you can reliably use.";
    }
    return null;
  };

  const continueFlow = async () => {
    const validationError = validateStep();
    if (validationError) {
      setError(validationError);
      return;
    }
    if (step < 3) {
      setStep((current) => current + 1);
      setError(null);
      return;
    }
    if (!form.timePerSession || isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        primary_goal: form.primaryGoal,
        goal_detail: form.goalDetail.trim(),
        goal_timeframe: form.goalTimeframe,
        experience_level: form.experienceLevel,
        training_days: form.trainingDays,
        time_per_session: form.timePerSession,
        equipment: form.equipment,
        nutrition_support: form.nutritionSupport,
        food_restrictions: form.foodRestrictions.trim() || undefined,
        injuries: form.injuries.trim() || undefined,
        extra_notes: form.extraNotes.trim() || undefined,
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
          <Text style={styles.question}>Which days can you reliably train?</Text>
          <ChoiceGrid
            choices={DAYS}
            multiselect
            onChange={(value) => updateForm("trainingDays", value as string[])}
            selected={form.trainingDays}
            styles={styles}
          />
          <Text style={styles.question}>How much time do you have per session?</Text>
          <ChoiceGrid
            choices={DURATIONS}
            onChange={(value) => updateForm("timePerSession", Number(value))}
            selected={form.timePerSession ? String(form.timePerSession) : ""}
            styles={styles}
          />
        </>
      );
    }
    if (step === 2) {
      return (
        <>
          <Text style={styles.question}>Do you want nutrition support too?</Text>
          <ChoiceGrid
            choices={NUTRITION}
            onChange={(value) => updateForm("nutritionSupport", value as string)}
            selected={form.nutritionSupport}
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
        </>
      );
    }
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
        <Field
          label="Any injuries, pain, or movements to work around?"
          multiline
          onChangeText={(value) => updateForm("injuries", value)}
          placeholder="Optional — sharing this helps your coach keep training safe and effective."
          styles={styles}
          value={form.injuries}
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
            {coachName} has your answers. Your workouts and nutrition plan usually arrive within 24–48 hours.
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
          <Text style={styles.intakeMeta}>4 quick sections · about 3 min</Text>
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
                <Text style={styles.modalProgress}>Step {step + 1} of 4</Text>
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
              {[0, 1, 2, 3].map((index) => (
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
              <View style={styles.stepIcon}>
                <Ionicons
                  color={theme.colors.surface}
                  name={
                    step === 0
                      ? "flag-outline"
                      : step === 1
                        ? "barbell-outline"
                        : step === 2
                          ? "nutrition-outline"
                          : "sparkles-outline"
                  }
                  size={22}
                />
              </View>
              <Text style={styles.modalTitle}>
                {step === 0
                  ? "Start with the destination."
                  : step === 1
                    ? "Make it fit real life."
                    : step === 2
                      ? "Decide how nutrition fits in."
                      : "Give your coach the full picture."}
              </Text>
              <Text style={styles.modalSubtitle}>
                {step === 0
                  ? "These answers give your coach a clear target to program toward."
                  : step === 1
                    ? "Consistency beats a perfect plan that doesn't fit your week."
                    : step === 2
                      ? "Your coach can include as much or as little nutrition structure as you want."
                      : "A few final details help your plan work from day one."}
              </Text>
              <View style={styles.questions}>{stepBody}</View>
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
            </ScrollView>

            <View style={styles.actions}>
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
                accessibilityLabel={step === 3 ? "Send coaching brief" : "Continue intake"}
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => void continueFlow()}
                style={[styles.continueButton, isSubmitting ? styles.continueButtonDisabled : null]}
              >
                {isSubmitting ? <ActivityIndicator color={theme.colors.surface} size="small" /> : null}
                <Text style={styles.continueButtonText}>
                  {isSubmitting ? "Sending..." : step === 3 ? "Send to coach" : "Continue"}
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
    stepIcon: {
      height: 44,
      width: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      marginBottom: 2,
      ...theme.shadows.primary,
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
