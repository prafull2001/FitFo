import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { useScreenInsets } from "../../lib/appInsets";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";
import {
  MEAL_FREQUENCY_LABELS,
  NUTRIENT_TIMING_LABELS,
  PROGRAM_BUILDING_LINE,
  buildTargets,
  previewDaysFor,
  resolveQuizPreview,
  type MealFrequency,
  type NutrientTiming,
  type ProgramChoice,
  type QuizAnswers,
  type QuizEquipment,
  type QuizExperience,
  type QuizSex,
} from "../../lib/lowTierQuiz";

type Step = "program" | "training" | "nutrition" | "body" | "result";

const GOAL_OPTIONS: { key: string; label: string }[] = [
  { key: "lose_fat", label: "Lose fat" },
  { key: "build_muscle", label: "Build muscle" },
  { key: "recomp", label: "Recomp" },
  { key: "get_fit", label: "Get fit" },
];
const EQUIPMENT_OPTIONS: { key: QuizEquipment; label: string }[] = [
  { key: "full_gym", label: "Commercial gym" },
  { key: "home_gym", label: "Home gym" },
];
const DAY_OPTIONS = ["3", "4", "5", "6"];
const MINUTE_OPTIONS = ["45", "60", "75"];
const EXPERIENCE_OPTIONS: { key: QuizExperience; label: string }[] = [
  { key: "new", label: "Under 1 year" },
  { key: "intermediate", label: "1–3 years" },
  { key: "advanced", label: "3+ years" },
];
const SEX_OPTIONS: { key: QuizSex; label: string }[] = [
  { key: "male", label: "Male" },
  { key: "female", label: "Female" },
];
const ACTIVITY_OPTIONS: { key: string; label: string }[] = [
  { key: "sedentary", label: "Desk, under 5k steps" },
  { key: "light", label: "5–8k steps" },
  { key: "moderate", label: "8–12k, on my feet" },
  { key: "high", label: "12k+, physical job" },
];
const PACE_OPTIONS: { key: string; label: string }[] = [
  { key: "steady", label: "Steady" },
  { key: "standard", label: "Standard" },
  { key: "aggressive", label: "Aggressive" },
];
const MEAL_FREQUENCY_OPTIONS: { key: MealFrequency; label: string }[] = (
  ["2", "3", "4", "5_plus"] as MealFrequency[]
).map((key) => ({ key, label: MEAL_FREQUENCY_LABELS[key] }));
const NUTRIENT_TIMING_OPTIONS: { key: NutrientTiming; label: string }[] = (
  ["around_training", "even", "later_day", "no_pref"] as NutrientTiming[]
).map((key) => ({ key, label: NUTRIENT_TIMING_LABELS[key] }));

export interface LowTierQuizProps {
  /** Community name shown in the welcome banner (e.g. "The Community"). */
  communityName?: string | null;
  /** Coach copy label (e.g. "Jacob & Nuno") used in custom-build copy. */
  coachLabel: string;
  /**
   * Whether to offer the coaches' standard programs (Jacob 6-day PPL, Nuno
   * 4-day upper/lower). Only "The Community" (Jacob & Nuno) has these today;
   * other communities see only the custom build.
   */
  showStandardPrograms: boolean;
  onSubmit: (answers: QuizAnswers) => Promise<void>;
  onCompleted?: () => void;
  themeMode?: ThemeMode;
}

export function LowTierQuiz({
  communityName,
  coachLabel,
  showStandardPrograms,
  onSubmit,
  onCompleted,
  themeMode = "dark",
}: LowTierQuizProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useScreenInsets();

  const [step, setStep] = useState<Step>("program");
  const [program, setProgram] = useState<ProgramChoice | null>(null);
  const [equipment, setEquipment] = useState<QuizEquipment>("full_gym");
  const [days, setDays] = useState("4");
  const [minutes, setMinutes] = useState("60");
  const [experience, setExperience] = useState<QuizExperience>("intermediate");
  const [goal, setGoal] = useState("lose_fat");
  const [sex, setSex] = useState<QuizSex>("male");
  const [activity, setActivity] = useState("moderate");
  const [pace, setPace] = useState("standard");
  const [age, setAge] = useState("28");
  const [heightIn, setHeightIn] = useState("70");
  const [weightLb, setWeightLb] = useState("178");
  const [mealFrequency, setMealFrequency] = useState<MealFrequency>("3");
  const [nutrientTiming, setNutrientTiming] = useState<NutrientTiming>("no_pref");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answers = useMemo<QuizAnswers>(
    () => ({
      program: program ?? "custom",
      equipment,
      days: parseInt(days, 10) || 4,
      minutes: parseInt(minutes, 10) || 60,
      experience,
      goal,
      sex,
      activity,
      pace,
      age: parseInt(age, 10) || 28,
      heightIn: parseInt(heightIn, 10) || 70,
      weightLb: parseFloat(weightLb) || 178,
      mealFrequency,
      nutrientTiming,
    }),
    [
      program,
      equipment,
      days,
      minutes,
      experience,
      goal,
      sex,
      activity,
      pace,
      age,
      heightIn,
      weightLb,
      mealFrequency,
      nutrientTiming,
    ],
  );

  const result = useMemo(() => resolveQuizPreview(answers, coachLabel), [answers, coachLabel]);

  const stepOrder = useMemo<Step[]>(
    () => [
      "program",
      ...(program === "custom" ? (["training"] as Step[]) : []),
      "nutrition",
      "body",
      "result",
    ],
    [program],
  );
  const stepIndex = Math.max(0, stepOrder.indexOf(step));

  const goBack = () => {
    hapticLightTap();
    setStep(stepOrder[Math.max(0, stepIndex - 1)]);
  };

  const pickProgram = (choice: ProgramChoice) => {
    hapticLightTap();
    setProgram(choice);
    setStep(choice === "custom" ? "training" : "nutrition");
  };

  const bodyPreview = useMemo(
    () =>
      buildTargets({
        sex,
        age: parseInt(age, 10) || 28,
        heightIn: parseInt(heightIn, 10) || 70,
        weightLb: parseFloat(weightLb) || 178,
        activity,
        daysPerWeek: previewDaysFor(answers),
        goal,
        pace,
      }),
    [sex, age, heightIn, weightLb, activity, goal, pace, answers],
  );

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(answers);
      onCompleted?.();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "We couldn't send your setup. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const newLifterCapped = experience === "new" && days === "6";

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 32 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {communityName ? (
          <View style={styles.welcomeBanner}>
            <Text style={styles.welcomeText}>Welcome to {communityName}</Text>
          </View>
        ) : null}

        <View style={styles.progressRow}>
          {stepIndex > 0 && step !== "result" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={goBack}
              style={({ pressed }) => [styles.backBtn, pressed ? styles.pressed : null]}
            >
              <Ionicons name="chevron-back" size={18} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
          <View style={styles.dotsRow}>
            {stepOrder.map((s, i) => (
              <View
                key={s}
                style={[styles.dot, { backgroundColor: i <= stepIndex ? theme.colors.primary : theme.colors.track }]}
              />
            ))}
          </View>
        </View>

        {step === "program" ? (
          <>
            <Header
              styles={styles}
              theme={theme}
              eyebrow="Set up your plan"
              title="Whose program are you running?"
              sub={
                showStandardPrograms
                  ? `Have ${coachLabel} build one around you, or take a head start on a program they already wrote.`
                  : `Answer a few questions and ${coachLabel} build your program around you.`
              }
            />
            <ProgramCard
              styles={styles}
              theme={theme}
              selected={program === "custom"}
              title="Built for me"
              sub={`Answer a few questions and ${coachLabel} write your program around your schedule, equipment and level.`}
              onPress={() => pickProgram("custom")}
            />
            {showStandardPrograms ? (
              <>
                <ProgramCard
                  styles={styles}
                  theme={theme}
                  selected={program === "jacob"}
                  title="Jacob's standard program"
                  sub="Start today on his 6-day push / pull / legs. Your check-ins drive the weekly rewrite from day one."
                  onPress={() => pickProgram("jacob")}
                />
                <ProgramCard
                  styles={styles}
                  theme={theme}
                  selected={program === "nuno"}
                  title="Nuno's standard program"
                  sub="Start today on his 4-day upper / lower. Rewritten every week off what you actually log."
                  onPress={() => pickProgram("nuno")}
                />
              </>
            ) : null}
          </>
        ) : null}

        {step === "training" ? (
          <>
            <Header
              styles={styles}
              theme={theme}
              eyebrow="Your program"
              title="Your training setup"
              sub={`${coachLabel} build the split from this, the way they do for every client.`}
            />
            <Field styles={styles} label="Where will you train?">
              <Chips
                styles={styles}
                theme={theme}
                options={EQUIPMENT_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={equipment}
                onChange={(v) => setEquipment(v as QuizEquipment)}
              />
            </Field>
            <Field styles={styles} label="Days a week you can realistically train">
              <Chips
                styles={styles}
                theme={theme}
                options={DAY_OPTIONS.map((d) => ({ key: d, label: d }))}
                value={days}
                onChange={setDays}
              />
            </Field>
            <Field styles={styles} label="Minutes per session">
              <Chips
                styles={styles}
                theme={theme}
                options={MINUTE_OPTIONS.map((m) => ({ key: m, label: m }))}
                value={minutes}
                onChange={setMinutes}
              />
            </Field>
            <Field styles={styles} label="How long have you trained consistently?">
              <Chips
                styles={styles}
                theme={theme}
                options={EXPERIENCE_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={experience}
                onChange={(v) => setExperience(v as QuizExperience)}
              />
            </Field>
            {newLifterCapped ? (
              <Text style={styles.capNote}>
                {coachLabel} cap new lifters at 5 days. Recovery is where you grow, so they&apos;ll build the 5-day.
              </Text>
            ) : null}
            <PrimaryButton styles={styles} theme={theme} label="Continue" onPress={() => setStep("nutrition")} />
          </>
        ) : null}

        {step === "nutrition" ? (
          <>
            <Header
              styles={styles}
              theme={theme}
              eyebrow="Nutrition"
              title="Your nutrition setup"
              sub={`This is what ${coachLabel} set your calories and protein from.`}
            />
            <Field styles={styles} label="#1 result you want in 12 weeks">
              <Chips
                styles={styles}
                theme={theme}
                stacked
                options={GOAL_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={goal}
                onChange={setGoal}
              />
            </Field>
            <Field styles={styles} label="Sex (for calorie math)">
              <Chips
                styles={styles}
                theme={theme}
                options={SEX_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={sex}
                onChange={(v) => setSex(v as QuizSex)}
              />
            </Field>
            <Field styles={styles} label="Outside the gym, how active is your day?">
              <Chips
                styles={styles}
                theme={theme}
                stacked
                options={ACTIVITY_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={activity}
                onChange={setActivity}
              />
            </Field>
            <Field styles={styles} label="How aggressive should the plan be?">
              <Chips
                styles={styles}
                theme={theme}
                options={PACE_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={pace}
                onChange={setPace}
              />
            </Field>
            <Field styles={styles} label="How many meals a day do you prefer?">
              <Chips
                styles={styles}
                theme={theme}
                options={MEAL_FREQUENCY_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={mealFrequency}
                onChange={(v) => setMealFrequency(v as MealFrequency)}
              />
            </Field>
            <Field styles={styles} label="When do you want most of your food?">
              <Chips
                styles={styles}
                theme={theme}
                stacked
                options={NUTRIENT_TIMING_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
                value={nutrientTiming}
                onChange={(v) => setNutrientTiming(v as NutrientTiming)}
              />
            </Field>
            <PrimaryButton styles={styles} theme={theme} label="Continue" onPress={() => setStep("body")} />
          </>
        ) : null}

        {step === "body" ? (
          <>
            <Header
              styles={styles}
              theme={theme}
              eyebrow="Nutrition"
              title="Calorie math"
              sub="Three numbers and your targets are set."
            />
            <View style={styles.numberRow}>
              <NumberField styles={styles} theme={theme} label="Age" value={age} onChange={setAge} />
              <NumberField styles={styles} theme={theme} label="Height (in)" value={heightIn} onChange={setHeightIn} />
              <NumberField styles={styles} theme={theme} label="Weight (lb)" value={weightLb} onChange={setWeightLb} />
            </View>
            <View style={styles.previewCard}>
              <Text style={styles.previewEyebrow}>Your numbers so far</Text>
              <Text style={styles.previewBody}>
                You&apos;re looking at about{" "}
                <Text style={styles.previewStrong}>{bodyPreview.kcal.toLocaleString()} calories</Text> and{" "}
                <Text style={styles.previewStrong}>{bodyPreview.protein}g protein</Text> a day. That is what your
                training and your food get measured against from here.
              </Text>
            </View>
            <PrimaryButton styles={styles} theme={theme} label="Build my plan" onPress={() => setStep("result")} />
          </>
        ) : null}

        {step === "result" ? (
          <>
            <View style={styles.resultHead}>
              <View style={styles.checkCircle}>
                <Ionicons name="checkmark" size={26} color="#08130E" />
              </View>
              <Text style={styles.resultTitle}>{result.programName}</Text>
              <Text style={styles.resultSub}>
                {result.splitLabel} · {result.preferredDays} days a week
              </Text>
            </View>
            <View style={styles.statsRow}>
              <StatCard styles={styles} label="Calories" value={result.targets.kcal.toLocaleString()} />
              <StatCard styles={styles} label="Protein" value={`${result.targets.protein}g`} />
              <StatCard
                styles={styles}
                label="Weekly rate"
                value={`${result.targets.weeklyPct > 0 ? "+" : ""}${result.targets.weeklyPct}%`}
              />
            </View>
            <View style={styles.pendingCard}>
              <Text style={styles.pendingText}>{PROGRAM_BUILDING_LINE}</Text>
            </View>
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
            <PrimaryButton
              styles={styles}
              theme={theme}
              label={submitting ? "" : "Open my app"}
              onPress={submit}
              disabled={submitting}
            >
              {submitting ? <ActivityIndicator color="#1A0A02" /> : null}
            </PrimaryButton>
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Header({
  styles,
  theme,
  eyebrow,
  title,
  sub,
}: {
  styles: Styles;
  theme: ReturnType<typeof getTheme>;
  eyebrow: string;
  title: string;
  sub: string;
}) {
  return (
    <View style={styles.header}>
      <Text style={[styles.eyebrow, { color: theme.colors.primary }]}>{eyebrow.toUpperCase()}</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.sub}>{sub}</Text>
    </View>
  );
}

function Field({ styles, label, children }: { styles: Styles; label: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
    </View>
  );
}

function Chips({
  styles,
  theme,
  options,
  value,
  onChange,
  stacked = false,
}: {
  styles: Styles;
  theme: ReturnType<typeof getTheme>;
  options: { key: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  stacked?: boolean;
}) {
  return (
    <View style={stacked ? styles.chipsGrid : styles.chipsRow}>
      {options.map((option) => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              hapticLightTap();
              onChange(option.key);
            }}
            style={[
              stacked ? styles.chipStacked : styles.chip,
              {
                backgroundColor: active ? "rgba(255,111,34,0.16)" : theme.colors.surfaceMuted,
                borderColor: active ? "rgba(255,111,34,0.5)" : theme.colors.borderSoft,
              },
            ]}
          >
            <Text style={[styles.chipText, { color: active ? theme.colors.primaryBright : theme.colors.textSecondary }]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ProgramCard({
  styles,
  theme,
  selected,
  title,
  sub,
  onPress,
}: {
  styles: Styles;
  theme: ReturnType<typeof getTheme>;
  selected: boolean;
  title: string;
  sub: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.programCard,
        {
          backgroundColor: selected ? "rgba(255,111,34,0.12)" : theme.colors.surface,
          borderColor: selected ? "rgba(255,111,34,0.5)" : theme.colors.borderSoft,
        },
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.programCardText}>
        <Text style={styles.programCardTitle}>{title}</Text>
        <Text style={styles.programCardSub}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
    </Pressable>
  );
}

function NumberField({
  styles,
  theme,
  label,
  value,
  onChange,
}: {
  styles: Styles;
  theme: ReturnType<typeof getTheme>;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={styles.numberField}>
      <Text style={styles.numberLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={(text) => onChange(text.replace(/[^0-9.]/g, ""))}
        keyboardType="decimal-pad"
        style={styles.numberInput}
        placeholderTextColor={theme.colors.textMuted}
      />
    </View>
  );
}

function StatCard({ styles, label, value }: { styles: Styles; label: string; value: string }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function PrimaryButton({
  styles,
  theme,
  label,
  onPress,
  disabled = false,
  children,
}: {
  styles: Styles;
  theme: ReturnType<typeof getTheme>;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryBtn,
        { backgroundColor: theme.colors.primary },
        pressed && !disabled ? styles.pressed : null,
        disabled ? styles.primaryBtnDisabled : null,
      ]}
    >
      {children ?? <Text style={styles.primaryBtnText}>{label}</Text>}
    </Pressable>
  );
}

type Styles = ReturnType<typeof createStyles>;

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: theme.colors.background },
    content: { paddingHorizontal: 16, gap: 16 },
    welcomeBanner: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
      backgroundColor: "rgba(255,111,34,0.10)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,111,34,0.35)",
    },
    welcomeText: { fontFamily: F.bold, fontSize: 12, color: theme.colors.primaryBright },
    progressRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    backBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceStrong,
    },
    dotsRow: { flexDirection: "row", gap: 6 },
    dot: { height: 6, width: 24, borderRadius: 3 },
    header: { gap: 4 },
    eyebrow: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.3 },
    title: { fontFamily: F.bold, fontSize: 22, lineHeight: 28, color: theme.colors.textPrimary },
    sub: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, color: theme.colors.textMuted },
    programCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      padding: 16,
      borderWidth: StyleSheet.hairlineWidth,
    },
    programCardText: { flex: 1, gap: 3 },
    programCardTitle: { fontFamily: F.bold, fontSize: 16, color: theme.colors.textPrimary },
    programCardSub: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, color: theme.colors.textMuted },
    field: { gap: 8 },
    fieldLabel: { fontFamily: F.bold, fontSize: 13, color: theme.colors.textPrimary },
    chipsRow: { flexDirection: "row", gap: 8 },
    chipsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      flex: 1,
      borderRadius: 12,
      paddingVertical: 11,
      paddingHorizontal: 8,
      alignItems: "center",
      borderWidth: StyleSheet.hairlineWidth,
    },
    chipStacked: {
      width: "48%",
      flexGrow: 1,
      borderRadius: 12,
      paddingVertical: 11,
      paddingHorizontal: 8,
      alignItems: "center",
      borderWidth: StyleSheet.hairlineWidth,
    },
    chipText: { fontFamily: F.bold, fontSize: 12, textAlign: "center" },
    capNote: { fontFamily: F.medium, fontSize: 12, color: theme.colors.primaryBright },
    numberRow: { flexDirection: "row", gap: 10 },
    numberField: { flex: 1, gap: 4 },
    numberLabel: { fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },
    numberInput: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 11,
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    previewCard: {
      gap: 4,
      borderRadius: 16,
      padding: 14,
      backgroundColor: "rgba(255,111,34,0.10)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,111,34,0.35)",
    },
    previewEyebrow: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.1, color: theme.colors.primaryBright },
    previewBody: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: theme.colors.textSecondary },
    previewStrong: { fontFamily: F.bold, color: theme.colors.textPrimary },
    resultHead: { alignItems: "center", gap: 6, paddingTop: 16 },
    checkCircle: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.success,
    },
    resultTitle: { fontFamily: F.bold, fontSize: 22, color: theme.colors.textPrimary },
    resultSub: { fontFamily: F.medium, fontSize: 13, color: theme.colors.textMuted },
    statsRow: { flexDirection: "row", gap: 8 },
    statCard: {
      flex: 1,
      alignItems: "center",
      gap: 4,
      borderRadius: 16,
      paddingVertical: 14,
      paddingHorizontal: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    statValue: { fontFamily: F.bold, fontSize: 17, color: theme.colors.primaryBright },
    statLabel: { fontFamily: F.bold, fontSize: 10, color: theme.colors.textMuted },
    pendingCard: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: "rgba(255,111,34,0.10)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,111,34,0.35)",
    },
    pendingText: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, textAlign: "center", color: theme.colors.textSecondary },
    errorText: { fontFamily: F.medium, fontSize: 13, color: theme.colors.error, textAlign: "center" },
    primaryBtn: {
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
    },
    primaryBtnDisabled: { opacity: 0.7 },
    primaryBtnText: { fontFamily: F.bold, fontSize: 15, color: "#1A0A02" },
    pressed: { opacity: 0.85 },
  });
