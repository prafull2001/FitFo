import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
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

/**
 * Fast daily pulse: one question at a time, tap 1–5 to advance.
 * Workout ×2 → Nutrition ×2 → Cardio ×2 → Overall ×1.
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
  const [done, setDone] = useState(false);
  const [questions, setQuestions] = useState<DailyPulseQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [index, setIndex] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDailyCheckinToday(accessToken);
      setQuestions(data.questions ?? []);
      setAnswers(data.answers ?? {});
      const firstUnanswered = (data.questions ?? []).findIndex(
        (q) => data.answers?.[q.id] == null,
      );
      setIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
      if (data.completed && (data.questions?.length ?? 0) > 0) {
        // Already finished today — land on last Q so they can tweak, or show done.
        setIndex(Math.max(0, (data.questions?.length ?? 1) - 1));
      }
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
    if (!questions.length) return 0;
    return (index + 1) / questions.length;
  }, [index, questions.length]);

  const persist = async (nextAnswers: Record<string, number>) => {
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
        await persist(next);
        setDone(true);
      } catch {
        /* error already set */
      }
      return;
    }
    setIndex((i) => i + 1);
    // Fire-and-forget save so taps stay snappy; last Q awaits above.
    void persist(next).catch(() => undefined);
  };

  const skip = () => {
    if (index >= questions.length - 1) {
      void (async () => {
        try {
          if (Object.keys(answers).length) await persist(answers);
          setDone(true);
        } catch {
          /* keep error */
        }
      })();
      return;
    }
    setIndex((i) => i + 1);
  };

  if (done) {
    return (
      <View style={[s.root, { backgroundColor: theme.colors.background }]}>
        <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />
        <View style={s.centered}>
          <Text style={s.doneTitle}>Locked in</Text>
          <Text style={s.doneBody}>That’s it — coach can see today’s pulse.</Text>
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
      ) : !current ? (
        <View style={s.centered}>
          <Text style={s.doneBody}>No questions today.</Text>
          <Pressable onPress={onBack} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>Close</Text>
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
            <Pressable onPress={skip} hitSlop={12} disabled={saving}>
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
              <View />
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
    progressTrack: {
      height: 4,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      overflow: "hidden",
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
    },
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
      marginTop: 8,
      minWidth: 160,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      paddingHorizontal: 24,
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
