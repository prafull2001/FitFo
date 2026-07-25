import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getWeeklyCheckInStatus,
  listWeeklyCheckIns,
  submitWeeklyCheckIn,
  updateWeeklyCheckIn,
  type WeeklyCheckInHistoryItem,
  type WeeklyCheckInQuestionnaire,
  type WeeklyCheckInStatus,
  type WeeklyCheckInPhoto,
} from "../../lib/api";
import { checkInFrequencyLabel } from "../../lib/coachHub";
import { latestWeight, sinceStartDelta, weeksIn } from "../../lib/checkInHistory";
import {
  ProgressPhotoSlots,
  PROGRESS_PHOTO_ANGLES,
  allProgressPhotosFilled,
  angledPhotosList,
  type AngledPickedPhoto,
  type ProgressPhotoAngle,
} from "../coaching/ProgressPhotoSlots";
import {
  CheckInVideoSlot,
  type CheckinVideoValue,
} from "../coaching/CheckInVideoSlot";
import { HubScreenHeader } from "./HubScreenHeader";
import { CheckInHubScreen } from "./CheckInHubScreen";

interface WeeklyCheckInScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted: () => void;
  /** A few workouts from the client's program, shown as favorite-workout options. */
  workouts?: { name: string; lifts: string[] }[];
}

interface CheckInRecap {
  photoCount: number;
  weightNow: number | null;
  sinceStart: number | null;
  weeksInCount: number;
  nextWeekFocus: string;
}

/** hub = landing (trend + photos), form = the two-stage wizard, summary = success recap. */
type ScreenMode = "hub" | "form" | "summary";
type FormKind = "create" | "edit";

const BODY_PAIN_OPTIONS = [
  { id: "lower_back", label: "Lower back" },
  { id: "knee", label: "Knee" },
  { id: "shoulder", label: "Shoulder" },
  { id: "hip", label: "Hip" },
  { id: "elbow", label: "Elbow" },
] as const;

const PAIN_OTHER_ID = "other";
const PAIN_OTHER_PREFIX = "other: ";

// Stage 1: photos + weight. Stage 2: objective recap (read-only) then subjective only.
type StepId =
  | "photos"
  | "weight"
  | "week_summary"
  | "energy"
  | "stress"
  | "hunger"
  | "sleep"
  | "soreness"
  | "pain"
  | "illness"
  | "digestion"
  | "menstrual"
  | "wins"
  | "struggles"
  | "improve"
  | "questions";

const STAGE1_IDS: StepId[] = ["photos", "weight"];
const STAGE2_BASE_IDS: StepId[] = [
  "week_summary",
  "energy",
  "stress",
  "hunger",
  "sleep",
  "soreness",
  "pain",
  "illness",
  "digestion",
  "wins",
  "struggles",
  "improve",
  "questions",
];

function stage2Ids(showMenstrual: boolean): StepId[] {
  if (!showMenstrual) return STAGE2_BASE_IDS;
  const ids = [...STAGE2_BASE_IDS];
  const digIdx = ids.indexOf("digestion");
  ids.splice(digIdx + 1, 0, "menstrual");
  return ids;
}

const AUTO_ADVANCE_IDS: StepId[] = [
  "energy",
  "stress",
  "hunger",
  "sleep",
  "soreness",
  "illness",
];

const OPTIONAL_IDS: StepId[] = ["digestion", "menstrual"];

const STEP_META: Record<StepId, { title: string; subtitle?: string }> = {
  photos: {
    title: "Add progress photos",
    subtitle:
      "Front, side, and back. You can cover your face — take them fasted, first thing in the morning.",
  },
  weight: {
    title: "What's your current weight?",
  },
  week_summary: {
    title: "Your week at a glance",
    subtitle: "FitFo calculated this from your logs. Confirm and continue.",
  },
  energy: { title: "How was your energy?", subtitle: "1 = low, 5 = high." },
  stress: { title: "How was your stress?", subtitle: "1 = low, 5 = high." },
  hunger: { title: "How was your hunger?", subtitle: "1 = low, 5 = high." },
  sleep: { title: "How was your sleep quality?", subtitle: "1 = poor, 5 = great." },
  soreness: { title: "How sore are you?", subtitle: "1 = low, 5 = high." },
  pain: {
    title: "Any pain or injury?",
    subtitle: "Pick no pain, or select all that apply.",
  },
  illness: { title: "Were you sick this week?" },
  digestion: {
    title: "Any digestion notes?",
    subtitle: "Optional — bloating, constipation, or anything useful for your coach.",
  },
  menstrual: {
    title: "Any menstrual-cycle effects?",
    subtitle: "Optional — only share what you want your coach to know.",
  },
  wins: {
    title: "Biggest wins",
    subtitle: "What went well this week?",
  },
  struggles: {
    title: "Biggest struggles",
    subtitle: "What got in the way?",
  },
  improve: {
    title: "What do you want to improve?",
  },
  questions: {
    title: "Questions for your coach",
    subtitle: "Optional notes are fine — ask anything you need.",
  },
};

/** A single 1–5 rating scale that advances as soon as a value is tapped. */
function RatingScale({
  value,
  onPick,
  themeMode,
  disabled,
}: {
  value: number | null;
  onPick: (n: number) => void;
  themeMode: ThemeMode;
  disabled?: boolean;
}) {
  const s = createStyles(themeMode);
  return (
    <View style={{ gap: 10 }}>
      <View style={s.ratingScale}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            disabled={disabled}
            onPress={() => onPick(n)}
            style={[s.ratingScaleBtn, value === n ? s.ratingScaleBtnActive : null]}
          >
            <Text style={[s.ratingScaleText, value === n ? s.ratingScaleTextActive : null]}>
              {n}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={s.ratingCaps}>
        <Text style={s.ratingCap}>Low</Text>
        <Text style={s.ratingCap}>High</Text>
      </View>
    </View>
  );
}

function SelectOption({
  label,
  selected,
  onPress,
  disabled,
  themeMode,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  themeMode: ThemeMode;
}) {
  const s = createStyles(themeMode);
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[s.optionRow, selected ? s.optionRowActive : null]}
    >
      <View style={[s.optionRadio, selected ? s.optionRadioActive : null]}>
        {selected ? <View style={s.optionRadioDot} /> : null}
      </View>
      <Text style={[s.optionLabel, selected ? s.optionLabelActive : null]}>{label}</Text>
    </Pressable>
  );
}

export function WeeklyCheckInScreen({
  accessToken,
  coachId,
  coachName,
  themeMode,
  onBack,
  onSubmitted,
  workouts = [],
}: WeeklyCheckInScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();
  const bottomInset = insets.bottom;

  const [status, setStatus] = useState<WeeklyCheckInStatus | null>(null);
  const [history, setHistory] = useState<WeeklyCheckInHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [screenMode, setScreenMode] = useState<ScreenMode>("hub");
  const [formKind, setFormKind] = useState<FormKind>("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [weight, setWeight] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<
    Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>>
  >({});
  const [video, setVideo] = useState<CheckinVideoValue | null>(null);
  const [painFlags, setPainFlags] = useState<string[]>([]);
  const [painOtherText, setPainOtherText] = useState("");
  const [energyLevel, setEnergyLevel] = useState<number | null>(null);
  const [stressLevel, setStressLevel] = useState<number | null>(null);
  const [hungerLevel, setHungerLevel] = useState<number | null>(null);
  const [sleepQuality, setSleepQuality] = useState<number | null>(null);
  const [sorenessLevel, setSorenessLevel] = useState<number | null>(null);
  const [illnessThisWeek, setIllnessThisWeek] = useState<boolean | null>(null);
  const [digestionNotes, setDigestionNotes] = useState("");
  const [menstrualEffects, setMenstrualEffects] = useState("");
  const [biggestWins, setBiggestWins] = useState("");
  const [biggestStruggles, setBiggestStruggles] = useState("");
  const [wantToImprove, setWantToImprove] = useState("");
  const [questionsForCoach, setQuestionsForCoach] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [recap, setRecap] = useState<CheckInRecap | null>(null);

  const weekPrefill = status?.week_prefill ?? null;
  const showMenstrual = Boolean(weekPrefill?.show_menstrual_prompt);
  const STAGE2_IDS = stage2Ids(showMenstrual);
  const STEP_IDS: StepId[] = [...STAGE1_IDS, ...STAGE2_IDS];

  const refresh = useCallback(async () => {
    const [data, hist] = await Promise.all([
      getWeeklyCheckInStatus(accessToken, coachId),
      listWeeklyCheckIns(accessToken, coachId).catch(
        () => [] as WeeklyCheckInHistoryItem[],
      ),
    ]);
    setStatus(data);
    setHistory(hist);
    return { status: data, history: hist };
  }, [accessToken, coachId]);

  useEffect(() => {
    let cancelled = false;
    refresh()
      .catch(() => {
        if (!cancelled) setStatus(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const intervalDays = status?.interval_days ?? 7;
  const screenTitle =
    intervalDays === 7 ? "Weekly Check-In" : `${checkInFrequencyLabel(intervalDays)} Check-In`;

  const resetForm = () => {
    const prefillWeight = weekPrefill?.latest_weight_lbs;
    setWeight(
      prefillWeight != null && Number.isFinite(prefillWeight) ? String(prefillWeight) : "",
    );
    setNotes("");
    setPhotos({});
    setVideo(null);
    setPainFlags([]);
    setPainOtherText("");
    setEnergyLevel(null);
    setStressLevel(null);
    setHungerLevel(null);
    setSleepQuality(null);
    setSorenessLevel(null);
    setIllnessThisWeek(null);
    setDigestionNotes("");
    setMenstrualEffects("");
    setBiggestWins("");
    setBiggestStruggles("");
    setWantToImprove("");
    setQuestionsForCoach("");
    setEditingId(null);
    setError(null);
    setStepIndex(0);
  };

  const buildQuestionnaire = (): WeeklyCheckInQuestionnaire => {
    const painParts = painFlags
      .filter((p) => p !== "none" && p !== PAIN_OTHER_ID)
      .map((p) => p);
    if (painFlags.includes(PAIN_OTHER_ID) && painOtherText.trim()) {
      painParts.push(`${PAIN_OTHER_PREFIX}${painOtherText.trim()}`);
    }
    return {
      pain_this_week: painParts,
      energy_level: energyLevel ?? undefined,
      stress_level: stressLevel ?? undefined,
      hunger_level: hungerLevel ?? undefined,
      sleep_quality: sleepQuality ?? undefined,
      soreness_level: sorenessLevel ?? undefined,
      illness_this_week: illnessThisWeek ?? undefined,
      digestion_notes: digestionNotes.trim() || undefined,
      menstrual_cycle_effects: menstrualEffects.trim() || undefined,
      biggest_wins: biggestWins.trim() || undefined,
      biggest_struggles: biggestStruggles.trim() || undefined,
      want_to_improve: wantToImprove.trim() || undefined,
      questions_for_coach: questionsForCoach.trim() || undefined,
    };
  };

  const togglePain = (id: string) => {
    if (id === "none") {
      setPainFlags(["none"]);
      setPainOtherText("");
      return;
    }
    if (id === PAIN_OTHER_ID) {
      const isOn = painFlags.includes(PAIN_OTHER_ID);
      if (isOn) {
        setPainFlags(painFlags.filter((p) => p !== PAIN_OTHER_ID));
        setPainOtherText("");
      } else {
        setPainFlags([...painFlags.filter((p) => p !== "none"), PAIN_OTHER_ID]);
      }
      return;
    }
    setPainFlags((prev) => {
      const withoutNone = prev.filter((p) => p !== "none");
      return withoutNone.includes(id)
        ? withoutNone.filter((p) => p !== id)
        : [...withoutNone, id];
    });
  };

  const painStepComplete = (() => {
    if (painFlags.includes("none")) return true;
    const hasBody = painFlags.some((p) => p !== "none" && p !== PAIN_OTHER_ID);
    const hasOther = painFlags.includes(PAIN_OTHER_ID) && painOtherText.trim().length > 0;
    return hasBody || hasOther;
  })();

  const photosComplete = allProgressPhotosFilled(photos);
  const weightValid = (() => {
    const parsed = Number(weight.trim());
    return weight.trim().length > 0 && Number.isFinite(parsed) && parsed > 0;
  })();

  // Required steps must be answered; optional steps can always advance.
  const stepComplete = (id: StepId): boolean => {
    if (OPTIONAL_IDS.includes(id)) return true;
    switch (id) {
      case "photos":
        return photosComplete;
      case "weight":
        return weightValid;
      case "week_summary":
        return true;
      case "pain":
        return painStepComplete;
      case "energy":
        return energyLevel != null;
      case "stress":
        return stressLevel != null;
      case "hunger":
        return hungerLevel != null;
      case "sleep":
        return sleepQuality != null;
      case "soreness":
        return sorenessLevel != null;
      case "illness":
        return illnessThisWeek != null;
      case "wins":
        return biggestWins.trim().length > 0;
      case "struggles":
        return biggestStruggles.trim().length > 0;
      case "improve":
        return wantToImprove.trim().length > 0;
      case "questions":
        return true;
      default:
        return true;
    }
  };

  const canSubmit = !submitting && STEP_IDS.every((id) => stepComplete(id));

  const stepId = STEP_IDS[stepIndex] ?? "photos";
  const isLastStep = stepIndex === STEP_IDS.length - 1;
  const inStage1 = STAGE1_IDS.includes(stepId);

  const goNext = () => {
    if (!stepComplete(stepId)) {
      if (stepId === "photos") {
        setError("Add front, side, and back photos to continue.");
      } else if (stepId === "weight") {
        setError("Enter your current weight to continue.");
      } else {
        setError("Answer this question to continue.");
      }
      return;
    }
    setError(null);
    setStepIndex((i) => Math.min(i + 1, STEP_IDS.length - 1));
  };

  const goPrev = () => {
    setError(null);
    setStepIndex((i) => Math.max(i - 1, 0));
  };

  const pickRating = (n: number) => {
    if (stepId === "energy") setEnergyLevel(n);
    else if (stepId === "stress") setStressLevel(n);
    else if (stepId === "hunger") setHungerLevel(n);
    else if (stepId === "sleep") setSleepQuality(n);
    else if (stepId === "soreness") setSorenessLevel(n);
    goNext();
  };

  const startCheckIn = () => {
    resetForm();
    setFormKind("create");
    setScreenMode("form");
  };

  const handleHeaderBack = () => {
    if (screenMode === "form") {
      if (stepIndex > 0) {
        goPrev();
        return;
      }
      setScreenMode("hub");
      return;
    }
    if (screenMode === "summary") {
      setScreenMode("hub");
      return;
    }
    onBack();
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const parsedWeight = weight.trim() ? Number(weight.trim()) : null;
      const angled = angledPhotosList(photos);
      const buildRetainedPhotos = (): WeeklyCheckInPhoto[] => {
        const retained: WeeklyCheckInPhoto[] = angled
          .filter((photo) => photo.remote)
          .map((photo) => ({ url: photo.uri, angle: photo.angle, kind: "photo" as const }));
        if (video?.remote) {
          retained.push({
            url: video.uri,
            kind: "video",
            duration_sec: video.durationSec,
          });
        }
        return retained;
      };
      if (formKind === "edit" && editingId) {
        const newPhotos = angled.filter((photo) => !photo.remote);
        const retained = buildRetainedPhotos();
        await updateWeeklyCheckIn(accessToken, {
          checkinId: editingId,
          weight: parsedWeight,
          notes,
          questionnaire: buildQuestionnaire(),
          retainedPhotos: retained,
          photos: newPhotos.length
            ? newPhotos.map((photo) => ({
                uri: photo.uri,
                mimeType: photo.mimeType,
                angle: photo.angle,
              }))
            : undefined,
          video:
            video && !video.remote
              ? {
                  uri: video.uri,
                  mimeType: video.mimeType,
                  durationSec: video.durationSec,
                }
              : undefined,
        });
      } else {
        await submitWeeklyCheckIn(accessToken, {
          coachId,
          weight: parsedWeight,
          notes,
          questionnaire: buildQuestionnaire(),
          photos: angled.map((photo) => ({
            uri: photo.uri,
            mimeType: photo.mimeType,
            angle: photo.angle,
          })),
          video: video
            ? {
                uri: video.uri,
                mimeType: video.mimeType,
                durationSec: video.durationSec,
              }
            : null,
        });
      }
      onSubmitted();
      // Re-pull so the recap and the hub reflect the submission just made.
      const fresh = await refresh().catch(() => ({ status, history }));
      const freshHistory = fresh.history;
      setRecap({
        photoCount: PROGRESS_PHOTO_ANGLES.length,
        weightNow: latestWeight(freshHistory) ?? parsedWeight,
        sinceStart: sinceStartDelta(freshHistory),
        weeksInCount: weeksIn(freshHistory) || 1,
        nextWeekFocus: wantToImprove.trim(),
      });
      setScreenMode("summary");
      resetForm();
    } catch (e) {
      const message =
        e instanceof Error && e.message ? e.message : "Couldn't save your check-in. Try again.";
      if (message.includes("already_submitted_today")) {
        setError("You already submitted a check-in today.");
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const weightHintDelta = sinceStartDelta(history);

  const renderStepContent = () => {
    switch (stepId) {
      case "photos":
        return (
          <View style={{ gap: 20 }}>
            <ProgressPhotoSlots
              photos={photos}
              onChange={setPhotos}
              themeMode={themeMode}
              disabled={submitting}
            />
            <CheckInVideoSlot
              value={video}
              onChange={setVideo}
              themeMode={themeMode}
              disabled={submitting}
            />
          </View>
        );
      case "weight":
        return (
          <View style={{ gap: 16 }}>
            <View style={s.inputWithSuffix}>
              <TextInput
                value={weight}
                onChangeText={setWeight}
                placeholder="e.g. 182"
                placeholderTextColor={theme.colors.textMuted}
                keyboardType="decimal-pad"
                style={s.inputInner}
                editable={!submitting}
                autoFocus
              />
              <Text style={s.inputSuffix}>lbs</Text>
            </View>
            {weightHintDelta != null ? (
              <View style={s.weightHint}>
                <Ionicons
                  name={weightHintDelta < 0 ? "trending-down" : "trending-up"}
                  size={18}
                  color={weightHintDelta < 0 ? theme.colors.success : theme.colors.textSecondary}
                />
                <Text style={s.weightHintText}>
                  {weightHintDelta < 0 ? "Down " : "Up "}
                  <Text
                    style={[
                      s.weightHintStrong,
                      {
                        color:
                          weightHintDelta < 0 ? theme.colors.success : theme.colors.textPrimary,
                      },
                    ]}
                  >
                    {Math.abs(weightHintDelta)} lbs
                  </Text>{" "}
                  since your first check-in.
                </Text>
              </View>
            ) : null}
          </View>
        );
      case "week_summary": {
        const planned = weekPrefill?.workouts_planned ?? 0;
        const completed = weekPrefill?.workouts_completed ?? 0;
        const adherence = weekPrefill?.adherence_workout_pct;
        const delta = weekPrefill?.weight_change_lbs;
        return (
          <View style={s.summaryCard}>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Workouts</Text>
              <Text style={s.summaryValue}>
                {completed}/{planned}
                {adherence != null ? ` · ${adherence}%` : ""}
              </Text>
            </View>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Avg calories</Text>
              <Text style={s.summaryValue}>
                {weekPrefill?.avg_calories != null ? Math.round(weekPrefill.avg_calories) : "—"}
              </Text>
            </View>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Avg protein</Text>
              <Text style={s.summaryValue}>
                {weekPrefill?.avg_protein_g != null
                  ? `${Math.round(weekPrefill.avg_protein_g)}g`
                  : "—"}
              </Text>
            </View>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Avg steps</Text>
              <Text style={s.summaryValue}>
                {weekPrefill?.avg_steps != null
                  ? Math.round(weekPrefill.avg_steps).toLocaleString()
                  : "—"}
              </Text>
            </View>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Latest weight</Text>
              <Text style={s.summaryValue}>
                {weekPrefill?.latest_weight_lbs != null
                  ? `${weekPrefill.latest_weight_lbs} lbs`
                  : "—"}
                {delta != null
                  ? ` (${delta > 0 ? "+" : ""}${delta} vs last check-in)`
                  : ""}
              </Text>
            </View>
          </View>
        );
      }
      case "pain": {
        const noneSelected = painFlags.includes("none");
        const otherSelected = painFlags.includes(PAIN_OTHER_ID);
        return (
          <View style={s.painWrap}>
            <Pressable
              disabled={submitting}
              onPress={() => togglePain("none")}
              style={[s.painNoneBtn, noneSelected ? s.painNoneBtnActive : null]}
            >
              <Text style={[s.painNoneText, noneSelected ? s.painNoneTextActive : null]}>
                No pain
              </Text>
              <Text style={[s.painNoneSub, noneSelected ? s.painNoneSubActive : null]}>
                Feeling good this week
              </Text>
            </Pressable>

            <Text style={s.painSectionLabel}>Where does it hurt?</Text>
            <View style={s.chipGrid}>
              {BODY_PAIN_OPTIONS.map((opt) => {
                const active = painFlags.includes(opt.id);
                return (
                  <Pressable
                    key={opt.id}
                    disabled={submitting}
                    onPress={() => togglePain(opt.id)}
                    style={[s.chip, active ? s.chipActive : null]}
                  >
                    <Text style={[s.chipText, active ? s.chipTextActive : null]}>{opt.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              disabled={submitting}
              onPress={() => togglePain(PAIN_OTHER_ID)}
              style={[s.painOtherBtn, otherSelected ? s.chipActive : null]}
            >
              <Text style={[s.chipText, otherSelected ? s.chipTextActive : null]}>Other</Text>
            </Pressable>
            {otherSelected ? (
              <TextInput
                value={painOtherText}
                onChangeText={setPainOtherText}
                placeholder="Describe the pain or area…"
                placeholderTextColor={theme.colors.textMuted}
                style={s.input}
                editable={!submitting}
                autoFocus
              />
            ) : null}
          </View>
        );
      }
      case "energy":
        return (
          <RatingScale
            value={energyLevel}
            onPick={pickRating}
            themeMode={themeMode}
            disabled={submitting}
          />
        );
      case "stress":
        return (
          <RatingScale
            value={stressLevel}
            onPick={pickRating}
            themeMode={themeMode}
            disabled={submitting}
          />
        );
      case "hunger":
        return (
          <RatingScale
            value={hungerLevel}
            onPick={pickRating}
            themeMode={themeMode}
            disabled={submitting}
          />
        );
      case "sleep":
        return (
          <RatingScale
            value={sleepQuality}
            onPick={pickRating}
            themeMode={themeMode}
            disabled={submitting}
          />
        );
      case "soreness":
        return (
          <RatingScale
            value={sorenessLevel}
            onPick={pickRating}
            themeMode={themeMode}
            disabled={submitting}
          />
        );
      case "illness":
        return (
          <View style={s.optionList}>
            <SelectOption
              label="No"
              selected={illnessThisWeek === false}
              disabled={submitting}
              themeMode={themeMode}
              onPress={() => {
                setIllnessThisWeek(false);
                goNext();
              }}
            />
            <SelectOption
              label="Yes"
              selected={illnessThisWeek === true}
              disabled={submitting}
              themeMode={themeMode}
              onPress={() => {
                setIllnessThisWeek(true);
                goNext();
              }}
            />
          </View>
        );
      case "digestion":
        return (
          <TextInput
            value={digestionNotes}
            onChangeText={setDigestionNotes}
            placeholder="Optional notes…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "menstrual":
        return (
          <TextInput
            value={menstrualEffects}
            onChangeText={setMenstrualEffects}
            placeholder="Optional — cycle timing, symptoms, energy impact…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "wins":
        return (
          <TextInput
            value={biggestWins}
            onChangeText={setBiggestWins}
            placeholder="Consistency, PRs, better sleep…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "struggles":
        return (
          <TextInput
            value={biggestStruggles}
            onChangeText={setBiggestStruggles}
            placeholder="Travel, stress, missed sessions…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "improve":
        return (
          <TextInput
            value={wantToImprove}
            onChangeText={setWantToImprove}
            placeholder="What should we focus on next?"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "questions":
        return (
          <TextInput
            value={questionsForCoach}
            onChangeText={(text) => {
              setQuestionsForCoach(text);
              setNotes(text);
            }}
            placeholder="Ask your coach anything (optional)…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      default:
        return null;
    }
  };

  const renderFooter = () => {
    // Stage 1 (photos, weight): full-width Continue.
    if (inStage1) {
      const enabled = stepComplete(stepId);
      return (
        <View style={[s.footer, { paddingBottom: 16 + bottomInset }]}>
          <Pressable
            disabled={!enabled}
            onPress={goNext}
            style={[s.submitBtn, !enabled ? s.submitBtnDisabled : null]}
          >
            <Text style={s.submitText}>Continue</Text>
          </Pressable>
        </View>
      );
    }
    // Final page: submit the whole check-in.
    if (isLastStep) {
      return (
        <View style={[s.footer, { paddingBottom: 16 + bottomInset }]}>
          <Pressable
            disabled={!canSubmit}
            onPress={() => void submit()}
            style={[s.submitBtn, !canSubmit ? s.submitBtnDisabled : null]}
          >
            {submitting ? (
              <ActivityIndicator color={themeMode === "dark" ? "#1a1208" : "#fff"} />
            ) : (
              <Text style={s.submitText}>
                {formKind === "edit" ? "Save changes" : "Submit check-in"}
              </Text>
            )}
          </Pressable>
        </View>
      );
    }
    // Single-choice pages advance on tap — no button.
    if (AUTO_ADVANCE_IDS.includes(stepId)) {
      return null;
    }
    // Week summary + optional text pages: Continue / Skip / Next.
    const optional = OPTIONAL_IDS.includes(stepId);
    const enabled = stepComplete(stepId);
    const label =
      stepId === "week_summary" ? "Continue" : optional ? "Skip" : "Next";
    return (
      <View style={[s.pillFooter, { paddingBottom: 16 + bottomInset }]}>
        <Pressable
          disabled={!enabled && !optional}
          onPress={goNext}
          style={[s.nextPill, !enabled && !optional ? s.nextPillDisabled : null]}
          accessibilityRole="button"
        >
          <Text style={s.nextPillText}>{label}</Text>
          <Ionicons
            name="arrow-forward"
            size={16}
            color={themeMode === "dark" ? "#1a1208" : "#fff"}
          />
        </Pressable>
      </View>
    );
  };

  const progress = (stepIndex + 1) / STEP_IDS.length;
  const stageCaption = inStage1
    ? `Stage 1 · ${STAGE1_IDS.indexOf(stepId) + 1} of ${STAGE1_IDS.length}`
    : `Stage 2 · ${STAGE2_IDS.indexOf(stepId) + 1} of ${STAGE2_IDS.length}`;

  const headerTitle = screenMode === "hub" ? "Check-in" : screenTitle;

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title={headerTitle} onBack={handleHeaderBack} />
      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : screenMode === "hub" ? (
        <CheckInHubScreen
          themeMode={themeMode}
          status={status}
          history={history}
          onStart={startCheckIn}
          bottomInset={bottomInset}
        />
      ) : screenMode === "summary" ? (
        <ScrollView
          contentContainerStyle={[s.content, { paddingBottom: 28 + bottomInset }]}
          showsVerticalScrollIndicator={false}
        >
          <SubmittedView
            coachName={coachName}
            themeMode={themeMode}
            recap={recap}
            onDone={() => setScreenMode("hub")}
          />
        </ScrollView>
      ) : (
        <>
          <View style={s.progressWrap}>
            <View style={s.progressTrack}>
              <View style={[s.progressFill, { width: `${progress * 100}%` }]} />
            </View>
            <Text style={s.progressText}>{stageCaption}</Text>
          </View>

          <ScrollView
            contentContainerStyle={[s.stepContent, { paddingBottom: 24 }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={s.stepTitle}>{STEP_META[stepId].title}</Text>
            {STEP_META[stepId].subtitle ? (
              <Text style={s.stepSubtitle}>{STEP_META[stepId].subtitle}</Text>
            ) : null}
            <View style={s.stepBody}>{renderStepContent()}</View>
            {error ? <Text style={s.error}>{error}</Text> : null}
          </ScrollView>

          {renderFooter()}
        </>
      )}
    </View>
  );
}

function SubmittedView({
  coachName,
  themeMode,
  recap,
  onDone,
}: {
  coachName: string;
  themeMode: ThemeMode;
  recap: CheckInRecap | null;
  onDone: () => void;
}) {
  const s = createStyles(themeMode);
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDuo = /&/.test(coachName);
  const who = coachName.trim() || (isDuo ? "Your coaches" : "Your coach");

  const badge = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.spring(badge, {
        toValue: 1,
        friction: 5,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.timing(rise, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [badge, rise]);

  const lost = recap?.sinceStart != null && recap.sinceStart < 0;
  const stats = recap
    ? [
        {
          icon: "barbell-outline" as const,
          value: recap.weightNow != null ? formatWeight(recap.weightNow) : "—",
          label: "lbs now",
          color: c.textPrimary,
        },
        {
          icon: (lost ? "trending-down" : "trending-up") as "trending-down" | "trending-up",
          value:
            recap.sinceStart != null
              ? `${recap.sinceStart < 0 ? "−" : "+"}${Math.abs(recap.sinceStart)}`
              : "—",
          label: "since W1",
          color: lost ? c.success : c.textPrimary,
        },
        {
          icon: "calendar-outline" as const,
          value: String(recap.weeksInCount),
          label: "weeks in",
          color: c.textPrimary,
        },
      ]
    : [];

  const riseStyle = {
    opacity: rise,
    transform: [
      {
        translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }),
      },
    ],
  };

  return (
    <View style={s.submittedWrap}>
      <Animated.View
        style={[
          s.submittedIcon,
          {
            opacity: badge,
            transform: [
              { scale: badge.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
            ],
          },
        ]}
      >
        <Ionicons
          name="checkmark"
          size={40}
          color={themeMode === "dark" ? "#1a1208" : "#fff"}
        />
      </Animated.View>

      <Animated.View style={[s.submittedHero, riseStyle]}>
        <Text style={s.submittedKicker}>THAT'S A WRAP</Text>
        <Text style={s.submittedTitle}>You showed up this week.</Text>
        <Text style={s.submittedBody}>
          The hard part is done. {isDuo ? `${who} have` : `${who} has`} your check-in and will
          adjust from here.
        </Text>
      </Animated.View>

      {recap ? (
        <Animated.View style={[s.recapCard, riseStyle]}>
          <Text style={s.recapHeading}>This week</Text>
          <View style={s.recapPhotoRow}>
            <View style={s.recapPhotoDot}>
              <Ionicons name="images-outline" size={13} color={theme.colors.primary} />
            </View>
            <Text style={s.recapPhotoText}>
              {recap.photoCount} progress {recap.photoCount === 1 ? "photo" : "photos"} added
            </Text>
          </View>
          <View style={s.statRow}>
            {stats.map((stat) => (
              <View key={stat.label} style={s.statPill}>
                <Ionicons name={stat.icon} size={16} color={stat.color} />
                <Text style={[s.statValue, { color: stat.color }]}>{stat.value}</Text>
                <Text style={s.statLabel}>{stat.label}</Text>
              </View>
            ))}
          </View>
        </Animated.View>
      ) : null}

      {recap?.nextWeekFocus ? (
        <Animated.View style={[s.goalCard, riseStyle]}>
          <View style={s.goalHead}>
            <Ionicons name="flag" size={15} color={theme.colors.primary} />
            <Text style={s.goalHeading}>Next week's goal</Text>
          </View>
          <Text style={s.goalText}>{recap.nextWeekFocus}</Text>
        </Animated.View>
      ) : null}

      <Animated.View style={riseStyle}>
        <Pressable onPress={onDone} style={s.doneBtn}>
          <Text style={s.doneBtnText}>Let's go</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

function formatWeight(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { paddingHorizontal: 20, paddingTop: 8, gap: 20 },
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
    progressWrap: {
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 4,
      gap: 8,
    },
    progressTrack: {
      height: 6,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      overflow: "hidden",
    },
    progressFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: c.primary,
    },
    progressText: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: c.textMuted,
    },
    stepContent: {
      flexGrow: 1,
      paddingHorizontal: 20,
      paddingTop: 16,
    },
    stepTitle: {
      fontFamily: F.display,
      fontSize: 26,
      lineHeight: 32,
      letterSpacing: -0.5,
      color: c.textPrimary,
    },
    stepSubtitle: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      marginTop: 8,
    },
    stepBody: {
      marginTop: 24,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    pillFooter: {
      paddingHorizontal: 20,
      paddingTop: 12,
      alignItems: "flex-end",
      backgroundColor: c.background,
    },
    nextPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: c.primary,
      borderRadius: 999,
      paddingVertical: 11,
      paddingHorizontal: 22,
      ...theme.shadows.primary,
    },
    nextPillDisabled: {
      opacity: 0.45,
    },
    nextPillText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    inputWithSuffix: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: theme.radii.medium,
      paddingRight: 16,
    },
    inputInner: {
      flex: 1,
      paddingHorizontal: 16,
      paddingVertical: 14,
      fontFamily: F.medium,
      fontSize: 16,
      color: c.textPrimary,
    },
    inputSuffix: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textMuted,
    },
    weightHint: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: c.surfaceMuted,
      borderRadius: theme.radii.small,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    weightHintText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    weightHintStrong: { fontFamily: F.bold },
    input: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: theme.radii.medium,
      paddingHorizontal: 16,
      paddingVertical: 14,
      fontFamily: F.medium,
      fontSize: 16,
      color: c.textPrimary,
    },
    notesInput: { minHeight: 96, textAlignVertical: "top", paddingTop: 14 },
    error: { fontFamily: F.medium, fontSize: 13, color: c.error, marginTop: 8 },
    submitBtn: {
      marginTop: 4,
      backgroundColor: c.primary,
      borderRadius: 999,
      paddingVertical: 16,
      alignItems: "center",
      ...theme.shadows.primary,
    },
    submitBtnDisabled: { opacity: 0.5 },
    submitText: { fontFamily: F.bold, fontSize: 16, color: mode === "dark" ? "#1a1208" : "#fff" },
    submittedWrap: { gap: 16, paddingTop: 16 },
    submittedIcon: {
      alignSelf: "center",
      width: 76,
      height: 76,
      borderRadius: 999,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      ...theme.shadows.primary,
    },
    submittedHero: { alignItems: "center", gap: 8, paddingHorizontal: 8 },
    submittedKicker: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 2,
      color: c.primary,
    },
    submittedTitle: {
      fontFamily: F.display,
      fontSize: 26,
      lineHeight: 30,
      color: c.textPrimary,
      textAlign: "center",
    },
    submittedBody: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      textAlign: "center",
    },
    recapCard: {
      gap: 14,
      padding: 18,
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    recapHeading: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.5,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    recapPhotoRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    recapPhotoDot: {
      width: 22,
      height: 22,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.08)",
    },
    recapPhotoText: {
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textPrimary,
    },
    statRow: { flexDirection: "row", gap: 8 },
    statPill: {
      flex: 1,
      alignItems: "center",
      gap: 3,
      paddingVertical: 12,
      borderRadius: theme.radii.medium,
      backgroundColor: c.surfaceMuted,
    },
    statValue: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary },
    statLabel: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    goalCard: {
      gap: 8,
      padding: 18,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: mode === "dark" ? "rgba(255,111,34,0.32)" : "rgba(71,88,240,0.24)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.08)" : "rgba(71,88,240,0.05)",
    },
    goalHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    goalHeading: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
    },
    goalText: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
    },
    doneBtn: {
      marginTop: 4,
      width: "100%",
      backgroundColor: c.primary,
      borderRadius: 999,
      paddingVertical: 16,
      alignItems: "center",
      ...theme.shadows.primary,
    },
    doneBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      width: "48%",
      flexGrow: 1,
      flexBasis: "46%",
      borderRadius: theme.radii.medium,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 11,
      backgroundColor: c.surfaceMuted,
      alignItems: "center",
    },
    chipActive: {
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.15)" : "rgba(71,88,240,0.08)",
    },
    chipText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
      textAlign: "center",
    },
    chipTextActive: { color: c.primary, fontFamily: F.bold },
    painWrap: { gap: 14 },
    painNoneBtn: {
      borderRadius: theme.radii.large,
      borderWidth: 1.5,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingVertical: 22,
      paddingHorizontal: 18,
      alignItems: "center",
      gap: 4,
    },
    painNoneBtnActive: {
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.18)" : "rgba(71,88,240,0.1)",
    },
    painNoneText: {
      fontFamily: F.bold,
      fontSize: 20,
      color: c.textPrimary,
    },
    painNoneTextActive: { color: c.primary },
    painNoneSub: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
    },
    painNoneSubActive: {
      color: mode === "dark" ? "rgba(255,111,34,0.85)" : c.primary,
    },
    painSectionLabel: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textSecondary,
      marginTop: 2,
    },
    painOtherBtn: {
      borderRadius: theme.radii.medium,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 13,
      backgroundColor: c.surfaceMuted,
      alignItems: "center",
    },
    suggestRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    suggestChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    suggestChipActive: {
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.06)",
    },
    suggestChipText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
    suggestChipTextActive: { color: c.primary, fontFamily: F.semiBold },
    optionList: { gap: 8 },
    summaryCard: {
      gap: 12,
      padding: 14,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    summaryRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 12,
    },
    summaryLabel: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      flexShrink: 0,
    },
    summaryValue: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
      flex: 1,
      textAlign: "right",
    },
    workoutCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: theme.radii.medium,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    workoutCardActive: {
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.06)",
    },
    workoutCardText: { flex: 1, gap: 3 },
    workoutName: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textSecondary,
    },
    workoutNameActive: { color: c.textPrimary },
    workoutLifts: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
      color: c.textMuted,
    },
    optionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: theme.radii.medium,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    optionRowActive: {
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.06)",
    },
    optionRadio: {
      width: 20,
      height: 20,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    optionRadioActive: { borderColor: c.primary },
    optionRadioDot: {
      width: 10,
      height: 10,
      borderRadius: 999,
      backgroundColor: c.primary,
    },
    optionLabel: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
    },
    optionLabelActive: { color: c.textPrimary, fontFamily: F.semiBold },
    ratingScale: { flexDirection: "row", gap: 8 },
    ratingScaleBtn: {
      flex: 1,
      height: 56,
      borderRadius: theme.radii.medium,
      borderWidth: 1,
      borderColor: c.borderSoft,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    ratingScaleBtnActive: { borderColor: c.primary, backgroundColor: c.primary },
    ratingScaleText: { fontFamily: F.bold, fontSize: 20, color: c.textSecondary },
    ratingScaleTextActive: { color: mode === "dark" ? "#1a1208" : "#fff" },
    ratingCaps: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 },
    ratingCap: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
  });
}
