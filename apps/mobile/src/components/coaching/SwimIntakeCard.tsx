/**
 * Swim onboarding intake — shown only to swim-entitled clients. Parallel to
 * CoachingIntakeCard (lift); neither renders for the other's vertical.
 * All branching lives in `lib/swimIntake.ts` so it can be unit-tested.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  EMPTY_SWIM_INTAKE,
  canAdvanceSwimIntake,
  swimIntakeFromPayload,
  swimIntakeRecap,
  swimIntakeToSubmission,
  toggleInList,
  visibleSwimIntakeSteps,
  type SwimIntakeForm,
  type SwimIntakeStep,
} from "../../lib/swimIntake";
import type { SwimIntakeRow, SwimIntakeSubmission } from "../../lib/swimApi";
import { COACHING_PAGE, coachingCardBorder } from "./coachingTabStyles";

const SESSION_COUNTS = [1, 2, 3, 4, 5, 6];
const SESSION_MINUTES = [30, 45, 60, 75, 90];
const POOL_LENGTHS_YD = [25, 33, 50];
const POOL_LENGTHS_M = [25, 33, 50];
const RACE_WEEKS = [4, 6, 8, 10, 12, 16];
const TIME_FIELDS: { key: string; label: string }[] = [
  { key: "time_100", label: "100" },
  { key: "time_200", label: "200" },
  { key: "time_400", label: "400" },
];

interface SwimIntakeCardProps {
  themeMode?: ThemeMode;
  coachName: string;
  completed: boolean;
  onSubmit: (submission: SwimIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<SwimIntakeRow | null>;
  onCompleted?: () => void;
}

export function SwimIntakeCard({
  themeMode = "dark",
  coachName,
  completed,
  onSubmit,
  onLoadIntake,
  onCompleted,
}: SwimIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [open, setOpen] = useState(!completed);
  const [form, setForm] = useState<SwimIntakeForm>({ ...EMPTY_SWIM_INTAKE });
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = useMemo(() => visibleSwimIntakeSteps(form), [form]);
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;
  const canAdvance = step ? canAdvanceSwimIntake(step, form) : false;

  // Resume/edit: pull the saved brief the first time the flow opens.
  useEffect(() => {
    if (!open || !onLoadIntake) return;
    let cancelled = false;
    setLoading(true);
    onLoadIntake()
      .then((row) => {
        if (cancelled || !row?.payload) return;
        setForm(swimIntakeFromPayload(row.payload));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, onLoadIntake]);

  const patch = useCallback((next: Partial<SwimIntakeForm>) => {
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const handleSubmit = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await onSubmit(swimIntakeToSubmission(form));
      setOpen(false);
      onCompleted?.();
    } catch {
      setError("Couldn't save your brief. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }, [form, onCompleted, onSubmit]);

  if (!open) {
    return (
      <Pressable style={styles.card} onPress={() => setOpen(true)}>
        <View style={styles.cardIcon}>
          <Ionicons name="water-outline" size={20} color={theme.colors.primary} />
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>Your swim brief</Text>
          <Text style={styles.cardSub}>
            {completed
              ? `${coachName} has your brief. Tap to update it.`
              : "Tell your coach where you're at so week 1 fits you."}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
      </Pressable>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.flow}>
        <View style={styles.head}>
          <Text style={styles.eyebrow}>Swim brief</Text>
          <Text style={styles.progress}>
            {Math.min(stepIndex + 1, steps.length)} of {steps.length}
          </Text>
        </View>

        {loading ? (
          <ActivityIndicator color={theme.colors.primary} style={styles.loader} />
        ) : null}

        {step ? (
          <>
            <Text style={styles.question}>{step.title}</Text>
            {step.subtitle ? <Text style={styles.hint}>{step.subtitle}</Text> : null}
            <StepBody step={step} form={form} patch={patch} styles={styles} theme={theme} />
          </>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View style={styles.nav}>
          <Pressable
            style={styles.back}
            disabled={stepIndex === 0}
            onPress={() => setStepIndex((i) => Math.max(0, i - 1))}
          >
            <Text style={[styles.backText, stepIndex === 0 && styles.backDisabled]}>Back</Text>
          </Pressable>
          <Pressable
            style={[styles.next, (!canAdvance || saving) && styles.nextDisabled]}
            disabled={!canAdvance || saving}
            onPress={() => (isLast ? handleSubmit() : setStepIndex((i) => i + 1))}
          >
            {saving ? (
              <ActivityIndicator color={theme.colors.background} size="small" />
            ) : (
              <Text style={styles.nextText}>{isLast ? "Build my plan" : "Next"}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function StepBody({
  step,
  form,
  patch,
  styles,
  theme,
}: {
  step: SwimIntakeStep;
  form: SwimIntakeForm;
  patch: (next: Partial<SwimIntakeForm>) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  if (step.kind === "single" && step.options && step.field) {
    const field = step.field;
    const value = String(form[field] ?? "");
    return (
      <View style={styles.options}>
        {step.options.map((option) => (
          <Pressable
            key={option.value}
            style={[styles.option, value === option.value && styles.optionOn]}
            onPress={() => patch({ [field]: option.value } as Partial<SwimIntakeForm>)}
          >
            <Text style={[styles.optionText, value === option.value && styles.optionTextOn]}>
              {option.label}
            </Text>
            {option.hint ? (
              <Text style={[styles.optionHint, value === option.value && styles.optionHintOn]}>
                {option.hint}
              </Text>
            ) : null}
          </Pressable>
        ))}
        {step.id === "units" ? (
          <>
            <Text style={styles.subLabel}>Pool length</Text>
            <View style={styles.chips}>
              {(form.unit === "m" ? POOL_LENGTHS_M : POOL_LENGTHS_YD).map((length) => (
                <Pressable
                  key={length}
                  style={[styles.chip, form.pool_length === length && styles.chipOn]}
                  onPress={() => patch({ pool_length: length })}
                >
                  <Text
                    style={[styles.chipText, form.pool_length === length && styles.chipTextOn]}
                  >
                    {length} {form.unit}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
      </View>
    );
  }

  if (step.kind === "multi" && step.options && step.field) {
    const field = step.field;
    const selected = (form[field] as string[]) ?? [];
    return (
      <View style={styles.chips}>
        {step.options.map((option) => {
          const on = selected.includes(option.value);
          return (
            <Pressable
              key={option.value}
              style={[styles.chip, on && styles.chipOn]}
              onPress={() =>
                patch({ [field]: toggleInList(selected, option.value) } as Partial<SwimIntakeForm>)
              }
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (step.kind === "times") {
    return (
      <View style={styles.options}>
        {TIME_FIELDS.map((field) => (
          <View key={field.key} style={styles.timeRow}>
            <Text style={styles.timeLabel}>
              {field.label} {form.unit}
            </Text>
            <TextInput
              style={styles.timeInput}
              value={form.times[field.key] ?? ""}
              onChangeText={(text) => patch({ times: { ...form.times, [field.key]: text } })}
              placeholder="mm:ss"
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="numbers-and-punctuation"
              maxLength={8}
            />
          </View>
        ))}
      </View>
    );
  }

  if (step.kind === "number" && step.id === "race") {
    return (
      <View style={styles.chips}>
        {RACE_WEEKS.map((weeks) => (
          <Pressable
            key={weeks}
            style={[styles.chip, form.race_week === weeks && styles.chipOn]}
            onPress={() => patch({ race_week: form.race_week === weeks ? null : weeks })}
          >
            <Text style={[styles.chipText, form.race_week === weeks && styles.chipTextOn]}>
              {weeks} weeks
            </Text>
          </Pressable>
        ))}
      </View>
    );
  }

  if (step.kind === "number" && step.id === "availability") {
    return (
      <View style={styles.options}>
        <Text style={styles.subLabel}>Sessions per week</Text>
        <View style={styles.chips}>
          {SESSION_COUNTS.map((count) => (
            <Pressable
              key={count}
              style={[styles.chip, form.sessions_per_week === count && styles.chipOn]}
              onPress={() => patch({ sessions_per_week: count })}
            >
              <Text
                style={[styles.chipText, form.sessions_per_week === count && styles.chipTextOn]}
              >
                {count}x
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.subLabel}>Time per session</Text>
        <View style={styles.chips}>
          {SESSION_MINUTES.map((minutes) => (
            <Pressable
              key={minutes}
              style={[styles.chip, form.session_minutes === minutes && styles.chipOn]}
              onPress={() => patch({ session_minutes: minutes })}
            >
              <Text
                style={[styles.chipText, form.session_minutes === minutes && styles.chipTextOn]}
              >
                {minutes} min
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          style={[styles.toggle, form.strength_opt_in && styles.toggleOn]}
          onPress={() => patch({ strength_opt_in: !form.strength_opt_in })}
        >
          <Ionicons
            name={form.strength_opt_in ? "checkbox" : "square-outline"}
            size={18}
            color={form.strength_opt_in ? theme.colors.background : theme.colors.textSecondary}
          />
          <Text style={[styles.toggleText, form.strength_opt_in && styles.toggleTextOn]}>
            Add one dryland strength session a week
          </Text>
        </Pressable>
      </View>
    );
  }

  if (step.kind === "recap") {
    return (
      <ScrollView style={styles.recap} nestedScrollEnabled>
        {swimIntakeRecap(form).map((row) => (
          <View key={row.label} style={styles.recapRow}>
            <Text style={styles.recapLabel}>{row.label}</Text>
            <Text style={styles.recapValue}>{row.value}</Text>
          </View>
        ))}
      </ScrollView>
    );
  }

  return null;
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: theme.colors.surface,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      padding: COACHING_PAGE.cardPad,
    },
    cardIcon: {
      width: COACHING_PAGE.iconSize,
      height: COACHING_PAGE.iconSize,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    cardBody: { flex: 1, gap: 3 },
    cardTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    cardSub: { fontFamily: F.medium, fontSize: 12, lineHeight: 16, color: theme.colors.textMuted },

    flow: { flex: 1, gap: 12 },
    head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    progress: { fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },
    loader: { marginVertical: 8 },
    question: {
      fontFamily: F.bold,
      fontSize: 19,
      lineHeight: 24,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
    hint: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, color: theme.colors.textMuted },

    options: { gap: 8 },
    option: {
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 12,
      paddingHorizontal: 14,
      gap: 3,
    },
    optionOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    optionText: { fontFamily: F.semiBold, fontSize: 14.5, color: theme.colors.textPrimary },
    optionTextOn: { color: theme.colors.background },
    optionHint: { fontFamily: F.medium, fontSize: 11.5, color: theme.colors.textMuted },
    optionHintOn: { color: theme.colors.background, opacity: 0.75 },

    subLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
      marginTop: 4,
    },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 9,
      paddingHorizontal: 14,
    },
    chipOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 13, color: theme.colors.textPrimary },
    chipTextOn: { color: theme.colors.background },

    timeRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    timeLabel: { fontFamily: F.semiBold, fontSize: 13.5, color: theme.colors.textSecondary, width: 70 },
    timeInput: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      color: theme.colors.textPrimary,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.borderSoft,
      paddingVertical: 8,
    },

    toggle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 11,
      paddingHorizontal: 12,
      marginTop: 6,
    },
    toggleOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    toggleText: { flex: 1, fontFamily: F.medium, fontSize: 13, color: theme.colors.textPrimary },
    toggleTextOn: { color: theme.colors.background },

    recap: { maxHeight: 260 },
    recapRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    recapLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    recapValue: {
      flex: 1,
      textAlign: "right",
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },

    error: { fontFamily: F.medium, fontSize: 12.5, color: "#E07B6A" },
    nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
    back: { paddingVertical: 10, paddingRight: 12 },
    backText: { fontFamily: F.semiBold, fontSize: 13.5, color: theme.colors.textSecondary },
    backDisabled: { opacity: 0 },
    next: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: theme.colors.primary,
      paddingVertical: 13,
    },
    nextDisabled: { opacity: 0.45 },
    nextText: { fontFamily: F.bold, fontSize: 14.5, color: theme.colors.background },
  });
}
