import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getDailyCheckinToday,
  submitCoachingCheckin,
  type DailyPulseQuestion,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";

interface DailyCheckInScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted?: () => void;
}

const SECTION_LABEL: Record<string, string> = {
  workout: "Workout",
  nutrition: "Nutrition",
  cardio: "Cardio",
  overall: "Overall",
};

const STRENGTH_OPTIONS: { id: string; label: string }[] = [
  { id: "yes", label: "Yes" },
  { id: "modified", label: "Modified" },
  { id: "skipped", label: "Skipped" },
  { id: "rest_day", label: "Rest day" },
];

type Phase = "vitals" | "pulse" | "done";

/**
 * Daily check-in: weight, steps, cardio, strength — then optional pulse taps.
 */
export function DailyCheckInScreen({
  accessToken,
  themeMode,
  onBack,
  onSubmitted,
}: DailyCheckInScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("vitals");
  const [questions, setQuestions] = useState<DailyPulseQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [index, setIndex] = useState(0);

  const [weight, setWeight] = useState("");
  const [steps, setSteps] = useState("");
  const [strength, setStrength] = useState<string | null>(null);
  const [cardioMinutes, setCardioMinutes] = useState("");
  const [didCardio, setDidCardio] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDailyCheckinToday(accessToken);
      setQuestions(data.questions ?? []);
      setAnswers(data.answers ?? {});
      const row = data.checkin;
      if (row) {
        if (row.weight != null) setWeight(String(row.weight));
        if (row.daily_steps != null) setSteps(String(row.daily_steps));
        if (typeof row.workout_completed === "string") {
          setStrength(row.workout_completed);
        }
      }
      const firstUnanswered = (data.questions ?? []).findIndex(
        (q) => data.answers?.[q.id] == null,
      );
      setIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load today’s check-in.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const current = questions[index] ?? null;
  const progress = useMemo(() => {
    if (phase === "vitals") return 0.25;
    if (!questions.length) return 1;
    return 0.25 + (0.75 * (index + 1)) / questions.length;
  }, [phase, index, questions.length]);

  const persistVitals = async () => {
    setSaving(true);
    setError(null);
    try {
      const weightN = weight.trim() ? Number(weight) : undefined;
      const stepsN = steps.trim() ? Number(steps) : undefined;
      const cardioN =
        didCardio === true && cardioMinutes.trim()
          ? Number(cardioMinutes)
          : didCardio === true
            ? undefined
            : didCardio === false
              ? 0
              : undefined;
      if (weight.trim() && (!Number.isFinite(weightN!) || weightN! <= 0)) {
        throw new Error("Enter a valid weight.");
      }
      if (steps.trim() && (!Number.isFinite(stepsN!) || stepsN! < 0)) {
        throw new Error("Enter valid steps.");
      }
      if (
        didCardio === true &&
        cardioMinutes.trim() &&
        (!Number.isFinite(cardioN!) || cardioN! < 0)
      ) {
        throw new Error("Enter valid cardio minutes.");
      }
      await submitCoachingCheckin(accessToken, {
        weight: weightN,
        daily_steps: stepsN,
        workout_completed: strength ?? undefined,
        cardio_minutes: cardioN,
        cardio_modality: didCardio === true ? "other" : undefined,
      });
      onSubmitted?.();
      if (questions.length) {
        setPhase("pulse");
      } else {
        setPhase("done");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  const persistPulse = async (nextAnswers: Record<string, number>) => {
    setSaving(true);
    setError(null);
    try {
      await submitCoachingCheckin(accessToken, { pulse_answers: nextAnswers });
      onSubmitted?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
      throw e;
    } finally {
      setSaving(false);
    }
  };

  const pick = async (score: number) => {
    if (!current || saving) return;
    const next = { ...answers, [current.id]: score };
    setAnswers(next);
    if (index >= questions.length - 1) {
      try {
        await persistPulse(next);
        setPhase("done");
      } catch {
        /* error already set */
      }
      return;
    }
    setIndex((i) => i + 1);
    void persistPulse(next).catch(() => undefined);
  };

  if (phase === "done") {
    return (
      <View style={[s.root, { backgroundColor: theme.colors.background }]}>
        <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />
        <View style={s.centered}>
          <Text style={s.doneTitle}>Locked in</Text>
          <Text style={s.doneBody}>Coach can see today’s check-in.</Text>
          <Pressable onPress={onBack} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>Done</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.root, { backgroundColor: theme.colors.background }]}>
      <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />

      {loading ? (
        <View style={s.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : phase === "vitals" ? (
        <ScrollView
          contentContainerStyle={[
            s.vitalsBody,
            { paddingBottom: Math.max(insets.bottom, 16) + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.progressTrack}>
            <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
          <Text style={s.stepMeta}>Today’s numbers</Text>
          <Text style={s.prompt}>Quick daily log</Text>

          <Text style={s.fieldLabel}>Weight (lb)</Text>
          <TextInput
            value={weight}
            onChangeText={setWeight}
            keyboardType="decimal-pad"
            placeholder="e.g. 175"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
          />

          <Text style={s.fieldLabel}>Steps</Text>
          <TextInput
            value={steps}
            onChangeText={setSteps}
            keyboardType="number-pad"
            placeholder="e.g. 8500"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
          />

          <Text style={s.fieldLabel}>Strength training</Text>
          <View style={s.chipRow}>
            {STRENGTH_OPTIONS.map((opt) => {
              const active = strength === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setStrength(opt.id)}
                  style={[s.chip, active ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, active ? s.chipTextActive : null]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={s.fieldLabel}>Cardio</Text>
          <View style={s.chipRow}>
            {[
              { v: true, label: "Yes" },
              { v: false, label: "No" },
            ].map((opt) => {
              const active = didCardio === opt.v;
              return (
                <Pressable
                  key={String(opt.v)}
                  onPress={() => setDidCardio(opt.v)}
                  style={[s.chip, active ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, active ? s.chipTextActive : null]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {didCardio === true ? (
            <>
              <Text style={s.fieldLabel}>Cardio minutes</Text>
              <TextInput
                value={cardioMinutes}
                onChangeText={setCardioMinutes}
                keyboardType="number-pad"
                placeholder="e.g. 30"
                placeholderTextColor={theme.colors.textMuted}
                style={s.input}
              />
            </>
          ) : null}

          {error ? <Text style={s.error}>{error}</Text> : null}

          <Pressable
            disabled={saving}
            onPress={() => void persistVitals()}
            style={[s.primaryBtn, saving ? { opacity: 0.6 } : null]}
          >
            <Text style={s.primaryBtnText}>
              {saving ? "Saving…" : questions.length ? "Continue" : "Save"}
            </Text>
          </Pressable>
        </ScrollView>
      ) : !current ? (
        <View style={s.centered}>
          <Text style={s.doneBody}>Check-in saved.</Text>
          <Pressable onPress={onBack} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>Done</Text>
          </Pressable>
        </View>
      ) : (
        <View style={[s.body, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}>
          <View style={s.progressTrack}>
            <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
          <Text style={s.stepMeta}>
            {SECTION_LABEL[current.section] ?? current.section} · {index + 1}/
            {questions.length}
          </Text>
          <Text style={s.prompt}>{current.prompt}</Text>

          <View style={s.scaleRow}>
            {[1, 2, 3, 4, 5].map((n) => {
              const active = answers[current.id] === n;
              return (
                <Pressable
                  key={n}
                  disabled={saving}
                  onPress={() => void pick(n)}
                  style={({ pressed }) => [
                    s.scoreBtn,
                    active ? s.scoreBtnActive : null,
                    pressed ? s.scoreBtnPressed : null,
                  ]}
                >
                  <Text style={[s.scoreText, active ? s.scoreTextActive : null]}>{n}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={s.caps}>
            <Text style={s.cap}>{current.low_label}</Text>
            <Text style={s.cap}>{current.high_label}</Text>
          </View>

          {error ? <Text style={s.error}>{error}</Text> : null}

          <View style={s.footerRow}>
            <Pressable
              onPress={() => {
                if (index >= questions.length - 1) {
                  setPhase("done");
                  return;
                }
                setIndex((i) => i + 1);
              }}
              hitSlop={12}
              disabled={saving}
            >
              <Text style={s.skipText}>
                {index >= questions.length - 1 ? "Finish" : "Skip"}
              </Text>
            </Pressable>
            {index > 0 ? (
              <Pressable
                onPress={() => setIndex((i) => Math.max(0, i - 1))}
                hitSlop={12}
                disabled={saving}
              >
                <Text style={s.skipText}>Back</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => setPhase("vitals")} hitSlop={12} disabled={saving}>
                <Text style={s.skipText}>Back</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

function createStyles(themeMode: ThemeMode) {
  const c = getTheme(themeMode).colors;
  return StyleSheet.create({
    root: { flex: 1 },
    body: {
      flex: 1,
      paddingHorizontal: 24,
      paddingTop: 12,
      justifyContent: "center",
      gap: 18,
    },
    vitalsBody: {
      paddingHorizontal: 24,
      paddingTop: 12,
      gap: 12,
    },
    progressTrack: {
      height: 4,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      overflow: "hidden",
      marginBottom: 8,
    },
    progressFill: {
      height: "100%",
      backgroundColor: c.primary,
      borderRadius: 999,
    },
    stepMeta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.6,
    },
    prompt: {
      fontFamily: F.bold,
      fontSize: 28,
      lineHeight: 34,
      color: c.textPrimary,
      letterSpacing: -0.4,
      marginBottom: 8,
    },
    fieldLabel: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textSecondary,
      marginTop: 4,
    },
    input: {
      height: 48,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      fontFamily: F.medium,
      fontSize: 16,
      color: c.textPrimary,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    chipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textSecondary,
    },
    chipTextActive: { color: "#fff" },
    scaleRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 8,
    },
    scoreBtn: {
      flex: 1,
      height: 64,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    scoreBtnActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    scoreBtnPressed: { transform: [{ scale: 0.96 }] },
    scoreText: {
      fontFamily: F.bold,
      fontSize: 22,
      color: c.textSecondary,
    },
    scoreTextActive: { color: "#fff" },
    caps: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: -4,
    },
    cap: {
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textMuted,
    },
    footerRow: {
      marginTop: 28,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    skipText: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textMuted,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
      gap: 12,
    },
    doneTitle: {
      fontFamily: F.display,
      fontSize: 28,
      color: c.textPrimary,
    },
    doneBody: {
      fontFamily: F.regular,
      fontSize: 15,
      color: c.textSecondary,
      textAlign: "center",
      marginBottom: 8,
    },
    primaryBtn: {
      marginTop: 16,
      minWidth: 160,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      paddingHorizontal: 24,
      alignSelf: "stretch",
    },
    primaryBtnText: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: "#fff",
    },
    error: {
      fontFamily: F.regular,
      fontSize: 13,
      color: c.error,
    },
  });
}
