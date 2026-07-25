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
  uploadDailyCheckinMedia,
  type DailyPulseQuestion,
  type WeeklyCheckInPhoto,
} from "../../lib/api";
import {
  ProgressPhotoSlots,
  PROGRESS_PHOTO_ANGLES,
  angledPhotosList,
  type AngledPickedPhoto,
  type ProgressPhotoAngle,
} from "../coaching/ProgressPhotoSlots";
import {
  CheckInVideoSlot,
  type CheckinVideoValue,
} from "../coaching/CheckInVideoSlot";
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
  { id: "modified", label: "Mod" },
  { id: "skipped", label: "Skip" },
  { id: "rest_day", label: "Rest" },
];

type Phase = "summary" | "vitals" | "pulse" | "done";

/**
 * Daily check-in: one per day — view/edit weight, steps, cardio, strength,
 * then optional pulse taps.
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
  const [hasCheckin, setHasCheckin] = useState(false);

  const [weight, setWeight] = useState("");
  const [steps, setSteps] = useState("");
  const [strength, setStrength] = useState<string | null>(null);
  const [cardioMinutes, setCardioMinutes] = useState("");
  const [didCardio, setDidCardio] = useState<boolean | null>(null);
  const [photos, setPhotos] = useState<
    Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>>
  >({});
  const [video, setVideo] = useState<CheckinVideoValue | null>(null);

  const applyCheckinPhotos = useCallback((row: Record<string, unknown> | null) => {
    if (!row) {
      setPhotos({});
      setVideo(null);
      return;
    }
    const next: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>> = {};
    let nextVideo: CheckinVideoValue | null = null;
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
          if (kind === "video" && url) {
            const durationRaw = (item as { duration_sec?: number }).duration_sec;
            nextVideo = {
              uri: url,
              remote: true,
              durationSec:
                durationRaw != null && Number.isFinite(durationRaw)
                  ? durationRaw
                  : 10,
            };
            continue;
          }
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
    setVideo(nextVideo);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDailyCheckinToday(accessToken);
      setQuestions(data.questions ?? []);
      setAnswers(data.answers ?? {});
      const row = data.checkin;
      if (row) {
        setHasCheckin(true);
        if (row.weight != null) setWeight(String(row.weight));
        if (row.daily_steps != null) setSteps(String(row.daily_steps));
        if (typeof row.workout_completed === "string") {
          setStrength(row.workout_completed);
        }
        applyCheckinPhotos(row as Record<string, unknown>);
        setPhase("summary");
      } else {
        setHasCheckin(false);
        setPhase("vitals");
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
  }, [accessToken, applyCheckinPhotos]);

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
      if (video) {
        if (video.remote) {
          photoUrls.push({
            url: video.uri,
            kind: "video",
            duration_sec: video.durationSec,
          });
        } else {
          const uploaded = await uploadDailyCheckinMedia(accessToken, {
            uri: video.uri,
            mimeType: video.mimeType,
            durationSec: video.durationSec,
            kind: "video",
          });
          photoUrls.push(uploaded);
        }
      }
      const firstPhoto = photoUrls.find((e) => (e.kind ?? "photo") !== "video");
      await submitCoachingCheckin(accessToken, {
        weight: weightN,
        daily_steps: stepsN,
        workout_completed: strength ?? undefined,
        cardio_minutes: cardioN,
        cardio_modality: didCardio === true ? "other" : undefined,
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

  const strengthLabel = (() => {
    switch (strength) {
      case "yes":
        return "Yes";
      case "modified":
        return "Modified";
      case "skipped":
        return "Skipped";
      case "rest_day":
        return "Rest";
      default:
        return strength ? strength : "—";
    }
  })();

  if (phase === "done") {
    return (
      <View style={[s.root, { backgroundColor: theme.colors.background }]}>
        <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />
        <View style={s.centered}>
          <Text style={s.doneTitle}>Saved</Text>
          <Text style={s.doneBody}>One check-in per day — you can edit anytime.</Text>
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
      <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />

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
              <Text style={s.metricValue}>{weight.trim() ? `${weight} lb` : "—"}</Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Steps</Text>
              <Text style={s.metricValue}>{steps.trim() || "—"}</Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Cardio</Text>
              <Text style={s.metricValue}>
                {didCardio === true && cardioMinutes.trim()
                  ? `${cardioMinutes}m`
                  : didCardio === false
                    ? "None"
                    : "—"}
              </Text>
            </View>
            <View style={s.metricBox}>
              <Text style={s.metricLabel}>Strength</Text>
              <Text style={s.metricValue}>{strengthLabel}</Text>
            </View>
          </View>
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
          <View style={s.headerGroup}>
            <Text style={s.stepMeta}>Today</Text>
            <Text style={s.prompt}>Daily log</Text>
          </View>

          <View style={s.fieldRow}>
            <View style={s.fieldHalf}>
              <Text style={s.fieldLabel}>Weight (lb)</Text>
              <TextInput
                value={weight}
                onChangeText={setWeight}
                keyboardType="decimal-pad"
                placeholder="175"
                placeholderTextColor={theme.colors.textMuted}
                style={s.input}
              />
            </View>
            <View style={s.fieldHalf}>
              <Text style={s.fieldLabel}>Steps</Text>
              <TextInput
                value={steps}
                onChangeText={setSteps}
                keyboardType="number-pad"
                placeholder="8500"
                placeholderTextColor={theme.colors.textMuted}
                style={s.input}
              />
            </View>
          </View>

          <View style={s.fieldGroup}>
            <Text style={s.fieldLabel}>Strength</Text>
            <View style={s.chipGrid}>
              {STRENGTH_OPTIONS.map((opt) => {
                const active = strength === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setStrength(opt.id)}
                    style={[s.chipCell, active ? s.chipActive : null]}
                  >
                    <Text style={[s.chipText, active ? s.chipTextActive : null]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={s.fieldGroup}>
            <Text style={s.fieldLabel}>Cardio</Text>
            <View style={s.chipPair}>
              {[
                { v: true, label: "Yes" },
                { v: false, label: "No" },
              ].map((opt) => {
                const active = didCardio === opt.v;
                return (
                  <Pressable
                    key={String(opt.v)}
                    onPress={() => setDidCardio(opt.v)}
                    style={[s.chipFlex, active ? s.chipActive : null]}
                  >
                    <Text style={[s.chipText, active ? s.chipTextActive : null]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {didCardio === true ? (
              <TextInput
                value={cardioMinutes}
                onChangeText={setCardioMinutes}
                keyboardType="number-pad"
                placeholder="Minutes"
                placeholderTextColor={theme.colors.textMuted}
                style={s.input}
              />
            ) : null}
          </View>

          <View style={s.fieldGroup}>
            <Text style={s.fieldLabel}>Progress photos (optional)</Text>
            <ProgressPhotoSlots
              photos={photos}
              onChange={setPhotos}
              themeMode={themeMode}
              disabled={saving}
              hint="Front, side, and back — your coach can review these on your profile."
            />
          </View>

          <View style={s.fieldGroup}>
            <Text style={s.fieldLabel}>Progress video (optional)</Text>
            <CheckInVideoSlot
              value={video}
              onChange={setVideo}
              themeMode={themeMode}
              disabled={saving}
            />
          </View>

          {error ? <Text style={s.error}>{error}</Text> : null}

          <Pressable
            disabled={saving}
            onPress={() => void persistVitals()}
            style={[s.primaryBtn, saving ? { opacity: 0.6 } : null]}
          >
            <Text style={s.primaryBtnText}>{saving ? "Saving…" : "Save"}</Text>
          </Pressable>
          {hasCheckin ? (
            <Pressable
              onPress={() => setPhase("summary")}
              hitSlop={12}
              disabled={saving}
              style={{ alignSelf: "center", marginTop: 4 }}
            >
              <Text style={s.skipText}>Cancel</Text>
            </Pressable>
          ) : null}
        </ScrollView>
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
      gap: 20,
    },
    headerGroup: {
      gap: 2,
    },
    fieldGroup: {
      gap: 10,
    },
    fieldRow: {
      flexDirection: "row",
      gap: 12,
    },
    fieldHalf: {
      flex: 1,
      gap: 8,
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
    fieldLabel: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.6,
    },
    input: {
      height: 46,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      fontFamily: F.medium,
      fontSize: 16,
      color: c.textPrimary,
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chipPair: {
      flexDirection: "row",
      gap: 8,
    },
    chipCell: {
      flexGrow: 1,
      flexBasis: "40%",
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    chipFlex: {
      flex: 1,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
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
