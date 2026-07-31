/**
 * Swim training plan — the swim-vertical parallel to HubPlanScreen's lift view.
 * Reached only when `isSwimProgram(program)` is true, so lift clients never see
 * it and this file never has to understand sets/reps. See docs/swim-vertical.md.
 *
 * Sessions render as TrainingPeaks-style plain text: warm-up / drills / main /
 * cool-down, each with the coach's rationale. Owns its own swim API calls so no
 * swim-shaped callbacks have to be threaded through the shared lift props.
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
import { FitFoModal } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { isProgramWeekLocked, resolveTrainableProgramWeek } from "../../lib/coachingProgramPlan";
import {
  swimBlockHeading,
  swimDistanceLabel,
  swimPayload,
  swimProgramUnit,
  swimSessionSubtitle,
  swimSessionsForWeek,
  swimWeekVolume,
} from "../../lib/swimProgram";
import {
  getSwimIntake,
  listSwimSessionLogs,
  logSwimSession,
  submitSwimIntake,
  type SwimIntakeRow,
  type SwimIntakeSubmission,
  type SwimSessionLog,
} from "../../lib/swimApi";
import type { CoachingProgram, CoachingProgramWorkout } from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { HubDetailBackNav } from "../HubDetailBackNav";
import { COACHING_PAGE, coachingCardBorder } from "../coaching/coachingTabStyles";
import { SwimIntakeCard } from "../coaching/SwimIntakeCard";

const RPE_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

interface SwimPlanScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  coachName: string;
  program: CoachingProgram | null;
  currentWeek: number | null;
  embedded?: boolean;
  onBack?: () => void;
  /** Re-pull /coaching/client/me so a newly built block shows up. */
  onRefresh: () => void;
  /** Opens the weekly check-in when a newer week is waiting to unlock. */
  onOpenCheckIn?: () => void;
}

export function SwimPlanScreen({
  accessToken,
  themeMode,
  coachName,
  program,
  currentWeek,
  embedded = false,
  onBack,
  onRefresh,
  onOpenCheckIn,
}: SwimPlanScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [expanded, setExpanded] = useState<string | null>(null);
  const [intakeCompleted, setIntakeCompleted] = useState<boolean | null>(null);
  const [logs, setLogs] = useState<SwimSessionLog[]>([]);
  const [logTarget, setLogTarget] = useState<{
    workout: CoachingProgramWorkout;
    weekNumber: number;
  } | null>(null);

  const weeks = program?.weeks ?? [];
  const resolved = useMemo(
    () => resolveTrainableProgramWeek(weeks, currentWeek),
    [weeks, currentWeek],
  );
  const week = weeks[resolved.displayWeek - 1] ?? null;
  const sessions = useMemo(() => swimSessionsForWeek(week), [week]);
  const unit = useMemo(() => swimProgramUnit(program), [program]);
  const weekVolume = useMemo(() => swimWeekVolume(week), [week]);

  const loggedKeys = useMemo(
    () => new Set(logs.map((log) => `${log.week}:${log.day}`)),
    [logs],
  );

  const loadIntake = useCallback(async (): Promise<SwimIntakeRow | null> => {
    const res = await getSwimIntake(accessToken);
    return res.intake;
  }, [accessToken]);

  useEffect(() => {
    let cancelled = false;
    getSwimIntake(accessToken)
      .then((res) => {
        if (!cancelled) setIntakeCompleted(res.completed);
      })
      .catch(() => {
        if (!cancelled) setIntakeCompleted(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const refreshLogs = useCallback(() => {
    listSwimSessionLogs(accessToken)
      .then((res) => setLogs(res.logs ?? []))
      .catch(() => undefined);
  }, [accessToken]);

  useEffect(() => {
    refreshLogs();
  }, [refreshLogs]);

  const handleSubmitIntake = useCallback(
    async (submission: SwimIntakeSubmission) => {
      await submitSwimIntake(accessToken, submission);
      setIntakeCompleted(true);
      onRefresh();
    },
    [accessToken, onRefresh],
  );

  const toggle = useCallback((key: string) => {
    setExpanded((prev) => (prev === key ? null : key));
  }, []);

  const backNav =
    !embedded && onBack ? <HubDetailBackNav onBack={onBack} themeMode={themeMode} /> : null;

  if (intakeCompleted === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  // Intake comes first: no brief, no plan.
  if (!intakeCompleted) {
    return (
      <ScrollView contentContainerStyle={styles.page}>
        {backNav}
        <CoachingPageHeader
          themeMode={themeMode}
          eyebrow="Swim"
          title="Training plan"
          subtitle={`${coachName} builds your first four weeks from this.`}
        />
        <SwimIntakeCard
          themeMode={themeMode}
          coachName={coachName}
          completed={false}
          onSubmit={handleSubmitIntake}
          onLoadIntake={loadIntake}
        />
      </ScrollView>
    );
  }

  if (!program || !sessions.length) {
    return (
      <ScrollView contentContainerStyle={styles.page}>
        {backNav}
        <CoachingPageHeader themeMode={themeMode} eyebrow="Swim" title="Training plan" />
        <View style={styles.empty}>
          <Ionicons name="water-outline" size={26} color={theme.colors.textMuted} />
          <Text style={styles.emptyTitle}>
            {program ? "This week is still locked" : "Your block is being built"}
          </Text>
          <Text style={styles.emptyBody}>
            {program
              ? "Finish this week's check-in and the next week opens."
              : `${coachName} is putting your first four weeks together. This usually takes a moment.`}
          </Text>
          <Pressable style={styles.emptyBtn} onPress={onRefresh}>
            <Text style={styles.emptyBtnText}>Refresh</Text>
          </Pressable>
        </View>
        <SwimIntakeCard
          themeMode={themeMode}
          coachName={coachName}
          completed
          onSubmit={handleSubmitIntake}
          onLoadIntake={loadIntake}
        />
      </ScrollView>
    );
  }

  return (
    <>
      <ScrollView contentContainerStyle={styles.page}>
        {backNav}
        <CoachingPageHeader
          themeMode={themeMode}
          eyebrow="Swim"
          title="Training plan"
          subtitle={`Week ${resolved.displayWeek}${week?.label ? ` · ${week.label}` : ""}`}
        />

        <View style={styles.summary}>
          <View style={styles.summaryItem}>
            <Text style={styles.summaryValue}>{sessions.length}</Text>
            <Text style={styles.summaryLabel}>Sessions</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryValue}>{swimDistanceLabel(weekVolume, unit) || "—"}</Text>
            <Text style={styles.summaryLabel}>This week</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryValue}>
              {weeks.filter((w) => !isProgramWeekLocked(w)).length}/{weeks.length}
            </Text>
            <Text style={styles.summaryLabel}>Weeks open</Text>
          </View>
        </View>

        {resolved.calendarWeekLocked && resolved.hasTrainableWeek && onOpenCheckIn ? (
          <Pressable style={styles.notice} onPress={onOpenCheckIn}>
            <Ionicons name="lock-closed-outline" size={16} color={theme.colors.primary} />
            <Text style={styles.noticeText}>
              Week {resolved.calendarWeek} is ready to unlock — submit this week&apos;s check-in.
            </Text>
          </Pressable>
        ) : null}

        {sessions.map((workout, index) => {
          const day = workout.day ?? index + 1;
          const key = `${resolved.displayWeek}:${day}`;
          const swim = swimPayload(workout);
          const isOpen = expanded === key;
          const done = loggedKeys.has(key);
          return (
            <View key={key} style={styles.session}>
              <Pressable style={styles.sessionHead} onPress={() => toggle(key)}>
                <View style={[styles.sessionDay, done && styles.sessionDayDone]}>
                  {done ? (
                    <Ionicons name="checkmark" size={17} color={theme.colors.background} />
                  ) : (
                    <Text style={styles.sessionDayText}>{day}</Text>
                  )}
                </View>
                <View style={styles.sessionTitleBlock}>
                  <Text style={styles.sessionTitle}>{workout.name}</Text>
                  <Text style={styles.sessionSub}>{swimSessionSubtitle(workout)}</Text>
                </View>
                <Ionicons
                  name={isOpen ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={theme.colors.textMuted}
                />
              </Pressable>

              {isOpen && swim ? (
                <View style={styles.sessionBody}>
                  {swim.blocks.map((block, blockIndex) => (
                    <View key={`${key}-${blockIndex}`} style={styles.block}>
                      <View style={styles.blockHead}>
                        <Text style={styles.blockLabel}>{swimBlockHeading(block)}</Text>
                        {block.distance ? (
                          <Text style={styles.blockDistance}>
                            {swimDistanceLabel(block.distance, swim.unit)}
                          </Text>
                        ) : null}
                      </View>
                      <Text style={styles.blockText}>{block.text}</Text>
                      {block.rationale ? (
                        <Text style={styles.blockWhy}>{block.rationale}</Text>
                      ) : null}
                    </View>
                  ))}

                  {swim.rationale ? (
                    <View style={styles.why}>
                      <Text style={styles.whyLabel}>Why this session</Text>
                      <Text style={styles.whyText}>{swim.rationale}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    style={[styles.logBtn, done && styles.logBtnDone]}
                    onPress={() => setLogTarget({ workout, weekNumber: resolved.displayWeek })}
                  >
                    <Ionicons
                      name={done ? "create-outline" : "checkmark-circle-outline"}
                      size={17}
                      color={done ? theme.colors.textPrimary : theme.colors.background}
                    />
                    <Text style={[styles.logBtnText, done && styles.logBtnTextDone]}>
                      {done ? "Edit my log" : "Log this session"}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <SwimSessionLogSheet
        accessToken={accessToken}
        themeMode={themeMode}
        target={logTarget}
        existing={
          logTarget
            ? logs.find(
                (l) =>
                  l.week === logTarget.weekNumber && l.day === (logTarget.workout.day ?? 1),
              ) ?? null
            : null
        }
        onClose={() => setLogTarget(null)}
        onSaved={() => {
          setLogTarget(null);
          refreshLogs();
        }}
      />
    </>
  );
}

/** Post-session logger: recommended vs actual RPE, volume and notes. */
function SwimSessionLogSheet({
  accessToken,
  themeMode,
  target,
  existing,
  onClose,
  onSaved,
}: {
  accessToken: string;
  themeMode: ThemeMode;
  target: { workout: CoachingProgramWorkout; weekNumber: number } | null;
  existing: SwimSessionLog | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const swim = swimPayload(target?.workout);
  const recommended = swim?.target_rpe ?? null;
  const prescribedDistance = swim?.total_distance ?? null;

  const [actualRpe, setActualRpe] = useState<number | null>(null);
  const [distance, setDistance] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset to the existing log (or the prescribed defaults) each time it opens.
  useEffect(() => {
    if (!target) return;
    setActualRpe(existing?.actual_rpe ?? null);
    setDistance(
      existing?.completed_distance != null
        ? String(existing.completed_distance)
        : prescribedDistance
          ? String(prescribedDistance)
          : "",
    );
    setNotes(existing?.notes ?? "");
    setError(null);
  }, [target, existing, prescribedDistance]);

  const save = useCallback(async () => {
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      const parsed = Number.parseInt(distance, 10);
      await logSwimSession(accessToken, {
        week: target.weekNumber,
        day: target.workout.day ?? 1,
        session_name: target.workout.name,
        ...(recommended != null ? { recommended_rpe: recommended } : {}),
        ...(actualRpe != null ? { actual_rpe: actualRpe } : {}),
        ...(Number.isFinite(parsed) && parsed > 0 ? { completed_distance: parsed } : {}),
        ...(swim?.unit ? { distance_unit: swim.unit } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      onSaved();
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }, [accessToken, actualRpe, distance, notes, onSaved, recommended, swim?.unit, target]);

  return (
    <FitFoModal visible={Boolean(target)} animationType="slide" onRequestClose={onClose}>
      <ScrollView contentContainerStyle={styles.sheet}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>{target?.workout.name ?? "Session"}</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={22} color={theme.colors.textMuted} />
          </Pressable>
        </View>

        <Text style={styles.sheetLabel}>How hard did it feel?</Text>
        {recommended != null ? (
          <Text style={styles.sheetHint}>Prescribed RPE {recommended}</Text>
        ) : null}
        <View style={styles.rpeRow}>
          {RPE_SCALE.map((value) => {
            const on = actualRpe === value;
            return (
              <Pressable
                key={value}
                style={[
                  styles.rpe,
                  on && styles.rpeOn,
                  recommended === value && !on && styles.rpeTarget,
                ]}
                onPress={() => setActualRpe(value)}
              >
                <Text style={[styles.rpeText, on && styles.rpeTextOn]}>{value}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.sheetLabel}>
          Distance completed{swim?.unit ? ` (${swim.unit})` : ""}
        </Text>
        <TextInput
          style={styles.sheetInput}
          value={distance}
          onChangeText={setDistance}
          keyboardType="number-pad"
          placeholder="Optional"
          placeholderTextColor={theme.colors.textMuted}
        />

        <Text style={styles.sheetLabel}>Notes for your coach</Text>
        <TextInput
          style={[styles.sheetInput, styles.sheetTextarea]}
          value={notes}
          onChangeText={setNotes}
          placeholder="How did it go? Anything that felt off?"
          placeholderTextColor={theme.colors.textMuted}
          multiline
          maxLength={2000}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          style={[styles.logBtn, styles.sheetSave, saving && styles.logBtnDisabled]}
          disabled={saving}
          onPress={save}
        >
          {saving ? (
            <ActivityIndicator color={theme.colors.background} size="small" />
          ) : (
            <Text style={styles.logBtnText}>Save session</Text>
          )}
        </Pressable>
      </ScrollView>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    page: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      paddingBottom: 48,
      gap: COACHING_PAGE.gap,
    },
    loading: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 60 },

    summary: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      paddingVertical: 14,
    },
    summaryItem: { flex: 1, alignItems: "center", gap: 3 },
    summaryDivider: {
      width: StyleSheet.hairlineWidth,
      alignSelf: "stretch",
      backgroundColor: theme.colors.borderSoft,
    },
    summaryValue: { fontFamily: F.bold, fontSize: 17, color: theme.colors.textPrimary },
    summaryLabel: {
      fontFamily: F.medium,
      fontSize: 10.5,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },

    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 9,
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: COACHING_PAGE.btnRadius,
      paddingVertical: 11,
      paddingHorizontal: 12,
    },
    noticeText: { flex: 1, fontFamily: F.medium, fontSize: 12.5, color: theme.colors.textSecondary },

    session: {
      backgroundColor: theme.colors.surface,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    sessionHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: COACHING_PAGE.cardPad,
    },
    sessionDay: {
      width: 32,
      height: 32,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    sessionDayDone: { backgroundColor: theme.colors.primary },
    sessionDayText: { fontFamily: F.bold, fontSize: 14, color: theme.colors.primary },
    sessionTitleBlock: { flex: 1, gap: 2 },
    sessionTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    sessionSub: { fontFamily: F.medium, fontSize: 11.5, color: theme.colors.textMuted },

    sessionBody: {
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingBottom: COACHING_PAGE.cardPad,
      gap: 14,
    },
    block: { gap: 4 },
    blockHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
    blockLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    blockDistance: { fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },
    blockText: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      color: theme.colors.textPrimary,
    },
    blockWhy: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
      fontStyle: "italic",
      color: theme.colors.textMuted,
    },

    why: {
      gap: 4,
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: COACHING_PAGE.btnRadius,
      padding: 12,
    },
    whyLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    whyText: {
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },

    logBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: theme.colors.primary,
      paddingVertical: 12,
    },
    logBtnDone: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    logBtnDisabled: { opacity: 0.5 },
    logBtnText: { fontFamily: F.bold, fontSize: 14, color: theme.colors.background },
    logBtnTextDone: { color: theme.colors.textPrimary },

    empty: {
      alignItems: "center",
      gap: 10,
      backgroundColor: theme.colors.surface,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 32,
      paddingHorizontal: 20,
    },
    emptyTitle: { fontFamily: F.bold, fontSize: 16, color: theme.colors.textPrimary },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
      color: theme.colors.textMuted,
      maxWidth: 280,
    },
    emptyBtn: {
      marginTop: 6,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 10,
      paddingHorizontal: 22,
    },
    emptyBtnText: { fontFamily: F.semiBold, fontSize: 13, color: theme.colors.textPrimary },

    sheet: {
      padding: 20,
      paddingBottom: 48,
      gap: 10,
      backgroundColor: theme.colors.background,
      flexGrow: 1,
    },
    sheetHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginBottom: 6,
    },
    sheetTitle: { flex: 1, fontFamily: F.bold, fontSize: 19, color: theme.colors.textPrimary },
    sheetLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
      marginTop: 12,
    },
    sheetHint: { fontFamily: F.medium, fontSize: 12, color: theme.colors.textSecondary },
    sheetInput: {
      fontFamily: F.medium,
      fontSize: 15,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surface,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 11,
    },
    sheetTextarea: { minHeight: 96, textAlignVertical: "top" },
    sheetSave: { marginTop: 22 },

    rpeRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
    rpe: {
      width: 40,
      height: 40,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    rpeOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    /** Dashed outline marks the RPE the session was written for. */
    rpeTarget: { borderColor: theme.colors.primary, borderStyle: "dashed" },
    rpeText: { fontFamily: F.bold, fontSize: 14, color: theme.colors.textPrimary },
    rpeTextOn: { color: theme.colors.background },

    error: { fontFamily: F.medium, fontSize: 12.5, color: "#E07B6A", marginTop: 8 },
  });
}
