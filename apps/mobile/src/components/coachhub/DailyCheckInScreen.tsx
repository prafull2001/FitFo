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
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getDailyCheckinToday,
  listBodyWeightEntries,
  submitCoachingCheckin,
  uploadDailyCheckinMedia,
  type DailyPulseQuestion,
  type WeeklyCheckInPhoto,
} from "../../lib/api";
import { buildWeightTrendSeries, formatWeightLbs } from "../../lib/bodyProgress";
import {
  applyHealthPrefillToVitals,
  fetchDailyCheckInHealthPrefill,
  healthPrefillSourceLabel,
  type DailyCheckInHealthSource,
} from "../../lib/dailyCheckInHealthPrefill";
import {
  ProgressPhotoSlots,
  PROGRESS_PHOTO_ANGLES,
  angledPhotosList,
  type AngledPickedPhoto,
  type ProgressPhotoAngle,
} from "../coaching/ProgressPhotoSlots";
import { HubScreenHeader } from "./HubScreenHeader";

interface DailyCheckInScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted?: () => void;
  /**
   * Community (low-tier) variant: also surfaces the member's recent weight
   * trend in the summary. (Workout/cardio completion is never asked here — it's
   * tracked automatically — so both variants collect readiness instead.)
   */
  community?: boolean;
  /**
   * Coaching members report to a coach, so they can attach progress photos.
   * Non-coaching users get the lightweight self-tracked log (no coach photos),
   * so this hides the photo slots. Defaults to true to preserve coaching flows.
   */
  coaching?: boolean;
}

const READINESS_SCALE = [1, 2, 3, 4, 5];

const SECTION_LABEL: Record<string, string> = {
  workout: "Workout",
  nutrition: "Nutrition",
  cardio: "Cardio",
  overall: "Overall",
};

type Phase = "summary" | "vitals" | "pulse" | "done";

/**
 * Daily check-in: one per day — view/edit weight, steps, and readiness (sleep,
 * hunger, soreness), then optional pulse taps. Workout/cardio completion is
 * tracked automatically, so the check-in never asks about it.
 */
export function DailyCheckInScreen({
  accessToken,
  themeMode,
  onBack,
  onSubmitted,
  community = false,
  coaching = true,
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
  const [hasCheckin, setHasCheckin] = useState(false);

  const [weight, setWeight] = useState("");
  const [steps, setSteps] = useState("");
  // Readiness — the daily check-in no longer asks about workout/cardio
  // completion (already tracked automatically); it asks how you're recovering.
  const [sleepHours, setSleepHours] = useState("");
  const [hunger, setHunger] = useState<number | null>(null);
  const [soreness, setSoreness] = useState<number | null>(null);
  const [photos, setPhotos] = useState<
    Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>>
  >({});
  // Recent weight trend (community variant only).
  const [weightTrend, setWeightTrend] = useState<
    { recordedAt: string; value: number }[]
  >([]);
  const [weightDelta30d, setWeightDelta30d] = useState<number | null>(null);
  const [healthPrefillSource, setHealthPrefillSource] =
    useState<DailyCheckInHealthSource | null>(null);

  const applyCheckinPhotos = useCallback((row: Record<string, unknown> | null) => {
    if (!row) {
      setPhotos({});
      return;
    }
    const next: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>> = {};
    const rawUrls = row.photo_urls;
    if (Array.isArray(rawUrls)) {
      for (const item of rawUrls) {
        if (typeof item === "string" && item) {
          const angle = PROGRESS_PHOTO_ANGLES.find((a) => !next[a]) ?? "front";
          next[angle] = { angle, uri: item, remote: true };
          continue;
        }
        if (item && typeof item === "object") {
          const kind = String((item as { kind?: string }).kind || "").toLowerCase();
          const url = String((item as { url?: string }).url || "").trim();
          // Video check-ins were removed — ignore any legacy video entries.
          if (kind === "video") continue;
          const angleRaw = String((item as { angle?: string }).angle || "").toLowerCase();
          const angle = (
            PROGRESS_PHOTO_ANGLES.includes(angleRaw as ProgressPhotoAngle)
              ? angleRaw
              : PROGRESS_PHOTO_ANGLES.find((a) => !next[a]) ?? "front"
          ) as ProgressPhotoAngle;
          if (url) next[angle] = { angle, uri: url, remote: true };
        }
      }
    } else if (typeof row.photo_url === "string" && row.photo_url) {
      next.front = { angle: "front", uri: row.photo_url, remote: true };
    }
    setPhotos(next);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setHealthPrefillSource(null);
    try {
      const data = await getDailyCheckinToday(accessToken);
      setQuestions(data.questions ?? []);
      setAnswers(data.answers ?? {});
      const row = data.checkin;
      let nextWeight = "";
      let nextSteps = "";
      let nextSleep = "";
      if (row) {
        setHasCheckin(true);
        if (row.weight != null) nextWeight = String(row.weight);
        if (row.daily_steps != null) nextSteps = String(row.daily_steps);
        if (row.sleep_hours != null) nextSleep = String(row.sleep_hours);
        if (typeof row.hunger === "number") setHunger(row.hunger);
        if (typeof row.soreness === "number") setSoreness(row.soreness);
        applyCheckinPhotos(row as Record<string, unknown>);
        setPhase("summary");
      } else {
        setHasCheckin(false);
        setPhase("vitals");
      }

      // Prefill blank vitals from Apple Health (never overwrites saved/typed values).
      try {
        const health = await fetchDailyCheckInHealthPrefill();
        if (health) {
          const filled = applyHealthPrefillToVitals(
            { weight: nextWeight, steps: nextSteps, sleepHours: nextSleep },
            health,
          );
          const usedHealth =
            filled.weight !== nextWeight ||
            filled.steps !== nextSteps ||
            filled.sleepHours !== nextSleep;
          nextWeight = filled.weight;
          nextSteps = filled.steps;
          nextSleep = filled.sleepHours;
          if (usedHealth) {
            setHealthPrefillSource(health.source);
          }
        }
      } catch {
        // Health prefill is best-effort — check-in still works manually.
      }

      setWeight(nextWeight);
      setSteps(nextSteps);
      setSleepHours(nextSleep);

      if (community) {
        try {
          const entries = await listBodyWeightEntries(accessToken);
          const trend = buildWeightTrendSeries(entries);
          setWeightTrend(trend.points);
          setWeightDelta30d(trend.delta30d);
        } catch {
          // Trend is best-effort; leave it empty on failure.
        }
      }
      const firstUnanswered = (data.questions ?? []).findIndex(
        (q) => data.answers?.[q.id] == null,
      );
      setIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Could not load today’s check-in.";
      setError(
        /internal server error/i.test(raw)
          ? "Couldn’t load today’s check-in. Pull to refresh or try again in a moment."
          : raw,
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, applyCheckinPhotos, community]);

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
      if (weight.trim() && (!Number.isFinite(weightN!) || weightN! <= 0)) {
        throw new Error("Enter a valid weight.");
      }
      if (steps.trim() && (!Number.isFinite(stepsN!) || stepsN! < 0)) {
        throw new Error("Enter valid steps.");
      }
      const angled = angledPhotosList(photos);
      const photoUrls: WeeklyCheckInPhoto[] = [];
      for (const photo of angled) {
        if (photo.remote) {
          photoUrls.push({ url: photo.uri, angle: photo.angle, kind: "photo" });
          continue;
        }
        const uploaded = await uploadDailyCheckinMedia(accessToken, {
          uri: photo.uri,
          mimeType: photo.mimeType,
          angle: photo.angle,
          kind: "photo",
        });
        photoUrls.push(uploaded);
      }
      const firstPhoto = photoUrls.find((e) => (e.kind ?? "photo") !== "video");
      const sleepN = sleepHours.trim() ? Number(sleepHours) : undefined;
      if (sleepHours.trim() && (!Number.isFinite(sleepN!) || sleepN! < 0)) {
        throw new Error("Enter valid sleep hours.");
      }
      await submitCoachingCheckin(accessToken, {
        weight: weightN,
        daily_steps: stepsN,
        // Workout & cardio completion are already tracked automatically, so the
        // daily check-in only asks about readiness (sleep, hunger, soreness).
        sleep_hours: sleepN,
        hunger: hunger != null ? hunger : undefined,
        soreness: soreness != null ? soreness : undefined,
        photo_urls: photoUrls.length ? photoUrls : undefined,
        photo_url: firstPhoto?.url,
      });
      onSubmitted?.();
      setHasCheckin(true);
      // Always land on the same daily log screen after save (edit anytime).
      setPhase("summary");
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Could not save.";
      setError(
        /internal server error/i.test(raw)
          ? "Couldn’t save your check-in. Check your connection and try again."
          : raw,
      );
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
      const raw = e instanceof Error ? e.message : "Could not save.";
      setError(
        /internal server error/i.test(raw)
          ? "Couldn’t save your check-in. Check your connection and try again."
          : raw,
      );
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
        setPhase("summary");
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
          <Text style={s.doneTitle}>Saved</Text>
          <Text style={s.doneBody}>One check-in per day. You can edit anytime.</Text>
          <Pressable onPress={() => setPhase("summary")} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>View / edit</Text>
          </Pressable>
          <Pressable onPress={onBack} hitSlop={12}>
            <Text style={s.skipText}>Done</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.root, { backgroundColor: theme.colors.background }]}>
      <HubScreenHeader
        themeMode={themeMode}
        title="Daily check-in"
        onBack={onBack}
        rightAction={
          phase === "vitals" && !hasCheckin
            ? { label: "Skip", onPress: onBack, accessibilityLabel: "Skip today's check-in" }
            : undefined
        }
      />

      {loading ? (
        <View style={s.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : phase === "summary" ? (
        <ScrollView
          contentContainerStyle={[
            s.vitalsBody,
            { paddingBottom: Math.max(insets.bottom, 16) + 24 },
          ]}
        >
          <Text style={s.stepMeta}>Today · one check-in</Text>
          <Text style={s.prompt}>Your daily log</Text>
          <View style={s.metricGrid}>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Weight</Text>
              <Text style={s.metricValue}>{weight.trim() ? `${weight} lb` : "-"}</Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Sleep</Text>
              <Text style={s.metricValue}>
                {sleepHours.trim() ? `${sleepHours}h` : "-"}
              </Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Hunger</Text>
              <Text style={s.metricValue}>{hunger != null ? `${hunger}/5` : "-"}</Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Soreness</Text>
              <Text style={s.metricValue}>{soreness != null ? `${soreness}/5` : "-"}</Text>
            </View>
          </View>
          {community && weightTrend.length >= 2 ? (
            <View style={s.trendCard}>
              <View style={s.trendHead}>
                <Text style={s.trendTitle}>Weight trend</Text>
                {weightDelta30d != null ? (
                  <Text
                    style={[
                      s.trendDelta,
                      { color: weightDelta30d <= 0 ? theme.colors.success : theme.colors.primary },
                    ]}
                  >
                    {weightDelta30d > 0 ? "+" : ""}
                    {formatWeightLbs(weightDelta30d)} lb · 30d
                  </Text>
                ) : null}
              </View>
              <WeightSparkline points={weightTrend} color={theme.colors.primary} track={theme.colors.surfaceMuted} />
              <View style={s.trendCaps}>
                <Text style={s.cap}>{formatWeightLbs(weightTrend[0]?.value)} lb</Text>
                <Text style={s.cap}>
                  {formatWeightLbs(weightTrend[weightTrend.length - 1]?.value)} lb
                </Text>
              </View>
            </View>
          ) : null}
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable onPress={() => setPhase("vitals")} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>{hasCheckin ? "Edit" : "Log today"}</Text>
          </Pressable>
          {questions.length ? (
            <Pressable
              onPress={() => {
                const firstUnanswered = questions.findIndex((q) => answers[q.id] == null);
                setIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
                setPhase("pulse");
              }}
              style={s.secondaryBtn}
            >
              <Text style={s.secondaryBtnText}>
                {Object.keys(answers).length ? "Edit pulse" : "Add pulse"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable onPress={onBack} hitSlop={12} style={{ alignSelf: "center", marginTop: 8 }}>
            <Text style={s.skipText}>Close</Text>
          </Pressable>
        </ScrollView>
      ) : phase === "vitals" ? (
        <View style={s.vitalsShell}>
          <ScrollView
            style={s.vitalsScroll}
            contentContainerStyle={s.vitalsBody}
            keyboardShouldPersistTaps="handled"
          >
            <View style={s.progressTrack}>
              <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
            </View>
            <View style={s.headerGroup}>
              <Text style={s.stepMeta}>Today</Text>
              <Text style={s.prompt}>Daily log</Text>
              <Text style={s.optionalHint}>
                Optional. Log it in 20 seconds, or skip for today.
              </Text>
              {healthPrefillSource ? (
                <Text style={s.healthPrefillHint}>
                  Prefilled from {healthPrefillSourceLabel(healthPrefillSource)}.
                  Edit anything that looks off.
                </Text>
              ) : null}
            </View>

            {/* Numbers — compact metric inputs */}
            <View style={s.sectionCard}>
              <View style={s.sectionHead}>
                <View style={s.sectionIconWrap}>
                  <Ionicons name="stats-chart-outline" size={16} color={theme.colors.primary} />
                </View>
                <View style={s.sectionHeadText}>
                  <Text style={s.sectionTitle}>Numbers</Text>
                  <Text style={s.sectionSub}>Weight and sleep</Text>
                </View>
              </View>
              <View style={s.metricInputs}>
                <View style={s.metricCell}>
                  <Text style={s.metricInputLabel}>Weight</Text>
                  <View style={s.metricInputRow}>
                    <TextInput
                      value={weight}
                      onChangeText={setWeight}
                      keyboardType="decimal-pad"
                      placeholder="175"
                      placeholderTextColor={theme.colors.textMuted}
                      style={s.metricInput}
                    />
                    <Text style={s.metricUnit}>lb</Text>
                  </View>
                </View>
                <View style={s.metricDivider} />
                <View style={s.metricCell}>
                  <Text style={s.metricInputLabel}>Sleep</Text>
                  <View style={s.metricInputRow}>
                    <TextInput
                      value={sleepHours}
                      onChangeText={setSleepHours}
                      keyboardType="decimal-pad"
                      placeholder="7.5"
                      placeholderTextColor={theme.colors.textMuted}
                      style={s.metricInput}
                    />
                    <Text style={s.metricUnit}>hr</Text>
                  </View>
                </View>
              </View>
            </View>

            {/* How you feel — 1-5 scales */}
            <View style={s.feelSection}>
              <View style={s.sectionHead}>
                <View style={[s.sectionIconWrap, s.sectionIconFeel]}>
                  <Ionicons name="heart-outline" size={16} color={theme.colors.primary} />
                </View>
                <View style={s.sectionHeadText}>
                  <Text style={s.sectionTitle}>How you feel</Text>
                  <Text style={s.sectionSub}>Tap 1-5 for each</Text>
                </View>
              </View>

              <View style={s.scaleCard}>
                <Text style={s.scaleQuestion}>How hungry are you?</Text>
                <View style={s.chipPair}>
                  {READINESS_SCALE.map((n) => {
                    const active = hunger === n;
                    return (
                      <Pressable
                        key={n}
                        onPress={() => setHunger(n)}
                        style={[s.chipFlex, active ? s.chipActive : null]}
                      >
                        <Text style={[s.chipText, active ? s.chipTextActive : null]}>{n}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={s.caps}>
                  <Text style={s.cap}>Not hungry</Text>
                  <Text style={s.cap}>Very hungry</Text>
                </View>
              </View>

              <View style={s.scaleCard}>
                <Text style={s.scaleQuestion}>How sore do you feel?</Text>
                <View style={s.chipPair}>
                  {READINESS_SCALE.map((n) => {
                    const active = soreness === n;
                    return (
                      <Pressable
                        key={n}
                        onPress={() => setSoreness(n)}
                        style={[s.chipFlex, active ? s.chipActive : null]}
                      >
                        <Text style={[s.chipText, active ? s.chipTextActive : null]}>{n}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={s.caps}>
                  <Text style={s.cap}>Fresh</Text>
                  <Text style={s.cap}>Very sore</Text>
                </View>
              </View>
            </View>

            {coaching ? (
              <View style={s.photosSection}>
                <View style={s.sectionHead}>
                  <View style={[s.sectionIconWrap, s.sectionIconPhotos]}>
                    <Ionicons name="camera-outline" size={16} color={theme.colors.textSecondary} />
                  </View>
                  <View style={s.sectionHeadText}>
                    <View style={s.sectionTitleRow}>
                      <Text style={s.sectionTitle}>Progress photos</Text>
                      <Text style={s.optionalBadge}>Optional</Text>
                    </View>
                    <Text style={s.sectionSub}>
                      Front, side, and back. Your coach can review these.
                    </Text>
                  </View>
                </View>
                <ProgressPhotoSlots
                  photos={photos}
                  onChange={setPhotos}
                  themeMode={themeMode}
                  disabled={saving}
                />
              </View>
            ) : null}

            {error ? <Text style={s.error}>{error}</Text> : null}
          </ScrollView>

          <View
            style={[
              s.stickyFooter,
              { paddingBottom: Math.max(insets.bottom, 10) },
            ]}
          >
            <Pressable
              disabled={saving}
              onPress={() => void persistVitals()}
              style={[s.primaryBtn, saving ? { opacity: 0.6 } : null]}
            >
              <Text style={s.primaryBtnText}>{saving ? "Saving…" : "Save"}</Text>
            </Pressable>
            <Pressable
              onPress={() => (hasCheckin ? setPhase("summary") : onBack())}
              disabled={saving}
              style={s.skipBtn}
            >
              <Text style={s.skipBtnText}>{hasCheckin ? "Cancel" : "Skip for today"}</Text>
            </Pressable>
          </View>
        </View>
      ) : !current ? (
        <View style={s.centered}>
          <Text style={s.doneBody}>Check-in saved.</Text>
          <Pressable onPress={() => setPhase("summary")} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>View / edit</Text>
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
                  setPhase("summary");
                  return;
                }
                setIndex((i) => i + 1);
              }}
              hitSlop={12}
              disabled={saving}
            >
              <Text style={s.skipText}>
                {index >= questions.length - 1 ? "Done" : "Skip"}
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

/** Minimal dependency-free sparkline: proportional vertical bars. */
function WeightSparkline({
  points,
  color,
  track,
}: {
  points: { recordedAt: string; value: number }[];
  color: string;
  track: string;
}) {
  const recent = points.slice(-14);
  const values = recent.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return (
    <View style={sparkStyles.row}>
      {recent.map((p, i) => {
        const ratio = (p.value - min) / span;
        const heightPct = 12 + ratio * 88;
        return (
          <View key={`${p.recordedAt}-${i}`} style={[sparkStyles.barTrack, { backgroundColor: track }]}>
            <View
              style={[sparkStyles.barFill, { height: `${heightPct}%`, backgroundColor: color }]}
            />
          </View>
        );
      })}
    </View>
  );
}

const sparkStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 4,
    height: 56,
  },
  barTrack: {
    flex: 1,
    height: "100%",
    borderRadius: 4,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  barFill: {
    width: "100%",
    borderRadius: 4,
  },
});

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
    vitalsShell: {
      flex: 1,
    },
    vitalsScroll: {
      flex: 1,
    },
    vitalsBody: {
      paddingHorizontal: 24,
      paddingTop: 12,
      paddingBottom: 16,
      gap: 22,
    },
    stickyFooter: {
      paddingHorizontal: 24,
      paddingTop: 10,
      gap: 10,
      backgroundColor: c.background,
    },
    headerGroup: {
      gap: 2,
    },
    sectionHead: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    sectionIconWrap: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.coachAccentSoft,
    },
    sectionIconFeel: {
      backgroundColor: c.surfaceStrong,
    },
    sectionIconPhotos: {
      backgroundColor: c.surfaceMuted,
    },
    sectionHeadText: {
      flex: 1,
      gap: 2,
      paddingTop: 2,
    },
    sectionTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexWrap: "wrap",
    },
    sectionTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      color: c.textPrimary,
    },
    sectionSub: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 17,
      color: c.textMuted,
    },
    optionalBadge: {
      fontFamily: F.semiBold,
      fontSize: 11,
      color: c.textMuted,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      overflow: "hidden",
    },
    sectionCard: {
      borderRadius: 18,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      padding: 14,
      gap: 14,
    },
    metricInputs: {
      flexDirection: "row",
      alignItems: "stretch",
      backgroundColor: c.surfaceMuted,
      borderRadius: 14,
      overflow: "hidden",
    },
    metricCell: {
      flex: 1,
      paddingHorizontal: 12,
      paddingVertical: 12,
      gap: 6,
    },
    metricDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: c.borderSoft,
      marginVertical: 10,
    },
    metricInputLabel: {
      fontFamily: F.semiBold,
      fontSize: 11,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    metricInputRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 4,
    },
    metricInput: {
      flex: 1,
      minWidth: 0,
      padding: 0,
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.4,
      color: c.textPrimary,
    },
    metricUnit: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
    },
    feelSection: {
      gap: 10,
    },
    scaleCard: {
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 12,
    },
    scaleQuestion: {
      fontFamily: F.semiBold,
      fontSize: 15,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    photosSection: {
      gap: 12,
    },
    metricGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      marginBottom: 8,
    },
    metricBox: {
      width: "47%",
      flexGrow: 1,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 4,
    },
    metricLabel: {
      fontFamily: F.semiBold,
      fontSize: 11,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    metricValue: {
      fontFamily: F.bold,
      fontSize: 18,
      color: c.textPrimary,
    },
    trendCard: {
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      padding: 14,
      gap: 10,
      marginBottom: 4,
    },
    trendHead: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
    },
    trendTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    trendDelta: {
      fontFamily: F.bold,
      fontSize: 12,
    },
    trendCaps: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    secondaryBtn: {
      marginTop: 4,
      minWidth: 160,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      paddingHorizontal: 24,
      alignSelf: "stretch",
    },
    secondaryBtnText: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: c.textPrimary,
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
      fontSize: 26,
      lineHeight: 32,
      color: c.textPrimary,
      letterSpacing: -0.4,
    },
    chipPair: {
      flexDirection: "row",
      gap: 8,
    },
    chipFlex: {
      flex: 1,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surface,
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
    optionalHint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      marginTop: 4,
    },
    healthPrefillHint: {
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 17,
      color: c.primaryBright,
      marginTop: 8,
    },
    skipBtn: {
      alignSelf: "stretch",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 6,
    },
    skipBtnText: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textSecondary,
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
