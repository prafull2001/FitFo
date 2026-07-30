import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  RecordingPresets,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";

import { Text, TextInput } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  importProgramFromPhotos,
  previewProgramAiEdit,
  transcribeCoachAudio,
  type ClientDeepDive,
  type ProgramAiEditPreview,
  type ProgramPhotoImportFile,
  type ProgramWeek,
} from "../../lib/coachApi";
import {
  MAX_PROGRAM_PLAN_PHOTOS,
  pickProgramPlanPhotos,
} from "../../lib/pickProgramPlanPhotos";

// ── Client context ──────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (value == null) return [];
  const text = String(value).trim();
  return text ? [text] : [];
}

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatHeightInches(inches: number | null | undefined): string | null {
  if (inches == null || !Number.isFinite(inches) || inches <= 0) return null;
  return `${Math.floor(inches / 12)}' ${Math.round(inches % 12)}"`;
}

function bodyMetricsFromDeep(deep: ClientDeepDive): {
  age: string | null;
  height: string | null;
  weight: string | null;
} {
  const intake = (deep.intake ?? {}) as Row;
  const extra = (intake.extra ?? {}) as Row;
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as Row)
      : {};
  const mobile = (deep.mobile ?? {}) as Row;
  const onboarding = (mobile.onboarding ?? {}) as Row;
  const weightLogs = Array.isArray(deep.weight) && deep.weight.length
    ? deep.weight
    : Array.isArray(mobile.body_weight)
      ? mobile.body_weight
      : [];

  const age = num(bodyData.age) ?? num(onboarding.age);
  const height = num(bodyData.height_inches) ?? num(onboarding.height_inches);
  let weight = num(bodyData.weight_lbs) ?? num(onboarding.weight_lbs);
  const latest = weightLogs[0] as Row | undefined;
  if (latest?.weight_lbs != null) {
    weight = num(latest.weight_lbs) ?? weight;
  }

  return {
    age: age ? `${Math.round(age)} years` : null,
    height: formatHeightInches(height),
    weight: weight ? `${Math.round(weight)} lb` : null,
  };
}

interface ContextFields {
  name: string;
  rows: { label: string; value: string }[];
  injuries: string | null;
  notes: string[];
}

function deriveContext(deep: ClientDeepDive | null): ContextFields | null {
  if (!deep) return null;
  const client = (deep.client ?? {}) as Row;
  const intake = (deep.intake ?? {}) as Row;
  const extra = (intake.extra ?? {}) as Row;
  const mobile = (deep.mobile ?? {}) as Row;
  const onboarding = (mobile.onboarding ?? {}) as Row;
  const profile = (mobile.profile ?? {}) as Row;

  const name =
    str(client.preferred_name) || str(client.name) || str(profile.full_name) || "Client";

  const rows: { label: string; value: string }[] = [];
  const push = (label: string, value: string | null) => {
    if (value) rows.push({ label, value });
  };
  push("Goal", str(intake.primary_goal) || str(client.goal_statement));
  push("Experience", str(intake.experience_level) || str(onboarding.experience_level));
  push("Days / week", str(intake.sessions_per_week) || str(onboarding.days_per_week));
  const body = bodyMetricsFromDeep(deep);
  push("Age", body.age);
  push("Height", body.height);
  push("Weight", body.weight);
  const equipment = toList(intake.equipment).length
    ? toList(intake.equipment)
    : toList(onboarding.available_equipment);
  if (equipment.length) push("Equipment", equipment.join(", "));
  const avoid = toList(extra.avoid_exercises);
  if (avoid.length) push("Avoid", avoid.join(", "));
  push("Preferred split", str(onboarding.training_split));

  const injuries = [str(intake.injuries), str(extra.pain_notes)].filter(Boolean).join(" · ");
  const notes = [str(extra.extra_notes), str(onboarding.custom_split_notes)].filter(Boolean) as string[];

  return { name, rows, injuries: injuries || null, notes };
}

export function ProgramLogicPanel({
  logic,
  themeMode = "dark",
}: {
  logic: Record<string, unknown>;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = makeStyles(theme);
  const [open, setOpen] = useState(false);
  const summary = (key: string) => {
    const v = logic[key];
    return Array.isArray(v) ? v.map(String) : [];
  };
  const str = (key: string) => {
    const v = logic[key];
    return v == null || v === "" ? null : String(v);
  };
  const pretty = (v: string | null) => (v ? v.replace(/_/g, " ") : null);

  const substitutions = (Array.isArray(logic.substitutions) ? logic.substitutions : [])
    .filter((s): s is Record<string, unknown> => typeof s === "object" && s != null)
    .map((s) => {
      const bits = [`${String(s.replaced ?? "?")} → ${String(s.with ?? "?")}`];
      if (s.day) bits.push(`(${String(s.day)})`);
      const summary = bits.join(" ");
      return s.reason ? `${summary}, ${String(s.reason)}` : summary;
    });

  const rows: { label: string; value: string }[] = [];
  const push = (label: string, value: string | null) => {
    if (value) rows.push({ label, value });
  };
  push("Split", str("selected_split_label") || pretty(str("selected_split")));
  push("Goal", str("goal_overlay_label") || str("goal_overlay"));
  push("Why", str("why_this_split") || str("match_reason"));
  push("Progression", pretty(str("progression_model")));
  push("Cardio", str("cardio_guidance_summary"));
  push("Nutrition", str("nutrition_pairing_summary"));
  push("Deload", pretty(str("deload_strategy")));
  push("Template", str("base_template_name"));

  const bullets = [
    ...summary("injury_modifications"),
    ...substitutions,
    ...summary("adaptation_summary"),
    ...summary("personalization_summary"),
  ].slice(0, 6);
  const warnings = summary("warnings");
  const headline =
    rows.find((r) => r.label === "Split")?.value ||
    rows.find((r) => r.label === "Goal")?.value ||
    "How this plan was built";

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={styles.logicHeader}
      >
        <View style={styles.headerIcon}>
          <Ionicons color={theme.colors.primary} name="git-branch-outline" size={15} />
        </View>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle} translate={false}>
            Program logic
          </Text>
          <Text numberOfLines={1} style={styles.headerSub}>
            {headline}
          </Text>
        </View>
        {warnings.length ? (
          <View style={styles.warnPill}>
            <Text translate={false} style={styles.warnPillText}>
              {warnings.length}
            </Text>
          </View>
        ) : null}
        <Ionicons
          color={theme.colors.textMuted}
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
        />
      </Pressable>

      {open ? (
        <View style={styles.logicBody}>
          {rows.map((r) => (
            <View key={r.label} style={styles.ctxRow}>
              <Text style={styles.ctxLabel} translate={false}>
                {r.label}
              </Text>
              <Text style={styles.ctxValue}>{r.value}</Text>
            </View>
          ))}
          {bullets.map((line, i) => (
            <Text key={`a-${i}`} style={styles.noteText}>
              {line}
            </Text>
          ))}
          {warnings.length ? (
            <View style={styles.warnBox}>
              <Text style={styles.warnLabel} translate={false}>
                Needs a look
              </Text>
              {warnings.slice(0, 5).map((w, i) => (
                <Text key={`w-${i}`} style={styles.warnBody}>
                  {w}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function ClientContextPanel({
  deep,
  loading,
  themeMode = "dark",
}: {
  deep: ClientDeepDive | null;
  loading?: boolean;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = makeStyles(theme);
  const ctx = useMemo(() => deriveContext(deep), [deep]);

  if (loading) {
    return (
      <View style={[styles.card, styles.rowCenter]}>
        <ActivityIndicator color={theme.colors.primary} />
        <Text style={styles.mutedText}>Loading client…</Text>
      </View>
    );
  }
  if (!ctx) return null;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerIcon}>
          <Ionicons color={theme.colors.primary} name="person-outline" size={16} />
        </View>
        <View>
          <Text style={styles.headerTitle}>{ctx.name}</Text>
          <Text style={styles.headerSub} translate={false}>
            Intake & onboarding
          </Text>
        </View>
      </View>

      {ctx.rows.map((r) => (
        <View key={r.label} style={styles.ctxRow}>
          <Text style={styles.ctxLabel} translate={false}>
            {r.label}
          </Text>
          <Text style={styles.ctxValue}>{r.value}</Text>
        </View>
      ))}

      {ctx.injuries ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnLabel} translate={false}>
            Injuries / limits
          </Text>
          <Text style={styles.warnBody}>{ctx.injuries}</Text>
        </View>
      ) : null}

      {ctx.notes.map((n, i) => (
        <Text key={i} style={styles.noteText}>
          {n}
        </Text>
      ))}
    </View>
  );
}

// ── AI edit box (text + mic dictation) ──────────────────────────────────────

export interface AiEditSource {
  programId?: string;
  planReviewJobId?: string;
  clientId?: string | null;
  weeks: ProgramWeek[];
}

const RECORD_OPTIONS = { ...RecordingPresets.HIGH_QUALITY };

export function ProgramAiEditBox({
  token,
  source,
  applyScope = "all_weeks",
  onApply,
  themeMode = "dark",
}: {
  token: string;
  source: AiEditSource;
  applyScope?: string;
  onApply: (weeks: ProgramWeek[]) => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = makeStyles(theme);

  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProgramAiEditPreview | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [photos, setPhotos] = useState<ProgramPhotoImportFile[]>([]);

  const attachPhotos = useCallback(async () => {
    const picked = await pickProgramPlanPhotos();
    if (!picked?.length) return;
    setError(null);
    setPhotos((prev) => [...prev, ...picked].slice(0, MAX_PROGRAM_PLAN_PHOTOS));
  }, []);

  const removePhoto = useCallback((idx: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const recorder = useAudioRecorder(RECORD_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 250);
  const isRecording = recorderState.isRecording;

  const grouped = useMemo(() => {
    if (!preview) return [];
    const map = new Map<string, { week: number; workout: string; changes: string[] }>();
    for (const d of preview.diff) {
      const key = `${d.week}::${d.workout}`;
      const existing = map.get(key);
      if (existing) existing.changes.push(d.change);
      else map.set(key, { week: d.week, workout: d.workout, changes: [d.change] });
    }
    return Array.from(map.values()).sort((a, b) => a.week - b.week);
  }, [preview]);

  const startRecording = useCallback(async () => {
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await requestRecordingPermissionsAsync();
      }
      if (!permission.granted) {
        Alert.alert(
          "Microphone access needed",
          "FitFo needs microphone access to dictate program edits. Turn it on in Settings.",
          [
            { text: "Not now", style: "cancel" },
            { text: "Open Settings", onPress: () => void Linking.openSettings() },
          ],
        );
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setError(null);
    } catch {
      setError("Couldn't start recording.");
    }
  }, [recorder]);

  const stopAndTranscribe = useCallback(async () => {
    try {
      await recorder.stop();
    } catch {
      setError("Couldn't save that recording.");
      return;
    }
    const uri = recorder.uri;
    if (!uri) return;
    setTranscribing(true);
    try {
      const text = await transcribeCoachAudio(token, { uri, mimeType: "audio/m4a" });
      if (text) setInstruction((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    } catch (e) {
      setError(e instanceof CoachApiError ? e.message : "Couldn't transcribe that audio.");
    } finally {
      setTranscribing(false);
    }
  }, [recorder, token]);

  const toggleMic = useCallback(() => {
    if (isRecording) void stopAndTranscribe();
    else void startRecording();
  }, [isRecording, startRecording, stopAndTranscribe]);

  useEffect(() => {
    return () => {
      if (recorderState.isRecording) void recorder.stop().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canPreview = instruction.trim().length > 0 || photos.length > 0;

  const runPreview = useCallback(async () => {
    if (loading || !canPreview) return;
    if (isRecording) await stopAndTranscribe();
    setLoading(true);
    setError(null);
    try {
      const result =
        photos.length > 0
          ? await importProgramFromPhotos(token, {
              files: photos,
              instruction: instruction.trim() || undefined,
              programId: source.programId,
              planReviewJobId: source.planReviewJobId,
              clientId: source.clientId ?? undefined,
              weeks: source.programId || source.planReviewJobId ? undefined : source.weeks,
              applyScope,
            })
          : await previewProgramAiEdit(token, {
              program_id: source.programId,
              plan_review_job_id: source.planReviewJobId,
              client_id: source.clientId ?? undefined,
              weeks: source.programId || source.planReviewJobId ? undefined : source.weeks,
              instruction: instruction.trim(),
              apply_scope: applyScope,
            });
      setPreview(result);
    } catch (e) {
      setError(e instanceof CoachApiError ? e.message : "Couldn't preview those changes.");
    } finally {
      setLoading(false);
    }
  }, [applyScope, canPreview, instruction, isRecording, loading, photos, source, stopAndTranscribe, token]);

  const apply = useCallback(() => {
    if (!preview) return;
    onApply(preview.proposed_weeks);
    setPreview(null);
    setInstruction("");
    setPhotos([]);
  }, [onApply, preview]);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerIcon}>
          <Ionicons color={theme.colors.primary} name="sparkles" size={15} />
        </View>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle}>Edit with FitFo</Text>
          <Text style={styles.headerSub}>Plain English or photo import</Text>
        </View>
      </View>

      {preview ? (
        <View style={styles.previewWrap}>
          <View style={styles.summaryBox}>
            <Text style={styles.summaryEyebrow} translate={false}>
              Proposed changes
            </Text>
            <Text style={styles.summaryText}>{preview.summary}</Text>
          </View>

          {grouped.map((g) => (
            <View key={`${g.week}-${g.workout}`} style={styles.diffBox}>
              <Text style={styles.diffHead} translate={false}>
                Week {g.week}
                {g.workout && g.workout !== "—" ? ` · ${g.workout}` : ""}
              </Text>
              {g.changes.map((c, i) => (
                <Text key={i} style={styles.diffLine}>
                  + {c}
                </Text>
              ))}
            </View>
          ))}

          {preview.warnings.length ? (
            <View style={styles.warnBox}>
              <Text style={styles.warnLabel} translate={false}>
                Coaching notes
              </Text>
              {preview.warnings.map((w, i) => (
                <Text key={i} style={styles.warnBody}>
                  {w}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.actionRow}>
            <Pressable onPress={apply} style={[styles.primaryBtn, styles.flex1]}>
              <Ionicons color="#000" name="checkmark" size={16} />
              <Text style={styles.primaryBtnText} translate={false}>
                Apply changes
              </Text>
            </Pressable>
            <Pressable onPress={() => setPreview(null)} style={styles.ghostBtn}>
              <Text style={styles.ghostBtnText} translate={false}>
                Try again
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setPreview(null);
                setInstruction("");
                setPhotos([]);
              }}
              style={styles.ghostBtn}
            >
              <Text style={styles.ghostBtnText} translate={false}>
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          <View style={styles.inputWrap}>
            <TextInput
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              multiline
              onChangeText={setInstruction}
              placeholder={
                photos.length > 0
                  ? "Optional note for how to apply these photos…"
                  : "e.g. squat twice a week, one heavy, one light"
              }
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              value={instruction}
            />
            <Pressable
              accessibilityLabel={isRecording ? "Stop dictation" : "Dictate instruction"}
              onPress={toggleMic}
              style={[styles.micBtn, isRecording ? styles.micBtnActive : null]}
            >
              {transcribing ? (
                <ActivityIndicator color={theme.colors.primary} size="small" />
              ) : (
                <Ionicons
                  color={isRecording ? "#EF4444" : theme.colors.textSecondary}
                  name={isRecording ? "stop" : "mic"}
                  size={18}
                />
              )}
            </Pressable>
          </View>

          {photos.length > 0 ? (
            <View style={styles.photoChips}>
              {photos.map((file, i) => (
                <View key={`${file.uri}-${i}`} style={styles.photoChip}>
                  <Ionicons color={theme.colors.primary} name="image" size={13} />
                  <Text style={styles.photoChipText} translate={false}>
                    {file.name?.trim() || `Photo ${i + 1}`}
                  </Text>
                  <Pressable
                    accessibilityLabel="Remove photo"
                    onPress={() => removePhoto(i)}
                    hitSlop={8}
                  >
                    <Ionicons color={theme.colors.textMuted} name="close" size={13} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.footerRow}>
            <Pressable
              accessibilityLabel="Upload plan photos"
              disabled={loading || photos.length >= MAX_PROGRAM_PLAN_PHOTOS}
              onPress={() => void attachPhotos()}
              style={[
                styles.ghostBtn,
                styles.attachBtn,
                loading || photos.length >= MAX_PROGRAM_PLAN_PHOTOS ? styles.btnDisabled : null,
              ]}
            >
              <Ionicons color={theme.colors.textSecondary} name="image-outline" size={15} />
              <Text style={styles.ghostBtnText} translate={false}>
                {photos.length > 0 ? "Add more" : "Upload photos"}
              </Text>
            </Pressable>
            <Pressable
              disabled={loading || !canPreview}
              onPress={() => void runPreview()}
              style={[styles.primaryBtn, loading || !canPreview ? styles.btnDisabled : null]}
            >
              {loading ? (
                <ActivityIndicator color="#000" size="small" />
              ) : (
                <Ionicons color="#000" name="sparkles" size={15} />
              )}
              <Text style={styles.primaryBtnText} translate={false}>
                {loading
                  ? photos.length > 0
                    ? "Importing…"
                    : "Previewing…"
                  : photos.length > 0
                    ? "Import plan"
                    : "Preview changes"}
              </Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

function makeStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  const GAP = 16;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      gap: GAP,
      marginBottom: 0,
      padding: GAP,
    },
    rowCenter: { alignItems: "center", flexDirection: "row", gap: 10 },
    mutedText: { color: colors.textMuted, fontFamily: F.medium, fontSize: 14 },
    header: { alignItems: "center", flexDirection: "row", gap: 10 },
    logicHeader: { alignItems: "center", flexDirection: "row", gap: 10 },
    logicBody: { gap: 12 },
    headerTextWrap: { flex: 1, gap: 2, minWidth: 0 },
    headerIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    headerTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    headerSub: { color: colors.textMuted, fontFamily: F.medium, fontSize: 13 },
    ctxRow: { gap: 3 },
    ctxLabel: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    ctxValue: {
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    noteText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    warnPill: {
      alignItems: "center",
      backgroundColor: "rgba(245,158,11,0.2)",
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    warnPillText: {
      color: "#FBBF24",
      fontFamily: F.bold,
      fontSize: 11,
    },
    warnBox: {
      backgroundColor: "rgba(245,158,11,0.1)",
      borderColor: "rgba(245,158,11,0.28)",
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 4,
      padding: 12,
    },
    warnLabel: {
      color: "#FBBF24",
      fontFamily: F.bold,
      fontSize: 12,
    },
    warnBody: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    inputWrap: { position: "relative" },
    input: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
      minHeight: 88,
      paddingBottom: 12,
      paddingLeft: 14,
      paddingRight: 48,
      paddingTop: 12,
      textAlignVertical: "top",
    },
    micBtn: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      position: "absolute",
      right: 10,
      top: 10,
      width: 32,
    },
    micBtnActive: {
      backgroundColor: "rgba(239,68,68,0.15)",
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 13 },
    photoChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    photoChip: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 999,
      flexDirection: "row",
      gap: 6,
      maxWidth: "100%",
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    photoChipText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      maxWidth: 120,
    },
    attachBtn: { flex: 1, flexDirection: "row", gap: 6 },
    footerRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
    },
    footerHint: { color: colors.textMuted, flex: 1, fontFamily: F.medium, fontSize: 12 },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 14,
      flex: 1.2,
      flexDirection: "row",
      gap: 6,
      justifyContent: "center",
      minHeight: 46,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    primaryBtnText: { color: colors.background, fontFamily: F.bold, fontSize: 14 },
    btnDisabled: { opacity: 0.5 },
    flex1: { flex: 1 },
    ghostBtn: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flex: 1,
      justifyContent: "center",
      minHeight: 46,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    ghostBtnText: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13 },
    previewWrap: { gap: 10 },
    summaryBox: {
      backgroundColor: "rgba(255,111,34,0.1)",
      borderColor: "rgba(255,111,34,0.25)",
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 4,
      padding: 12,
    },
    summaryEyebrow: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    summaryText: {
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    diffBox: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 3,
      padding: 12,
    },
    diffHead: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12 },
    diffLine: {
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
    },
    actionRow: { alignItems: "center", flexDirection: "row", gap: 8, marginTop: 2 },
  });
}
