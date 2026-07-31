/**
 * Swim onboarding intake — shown only to swim-entitled clients. Parallel to
 * CoachingIntakeCard (lift); neither renders for the other's vertical.
 * All branching lives in `lib/swimIntake.ts` so it can be unit-tested.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { resolveCreatorAvatarOrNull } from "../../lib/creatorWorkouts";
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
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  completed: boolean;
  onSubmit: (submission: SwimIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<SwimIntakeRow | null>;
  onCompleted?: () => void;
  /** Full-screen gate after redeem (mirrors lift CoachingIntakeCard). */
  blocking?: boolean;
  forceOpen?: boolean;
  onGoToHub?: () => void;
}

export function SwimIntakeCard({
  themeMode = "dark",
  coachName,
  coachPhotoUrl,
  coachHandle,
  coachId,
  completed,
  onSubmit,
  onLoadIntake,
  onCompleted,
  blocking = false,
  forceOpen = false,
  onGoToHub,
}: SwimIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const coachFirst =
    coachName.trim().split(/\s+/)[0] || coachName.trim() || "Your coach";

  const [phase, setPhase] = useState<"welcome" | "flow">(
    blocking || forceOpen ? "welcome" : "flow",
  );
  const [open, setOpen] = useState(blocking || forceOpen || !completed);
  const [form, setForm] = useState<SwimIntakeForm>({ ...EMPTY_SWIM_INTAKE });
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = useMemo(() => visibleSwimIntakeSteps(form), [form]);
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;
  const canAdvance = step ? canAdvanceSwimIntake(step, form) : false;

  useEffect(() => {
    if (forceOpen && !completed) {
      setOpen(true);
      setPhase("welcome");
    }
  }, [completed, forceOpen]);

  // Resume/edit: pull the saved brief the first time the flow opens.
  useEffect(() => {
    if (!open || phase !== "flow" || !onLoadIntake) return;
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
  }, [open, onLoadIntake, phase]);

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

  const avatarSource = resolveCreatorAvatarOrNull({
    id: coachId ?? undefined,
    handle: coachHandle ?? undefined,
    avatarUrl: coachPhotoUrl ?? undefined,
  });

  if (!open && !blocking) {
    return (
      <Pressable style={styles.card} onPress={() => {
        setOpen(true);
        setPhase("flow");
      }}>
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

  const welcome = (
    <View
      style={[
        styles.welcomeWrap,
        {
          paddingTop: Math.max(insets.top + 24, 80),
          paddingBottom: Math.max(insets.bottom + 20, 40),
        },
      ]}
    >
      <View style={styles.glow} pointerEvents="none" />
      {onGoToHub ? (
        <View style={[styles.welcomeHubTop, { top: Math.max(insets.top + 8, 16) }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to hub"
            hitSlop={6}
            onPress={onGoToHub}
            style={({ pressed }) => [
              styles.welcomeHubBtn,
              pressed ? styles.welcomeHubBtnPressed : null,
            ]}
          >
            <Ionicons
              color="rgba(255,255,255,0.78)"
              name="chevron-back"
              size={16}
            />
            <Text style={styles.welcomeHubBtnText}>Go to hub</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.coachAvatarWrap}>
        <View style={styles.coachAvatar}>
          {avatarSource ? (
            <Image source={avatarSource} style={styles.coachAvatarImage} />
          ) : (
            <Ionicons name="water" size={40} color={theme.colors.textMuted} />
          )}
        </View>
        <View style={styles.coachBadge}>
          <Ionicons name="checkmark" size={14} color="#150803" />
        </View>
      </View>

      <Text style={styles.welcomeEyebrow}>YOUR SWIM COACH</Text>
      <Text style={styles.welcomeTitle}>
        {coachFirst} builds your pool plan from this.
      </Text>
      <View style={styles.welcomeBullets}>
        {[
          "Ability, goals, and pool setup in your words",
          "About 3 minutes",
          "Only your coach sees this",
        ].map((line) => (
          <View key={line} style={styles.welcomeBullet}>
            <View style={styles.welcomeBulletDot} />
            <Text style={styles.welcomeBulletText}>{line}</Text>
          </View>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={() => setPhase("flow")}
        style={({ pressed }) => [styles.welcomeCta, pressed && styles.pressed]}
      >
        <Text style={styles.welcomeCtaText}>Let's go</Text>
        <Ionicons color="#150803" name="arrow-forward" size={18} />
      </Pressable>
    </View>
  );

  const flowBody = (
    <>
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
          disabled={stepIndex === 0 && !blocking}
          onPress={() => {
            if (stepIndex === 0 && blocking) {
              setPhase("welcome");
              return;
            }
            setStepIndex((i) => Math.max(0, i - 1));
          }}
        >
          <Text
            style={[
              styles.backText,
              stepIndex === 0 && !blocking && styles.backDisabled,
            ]}
          >
            Back
          </Text>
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
    </>
  );

  const flow = blocking ? (
    <View
      style={[
        styles.flowShell,
        {
          paddingTop: Math.max(insets.top + 12, 24),
          paddingBottom: Math.max(insets.bottom + 16, 24),
        },
      ]}
    >
      <View style={styles.flowCard}>{flowBody}</View>
    </View>
  ) : (
    <View style={styles.flow}>{flowBody}</View>
  );

  const content = phase === "welcome" ? welcome : flow;

  if (blocking && !completed) {
    return <View style={styles.blockingRoot}>{content}</View>;
  }

  // Embedded (Plan tab) — full-width flow card, not the collapsed row chrome.
  return <View style={styles.embeddedCard}>{flow}</View>;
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
                style={[
                  styles.chipText,
                  form.sessions_per_week === count && styles.chipTextOn,
                ]}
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
  const c = theme.colors;
  return StyleSheet.create({
    blockingRoot: { flex: 1, backgroundColor: c.background },
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: c.surface,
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
      backgroundColor: c.surfaceMuted,
    },
    cardBody: { flex: 1, gap: 3 },
    cardTitle: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    cardSub: { fontFamily: F.medium, fontSize: 12, lineHeight: 16, color: c.textMuted },
    embeddedCard: {
      backgroundColor: c.surface,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      padding: COACHING_PAGE.cardPad,
    },

    welcomeWrap: {
      flex: 1,
      paddingHorizontal: 28,
      justifyContent: "flex-end",
    },
    glow: {
      position: "absolute",
      top: -80,
      left: -60,
      width: 280,
      height: 280,
      borderRadius: 140,
      backgroundColor: "rgba(56, 140, 180, 0.16)",
    },
    welcomeHubTop: {
      position: "absolute",
      left: 16,
      zIndex: 2,
    },
    welcomeHubBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.22)",
      backgroundColor: "rgba(255,255,255,0.08)",
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    welcomeHubBtnPressed: { opacity: 0.85 },
    welcomeHubBtnText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: "rgba(255,255,255,0.78)",
    },
    coachAvatarWrap: {
      width: 112,
      height: 112,
      alignItems: "center",
      justifyContent: "center",
      position: "relative",
    },
    coachAvatar: {
      width: 104,
      height: 104,
      borderRadius: 52,
      backgroundColor: c.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    coachAvatarImage: { width: "100%", height: "100%" },
    coachBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: c.primary,
      borderWidth: 3,
      borderColor: c.background,
      alignItems: "center",
      justifyContent: "center",
    },
    welcomeEyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 2,
      color: c.primary,
      marginTop: 22,
    },
    welcomeTitle: {
      fontFamily: F.display,
      fontSize: 34,
      lineHeight: 38,
      color: c.textPrimary,
      marginTop: 8,
    },
    welcomeBullets: { gap: 12, marginTop: 22 },
    welcomeBullet: { flexDirection: "row", alignItems: "center", gap: 10 },
    welcomeBulletDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: "rgba(96, 180, 220, 0.95)",
    },
    welcomeBulletText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textSecondary,
    },
    welcomeCta: {
      marginTop: 28,
      minHeight: 54,
      borderRadius: 16,
      backgroundColor: c.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    welcomeCtaText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: "#150803",
    },
    pressed: { opacity: 0.9 },

    flowShell: { flex: 1, paddingHorizontal: 16 },
    flowCard: {
      flex: 1,
      backgroundColor: c.surface,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      padding: 18,
      gap: 12,
    },
    flow: { flex: 1, gap: 12 },
    head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
    },
    progress: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    loader: { marginVertical: 8 },
    question: {
      fontFamily: F.bold,
      fontSize: 19,
      lineHeight: 24,
      letterSpacing: -0.3,
      color: c.textPrimary,
    },
    hint: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, color: c.textMuted },

    options: { gap: 8 },
    option: {
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 12,
      paddingHorizontal: 14,
      gap: 3,
    },
    optionOn: { backgroundColor: c.primary, borderColor: c.primary },
    optionText: { fontFamily: F.semiBold, fontSize: 14.5, color: c.textPrimary },
    optionTextOn: { color: c.background },
    optionHint: { fontFamily: F.medium, fontSize: 11.5, color: c.textMuted },
    optionHintOn: { color: c.background, opacity: 0.75 },

    subLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 4,
    },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 9,
      paddingHorizontal: 14,
    },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 13, color: c.textPrimary },
    chipTextOn: { color: c.background },

    timeRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    timeLabel: { fontFamily: F.semiBold, fontSize: 13.5, color: c.textSecondary, width: 70 },
    timeInput: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      color: c.textPrimary,
      borderBottomWidth: 1,
      borderBottomColor: c.borderSoft,
      paddingVertical: 8,
    },

    toggle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 11,
      paddingHorizontal: 12,
      marginTop: 6,
    },
    toggleOn: { backgroundColor: c.primary, borderColor: c.primary },
    toggleText: { flex: 1, fontFamily: F.medium, fontSize: 13, color: c.textPrimary },
    toggleTextOn: { color: c.background },

    recap: { maxHeight: 260 },
    recapRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    recapLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    recapValue: {
      flex: 1,
      textAlign: "right",
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textPrimary,
    },

    error: { fontFamily: F.medium, fontSize: 12.5, color: "#E07B6A" },
    nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
    back: { paddingVertical: 10, paddingRight: 12 },
    backText: { fontFamily: F.semiBold, fontSize: 13.5, color: c.textSecondary },
    backDisabled: { opacity: 0 },
    next: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.primary,
      paddingVertical: 13,
    },
    nextDisabled: { opacity: 0.45 },
    nextText: { fontFamily: F.bold, fontSize: 14.5, color: c.background },
  });
}
