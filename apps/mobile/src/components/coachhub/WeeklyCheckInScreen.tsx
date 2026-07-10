import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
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
import { pickPostPhotoFromLibrary } from "../../lib/pickPostPhoto";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getWeeklyCheckInStatus,
  submitWeeklyCheckIn,
  updateWeeklyCheckIn,
  type WeeklyCheckInQuestionnaire,
  type WeeklyCheckInStatus,
} from "../../lib/api";
import { checkInFrequencyLabel } from "../../lib/coachHub";
import { HubScreenHeader } from "./HubScreenHeader";

interface WeeklyCheckInScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted: () => void;
}

interface PickedPhoto {
  uri: string;
  mimeType?: string | null;
  remote?: boolean;
}

type ScreenMode = "summary" | "form";
type FormKind = "create" | "edit";

const MAX_PHOTOS = 6;

const WORKOUT_COMPLETION_OPTIONS = [
  { id: "completed_all", label: "Completed all planned sessions" },
  { id: "missed_1", label: "Missed 1 session" },
  { id: "missed_2_plus", label: "Missed 2+ sessions" },
  { id: "skipped_most", label: "Skipped most of the week" },
] as const;

const PAIN_OPTIONS = [
  { id: "none", label: "No pain issues" },
  { id: "lower_back", label: "Lower back" },
  { id: "knee", label: "Knee" },
  { id: "shoulder", label: "Shoulder" },
  { id: "hip", label: "Hip" },
  { id: "elbow", label: "Elbow" },
] as const;

// One question per step, in order. The check-in is presented as a simple
// wizard so the user only ever sees a single thing to answer at a time.
type StepId =
  | "weight"
  | "photos"
  | "training"
  | "pain"
  | "feel"
  | "schedule"
  | "exercise"
  | "focus"
  | "notes";

const STEP_IDS: StepId[] = [
  "weight",
  "photos",
  "training",
  "pain",
  "feel",
  "schedule",
  "exercise",
  "focus",
  "notes",
];

const STEP_META: Record<StepId, { title: string; subtitle?: string }> = {
  weight: {
    title: "What's your current weight?",
    subtitle: "Optional — leave blank to skip.",
  },
  photos: {
    title: "Add progress photos",
    subtitle: "Optional — front, side, and back are ideal.",
  },
  training: { title: "How did training go?" },
  pain: {
    title: "Any pain or discomfort?",
    subtitle: "Select all that apply.",
  },
  feel: {
    title: "How did you feel this week?",
    subtitle: "1 = low, 5 = high.",
  },
  schedule: {
    title: "Any schedule changes?",
    subtitle: "Optional — travel, missed days, or gym access.",
  },
  exercise: {
    title: "Exercise feedback",
    subtitle: "Optional — lifts that felt great, awkward, or painful.",
  },
  focus: {
    title: "Focus for next week",
    subtitle: "Optional — what should your coach prioritize?",
  },
  notes: {
    title: "Anything else for your coach?",
    subtitle: "Optional — notes or questions.",
  },
};

function RatingRow({
  label,
  value,
  onChange,
  themeMode,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  themeMode: ThemeMode;
  disabled?: boolean;
}) {
  const s = createStyles(themeMode);
  return (
    <View style={s.ratingRow}>
      <Text style={s.fieldLabel}>{label}</Text>
      <View style={s.ratingBtns}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            disabled={disabled}
            onPress={() => onChange(n)}
            style={[s.ratingBtn, value === n ? s.ratingBtnActive : null]}
          >
            <Text style={[s.ratingBtnText, value === n ? s.ratingBtnTextActive : null]}>{n}</Text>
          </Pressable>
        ))}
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
}: WeeklyCheckInScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();
  const bottomInset = insets.bottom;

  const [status, setStatus] = useState<WeeklyCheckInStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [screenMode, setScreenMode] = useState<ScreenMode>("form");
  const [formKind, setFormKind] = useState<FormKind>("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [weight, setWeight] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [workoutCompletion, setWorkoutCompletion] = useState<string>("completed_all");
  const [painFlags, setPainFlags] = useState<string[]>(["none"]);
  const [fatigueLevel, setFatigueLevel] = useState(3);
  const [sorenessLevel, setSorenessLevel] = useState(3);
  const [energyLevel, setEnergyLevel] = useState(3);
  const [scheduleChanges, setScheduleChanges] = useState("");
  const [exerciseFeedback, setExerciseFeedback] = useState("");
  const [nextWeekFocus, setNextWeekFocus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);

  const refreshStatus = useCallback(async () => {
    const data = await getWeeklyCheckInStatus(accessToken, coachId);
    setStatus(data);
    if (data.submitted_this_week) {
      setScreenMode("summary");
    } else {
      setScreenMode("form");
      setFormKind("create");
    }
    return data;
  }, [accessToken, coachId]);

  useEffect(() => {
    let cancelled = false;
    refreshStatus()
      .catch(() => {
        if (!cancelled) setStatus(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshStatus]);

  const intervalDays = status?.interval_days ?? 7;
  const screenTitle =
    intervalDays === 7 ? "Weekly Check-In" : `${checkInFrequencyLabel(intervalDays)} Check-In`;

  const resetForm = () => {
    setWeight("");
    setNotes("");
    setPhotos([]);
    setWorkoutCompletion("completed_all");
    setPainFlags(["none"]);
    setFatigueLevel(3);
    setSorenessLevel(3);
    setEnergyLevel(3);
    setScheduleChanges("");
    setExerciseFeedback("");
    setNextWeekFocus("");
    setEditingId(null);
    setError(null);
    setStepIndex(0);
  };

  const buildQuestionnaire = (): WeeklyCheckInQuestionnaire => ({
    workout_completion: workoutCompletion,
    pain_this_week: painFlags.filter((p) => p !== "none"),
    fatigue_level: fatigueLevel,
    soreness_level: sorenessLevel,
    energy_level: energyLevel,
    schedule_changes: scheduleChanges.trim() || undefined,
    exercise_feedback: exerciseFeedback.trim()
      ? [{ exercise: "General", feedback: exerciseFeedback.trim() }]
      : undefined,
    next_week_focus: nextWeekFocus.trim() || undefined,
  });

  const togglePain = (id: string) => {
    if (id === "none") {
      setPainFlags(["none"]);
      return;
    }
    setPainFlags((prev) => {
      const withoutNone = prev.filter((p) => p !== "none");
      return withoutNone.includes(id)
        ? withoutNone.filter((p) => p !== id)
        : [...withoutNone, id];
    });
  };

  const addPhoto = async () => {
    if (photos.length >= MAX_PHOTOS) return;
    const picked = await pickPostPhotoFromLibrary();
    if (picked) {
      setPhotos((prev) => [...prev, { uri: picked.uri, mimeType: picked.mimeType }]);
    }
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  // The questionnaire always carries meaningful signal (training completion,
  // pain, and the felt-ratings), so the check-in is submittable once the user
  // reaches the end — weight/photos/notes are all optional.
  const canSubmit = !submitting;

  const stepId = STEP_IDS[stepIndex];
  const isLastStep = stepIndex === STEP_IDS.length - 1;

  const goNext = () => {
    setError(null);
    setStepIndex((i) => Math.min(i + 1, STEP_IDS.length - 1));
  };

  const goPrev = () => {
    setError(null);
    setStepIndex((i) => Math.max(i - 1, 0));
  };

  const handleHeaderBack = () => {
    if (screenMode === "form" && stepIndex > 0) {
      goPrev();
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
      if (formKind === "edit" && editingId) {
        const newPhotos = photos.filter((photo) => !photo.remote);
        await updateWeeklyCheckIn(accessToken, {
          checkinId: editingId,
          weight: parsedWeight,
          notes,
          questionnaire: buildQuestionnaire(),
          retainedPhotoUrls: photos.filter((photo) => photo.remote).map((photo) => photo.uri),
          photos: newPhotos.length ? newPhotos : undefined,
        });
      } else {
        await submitWeeklyCheckIn(accessToken, {
          coachId,
          weight: parsedWeight,
          notes,
          questionnaire: buildQuestionnaire(),
          photos: photos.filter((photo) => !photo.remote),
        });
      }
      onSubmitted();
      await refreshStatus();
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

  const renderStepContent = () => {
    switch (stepId) {
      case "weight":
        return (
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
        );
      case "photos":
        return (
          <View style={s.photoGrid}>
            {photos.map((photo, index) => (
              <View key={`${photo.uri}-${index}`} style={s.photoThumb}>
                <Image source={{ uri: photo.uri }} style={s.photoImg} />
                <Pressable style={s.photoRemove} onPress={() => removePhoto(index)}>
                  <Ionicons name="close" size={14} color="#fff" />
                </Pressable>
              </View>
            ))}
            {photos.length < MAX_PHOTOS ? (
              <Pressable style={s.photoAdd} onPress={() => void addPhoto()}>
                <Ionicons name="camera-outline" size={22} color={theme.colors.primary} />
                <Text style={s.photoAddText}>Add</Text>
              </Pressable>
            ) : null}
          </View>
        );
      case "training":
        return (
          <View style={s.optionList}>
            {WORKOUT_COMPLETION_OPTIONS.map((opt) => (
              <SelectOption
                key={opt.id}
                label={opt.label}
                selected={workoutCompletion === opt.id}
                disabled={submitting}
                themeMode={themeMode}
                onPress={() => {
                  setWorkoutCompletion(opt.id);
                  goNext();
                }}
              />
            ))}
          </View>
        );
      case "pain":
        return (
          <View style={s.chipGrid}>
            {PAIN_OPTIONS.map((opt) => {
              const active =
                opt.id === "none" ? painFlags.includes("none") : painFlags.includes(opt.id);
              return (
                <Pressable
                  key={opt.id}
                  disabled={submitting}
                  onPress={() => togglePain(opt.id)}
                  style={[s.chip, active ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, active ? s.chipTextActive : null]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        );
      case "feel":
        return (
          <View style={s.feelGroup}>
            <RatingRow
              label="Fatigue"
              value={fatigueLevel}
              onChange={setFatigueLevel}
              themeMode={themeMode}
              disabled={submitting}
            />
            <RatingRow
              label="Soreness"
              value={sorenessLevel}
              onChange={setSorenessLevel}
              themeMode={themeMode}
              disabled={submitting}
            />
            <RatingRow
              label="Energy"
              value={energyLevel}
              onChange={setEnergyLevel}
              themeMode={themeMode}
              disabled={submitting}
            />
          </View>
        );
      case "schedule":
        return (
          <TextInput
            value={scheduleChanges}
            onChangeText={setScheduleChanges}
            placeholder="Travel, missed days, gym access changes…"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
            editable={!submitting}
            autoFocus
          />
        );
      case "exercise":
        return (
          <TextInput
            value={exerciseFeedback}
            onChangeText={setExerciseFeedback}
            placeholder="Lifts that felt great, awkward, or painful…"
            placeholderTextColor={theme.colors.textMuted}
            multiline
            style={[s.input, s.notesInput]}
            editable={!submitting}
            autoFocus
          />
        );
      case "focus":
        return (
          <TextInput
            value={nextWeekFocus}
            onChangeText={setNextWeekFocus}
            placeholder="What should we prioritize next week?"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
            editable={!submitting}
            autoFocus
          />
        );
      case "notes":
        return (
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="How did the week go? Anything for your coach?"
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

  const progress = (stepIndex + 1) / STEP_IDS.length;

  return (
    <View style={s.container}>
      <HubScreenHeader
        themeMode={themeMode}
        title={screenTitle}
        onBack={handleHeaderBack}
      />
      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : screenMode === "summary" && status?.submitted_this_week ? (
        <ScrollView
          contentContainerStyle={[s.content, { paddingBottom: 28 + bottomInset }]}
          showsVerticalScrollIndicator={false}
        >
          <SubmittedView
            coachName={coachName}
            themeMode={themeMode}
            onDone={onBack}
          />
        </ScrollView>
      ) : (
        <>
          <View style={s.progressWrap}>
            <View style={s.progressTrack}>
              <View style={[s.progressFill, { width: `${progress * 100}%` }]} />
            </View>
            <Text style={s.progressText}>
              Step {stepIndex + 1} of {STEP_IDS.length}
            </Text>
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

          <View style={[s.footer, { paddingBottom: 16 + bottomInset }]}>
            <Pressable
              disabled={!canSubmit}
              onPress={() => (isLastStep ? void submit() : goNext())}
              style={[s.submitBtn, !canSubmit ? s.submitBtnDisabled : null]}
            >
              {submitting ? (
                <ActivityIndicator color={theme.colors.surface} />
              ) : (
                <Text style={s.submitText}>
                  {isLastStep
                    ? formKind === "edit"
                      ? "Save changes"
                      : "Submit check-in"
                    : "Continue"}
                </Text>
              )}
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

function SubmittedView({
  coachName,
  themeMode,
  onDone,
}: {
  coachName: string;
  themeMode: ThemeMode;
  onDone: () => void;
}) {
  const s = createStyles(themeMode);
  const isDuo = /&/.test(coachName);
  const who = coachName.trim() || (isDuo ? "Your coaches" : "Your coach");

  return (
    <View style={s.submittedCard}>
      <View style={s.submittedIcon}>
        <Ionicons name="checkmark" size={28} color="#fff" />
      </View>
      <Text style={s.submittedTitle}>Check-in complete</Text>
      <Text style={s.submittedBody}>
        {isDuo ? `${who} have your update.` : `${who} has your update.`}
      </Text>

      <Pressable onPress={onDone} style={s.doneBtn}>
        <Text style={s.doneBtnText}>Done</Text>
      </Pressable>
    </View>
  );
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
    feelGroup: {
      gap: 20,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    lead: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
    },
    section: { gap: 12 },
    sectionTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    sectionBody: { gap: 16 },
    field: { gap: 8 },
    fieldLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.textMuted,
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
    photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    photoThumb: { width: 84, height: 104, borderRadius: 14, overflow: "hidden" },
    photoImg: { width: "100%", height: "100%" },
    photoRemove: {
      position: "absolute",
      top: 4,
      right: 4,
      width: 22,
      height: 22,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.6)",
      alignItems: "center",
      justifyContent: "center",
    },
    photoAdd: {
      width: 84,
      height: 104,
      borderRadius: 14,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    photoAddText: { fontFamily: F.semiBold, fontSize: 12, color: c.primary },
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
    submittedCard: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 28,
      paddingHorizontal: 20,
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    submittedIcon: {
      width: 56,
      height: 56,
      borderRadius: 999,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    submittedTitle: { fontFamily: F.display, fontSize: 22, color: c.textPrimary },
    submittedBody: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      textAlign: "center",
    },
    doneBtn: {
      marginTop: 20,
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
    optionList: { gap: 8 },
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
    ratingRow: { gap: 10 },
    ratingBtns: { flexDirection: "row", gap: 6 },
    ratingBtn: {
      flex: 1,
      height: 42,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    ratingBtnActive: { borderColor: c.primary, backgroundColor: c.primary },
    ratingBtnText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary },
    ratingBtnTextActive: { color: mode === "dark" ? "#1a1208" : "#fff" },
  });
}
