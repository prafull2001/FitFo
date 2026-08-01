/**
 * Post-session swim logging flow — a tap-driven, one-question-per-screen pass
 * that mirrors the swim intake's shape: status → effort → volume → notes →
 * recap. A missed session short-circuits straight to notes.
 *
 * All branching lives in `lib/swimSessionLog.ts` so it can be unit-tested; this
 * file only renders. Swim-only: lift sessions never reach it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { FitFoModal, useStatusBarInset } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { swimDistanceLabel, swimPayload } from "../../lib/swimProgram";
import {
  EMPTY_SWIM_LOG,
  RPE_SCALE,
  STATUS_OPTIONS,
  canAdvanceSwimLog,
  distancePresets,
  initialDistance,
  isSkipped,
  notesPlaceholder,
  parseDistance,
  rpeDescriptor,
  rpeVerdict,
  rpeVerdictHint,
  rpeVerdictLabel,
  stepTitle,
  swimLogFromExisting,
  swimLogRecap,
  swimLogToSubmission,
  visibleSwimLogSteps,
  type SwimLogForm,
  type SwimLogStepId,
} from "../../lib/swimSessionLog";
import { logSwimSession, type SwimSessionLog } from "../../lib/swimApi";
import type { CoachingProgramWorkout } from "../../types";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

export interface SwimLogTarget {
  workout: CoachingProgramWorkout;
  weekNumber: number;
}

interface SwimSessionLogFlowProps {
  accessToken: string;
  themeMode: ThemeMode;
  target: SwimLogTarget | null;
  existing: SwimSessionLog | null;
  onClose: () => void;
  onSaved: () => void;
}

export function SwimSessionLogFlow({
  accessToken,
  themeMode,
  target,
  existing,
  onClose,
  onSaved,
}: SwimSessionLogFlowProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const topInset = useStatusBarInset();

  const swim = swimPayload(target?.workout) ?? null;
  const prescribedDistance = swim?.total_distance ?? null;
  const recommendedRpe = swim?.target_rpe ?? null;

  const [form, setForm] = useState<SwimLogForm>({ ...EMPTY_SWIM_LOG });
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = useMemo(() => visibleSwimLogSteps(form), [form]);
  const step: SwimLogStepId = steps[Math.min(stepIndex, steps.length - 1)];
  const isRecap = step === "recap";
  const canAdvance = canAdvanceSwimLog(step, form);

  // Restart (or resume an edit) each time the flow opens on a new session.
  useEffect(() => {
    if (!target) return;
    setForm(swimLogFromExisting(existing));
    setStepIndex(0);
    setError(null);
    setSaving(false);
  }, [target, existing]);

  const patch = useCallback((next: Partial<SwimLogForm>) => {
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const save = useCallback(async () => {
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      await logSwimSession(
        accessToken,
        swimLogToSubmission(form, {
          week: target.weekNumber,
          day: target.workout.day ?? 1,
          sessionName: target.workout.name,
          session: swim,
        }),
      );
      onSaved();
    } catch {
      setError("Couldn't save. Check your connection and try again.");
      setSaving(false);
    }
  }, [accessToken, form, onSaved, swim, target]);

  const goNext = useCallback(() => {
    if (isRecap) {
      void save();
      return;
    }
    setStepIndex((i) => i + 1);
  }, [isRecap, save]);

  const goBack = useCallback(() => {
    if (stepIndex === 0) {
      onClose();
      return;
    }
    setStepIndex((i) => Math.max(0, i - 1));
  }, [onClose, stepIndex]);

  // Picking a status starts a fresh answer set — a session flipped to "missed"
  // must not keep the effort and volume from a previous pass.
  const pickStatus = useCallback(
    (value: SwimLogForm["status"]) => {
      const next: SwimLogForm =
        value === "skipped"
          ? { ...form, status: value, actualRpe: null, distance: "" }
          : { ...form, status: value };
      next.distance = next.distance || initialDistance(next, prescribedDistance);
      setForm(next);
      setStepIndex((i) => i + 1);
    },
    [form, prescribedDistance],
  );

  const verdict = rpeVerdict(form.actualRpe, recommendedRpe);

  return (
    <FitFoModal
      visible={Boolean(target)}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[styles.screen, { paddingTop: topInset + 8 }]}>
          <View style={styles.head}>
            <Pressable onPress={goBack} hitSlop={12} style={styles.headBtn}>
              <Ionicons
                name={stepIndex === 0 ? "close" : "chevron-back"}
                size={22}
                color={theme.colors.textMuted}
              />
            </Pressable>
            <View style={styles.headTitle}>
              <Text style={styles.eyebrow} numberOfLines={1}>
                {target?.workout.name ?? "Session"}
              </Text>
              <Text style={styles.headMeta}>
                Week {target?.weekNumber} · Day {target?.workout.day ?? 1}
              </Text>
            </View>
            <View style={styles.headBtn} />
          </View>

          <View style={styles.progressTrack}>
            {steps.map((id, index) => (
              <View
                key={id}
                style={[styles.progressBar, index <= stepIndex && styles.progressBarOn]}
              />
            ))}
          </View>

          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.question}>{stepTitle(step, form)}</Text>

            {step === "status" ? (
              <View style={styles.options}>
                {STATUS_OPTIONS.map((option) => {
                  const on = form.status === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      style={[styles.option, on && styles.optionOn]}
                      onPress={() => pickStatus(option.value)}
                    >
                      <Ionicons
                        name={option.icon as never}
                        size={20}
                        color={on ? theme.colors.background : theme.colors.primary}
                      />
                      <View style={styles.optionText}>
                        <Text style={[styles.optionLabel, on && styles.onDark]}>
                          {option.label}
                        </Text>
                        <Text style={[styles.optionHint, on && styles.onDarkMuted]}>
                          {option.hint}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {step === "rpe" ? (
              <>
                {recommendedRpe != null ? (
                  <Text style={styles.hint}>
                    This session was written for RPE {recommendedRpe}.
                  </Text>
                ) : null}
                <View style={styles.rpeRow}>
                  {RPE_SCALE.map((value) => {
                    const on = form.actualRpe === value;
                    const isTarget = recommendedRpe === value;
                    return (
                      <Pressable
                        key={value}
                        style={[
                          styles.rpe,
                          isTarget && !on && styles.rpeTarget,
                          on && styles.rpeOn,
                        ]}
                        onPress={() => patch({ actualRpe: value })}
                      >
                        <Text style={[styles.rpeText, on && styles.onDark]}>{value}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.rpeDescriptor}>{rpeDescriptor(form.actualRpe)}</Text>
                {verdict ? (
                  <View style={styles.verdict}>
                    <Text style={styles.verdictLabel}>{rpeVerdictLabel(verdict)}</Text>
                    <Text style={styles.verdictHint}>{rpeVerdictHint(verdict)}</Text>
                  </View>
                ) : null}
              </>
            ) : null}

            {step === "distance" ? (
              <>
                {prescribedDistance ? (
                  <Text style={styles.hint}>
                    Prescribed {swimDistanceLabel(prescribedDistance, swim?.unit)}.
                  </Text>
                ) : null}
                <View style={styles.chips}>
                  {distancePresets(prescribedDistance).map((preset) => {
                    const on = parseDistance(form.distance) === preset.value;
                    return (
                      <Pressable
                        key={preset.label}
                        style={[styles.chip, on && styles.chipOn]}
                        onPress={() => patch({ distance: String(preset.value) })}
                      >
                        <Text style={[styles.chipText, on && styles.onDark]}>
                          {preset.label}
                        </Text>
                        <Text style={[styles.chipSub, on && styles.onDarkMuted]}>
                          {swimDistanceLabel(preset.value, swim?.unit)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.subLabel}>Or enter it exactly</Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={[styles.input, styles.inputFlex]}
                    value={form.distance}
                    onChangeText={(text) => patch({ distance: text.replace(/[^\d]/g, "") })}
                    keyboardType="number-pad"
                    placeholder="0"
                    placeholderTextColor={theme.colors.textMuted}
                  />
                  <Text style={styles.inputUnit}>{swim?.unit ?? "yd"}</Text>
                </View>
                <Text style={styles.optionalNote}>Optional — skip if you didn't count.</Text>
              </>
            ) : null}

            {step === "notes" ? (
              <>
                <TextInput
                  style={[styles.input, styles.textarea]}
                  value={form.notes}
                  onChangeText={(notes) => patch({ notes })}
                  placeholder={notesPlaceholder(form)}
                  placeholderTextColor={theme.colors.textMuted}
                  multiline
                  maxLength={2000}
                  autoFocus
                />
                <Text style={styles.optionalNote}>
                  {isSkipped(form)
                    ? "Optional, but it helps your coach plan around it."
                    : "Optional — this is what your coach reads first."}
                </Text>
              </>
            ) : null}

            {isRecap ? (
              <View style={styles.recap}>
                {swimLogRecap(form, swim).map((row) => (
                  <View key={row.label} style={styles.recapRow}>
                    <Text style={styles.recapLabel}>{row.label}</Text>
                    <Text style={styles.recapValue}>{row.value}</Text>
                  </View>
                ))}
                <Text style={styles.recapFoot}>
                  Your coach sees this straight away, and it feeds the rebuild of next
                  week&apos;s sessions.
                </Text>
              </View>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              style={[styles.next, (!canAdvance || saving) && styles.nextDisabled]}
              disabled={!canAdvance || saving}
              onPress={goNext}
            >
              {saving ? (
                <ActivityIndicator color={theme.colors.background} size="small" />
              ) : (
                <Text style={styles.nextText}>{isRecap ? "Save session" : "Next"}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    flex: { flex: 1 },
    screen: { flex: 1, backgroundColor: theme.colors.background },

    head: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingBottom: 12,
    },
    headBtn: { width: 40, height: 32, alignItems: "center", justifyContent: "center" },
    headTitle: { flex: 1, alignItems: "center", gap: 2 },
    eyebrow: { fontFamily: F.bold, fontSize: 14, color: theme.colors.textPrimary },
    headMeta: { fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },

    progressTrack: { flexDirection: "row", gap: 4, paddingHorizontal: 20, paddingBottom: 22 },
    progressBar: {
      flex: 1,
      height: 3,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
    },
    progressBarOn: { backgroundColor: theme.colors.primary },

    body: { paddingHorizontal: 20, paddingBottom: 32, gap: 14 },
    question: {
      fontFamily: F.bold,
      fontSize: 26,
      lineHeight: 32,
      letterSpacing: -0.6,
      color: theme.colors.textPrimary,
      marginBottom: 2,
    },
    hint: { fontFamily: F.medium, fontSize: 13.5, color: theme.colors.textSecondary },
    subLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
      marginTop: 10,
    },
    optionalNote: { fontFamily: F.medium, fontSize: 12, color: theme.colors.textMuted },
    onDark: { color: theme.colors.background },
    onDarkMuted: { color: theme.colors.background, opacity: 0.75 },

    options: { gap: 10 },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingVertical: 16,
      paddingHorizontal: 16,
    },
    optionOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    optionText: { flex: 1, gap: 3 },
    optionLabel: { fontFamily: F.bold, fontSize: 15.5, color: theme.colors.textPrimary },
    optionHint: { fontFamily: F.medium, fontSize: 12.5, color: theme.colors.textMuted },

    rpeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
    rpe: {
      width: 52,
      height: 52,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    /** Dashed outline marks the RPE the session was written for. */
    rpeTarget: { borderColor: theme.colors.primary, borderStyle: "dashed", borderWidth: 1.5 },
    rpeOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    rpeText: { fontFamily: F.bold, fontSize: 17, color: theme.colors.textPrimary },
    rpeDescriptor: {
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.textSecondary,
      minHeight: 20,
      marginTop: 6,
    },
    verdict: {
      gap: 4,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 14,
      marginTop: 4,
    },
    verdictLabel: { fontFamily: F.bold, fontSize: 14, color: theme.colors.primary },
    verdictHint: {
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },

    chips: { flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 4 },
    chip: {
      gap: 2,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingVertical: 12,
      paddingHorizontal: 16,
    },
    chipOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    chipText: { fontFamily: F.bold, fontSize: 14, color: theme.colors.textPrimary },
    chipSub: { fontFamily: F.medium, fontSize: 11.5, color: theme.colors.textMuted },

    inputRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    inputFlex: { flex: 1 },
    input: {
      fontFamily: F.medium,
      fontSize: 16,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    inputUnit: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textMuted, width: 30 },
    textarea: { minHeight: 140, textAlignVertical: "top", lineHeight: 22 },

    recap: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 6,
    },
    recapRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 14,
      paddingVertical: 13,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    recapLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
      paddingTop: 2,
    },
    recapValue: {
      flex: 1,
      textAlign: "right",
      fontFamily: F.medium,
      fontSize: 13.5,
      lineHeight: 19,
      color: theme.colors.textPrimary,
    },
    recapFoot: {
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      color: theme.colors.textMuted,
      paddingVertical: 14,
    },

    error: { fontFamily: F.medium, fontSize: 13, color: "#E07B6A" },

    footer: {
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 28,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    next: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: theme.colors.primary,
      paddingVertical: 15,
    },
    nextDisabled: { opacity: 0.4 },
    nextText: { fontFamily: F.bold, fontSize: 15.5, color: theme.colors.background },
  });
}
