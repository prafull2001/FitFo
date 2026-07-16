import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  parseCoachingSessionNotes,
  sessionKeyForCoachingWorkout,
  isProgramWeekLocked,
} from "../../lib/coachingProgramPlan";
import { isWaitingForCoachDelivery } from "../../lib/coachingWaitState";
import type {
  CoachingIntakeSubmission,
  CoachingPlanDelivery,
  CoachingProgram,
  CoachingProgramWorkout,
} from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { COACHING_PAGE, createCoachingPageStyles } from "../coaching/coachingTabStyles";
import { CoachingIntakeCard } from "../coaching/CoachingIntakeCard";
import { CoachPlanWaitingGate } from "../coaching/CoachPlanWaitingGate";
import { PresaleLaunchCountdown } from "../coaching/PresaleLaunchCountdown";
import { PlanExerciseNotes } from "./PlanExerciseNotes";

interface HubPlanScreenProps {
  themeMode: ThemeMode;
  coachName: string;
  program: CoachingProgram | null;
  currentWeek: number | null;
  planDelivery: CoachingPlanDelivery | null;
  recentSessions?: { id: string; day?: number | null; completed_at: string | null; notes?: string | null }[];
  /** When true, hides the back chevron (used as a top-level coaching tab). */
  embedded?: boolean;
  onBack?: () => void;
  onRefresh: () => void;
  clientId?: string | null;
  onStartWorkout?: (args: {
    workout: CoachingProgramWorkout;
    weekNumber: number;
    program: CoachingProgram;
    clientId: string;
  }) => void;
  onScheduleWeek?: () => Promise<void>;
  onCompleteWorkout?: (args: { week: number; day: number; name: string }) => Promise<void>;
  onSubmitIntake?: (submission: CoachingIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<CoachingIntakeSubmission | null>;
  onDownloadNutrition?: () => void;
  /** Opens the logged-set detail/self-edit screen for a completed session. */
  onViewWorkoutLogs?: (sessionId: string) => void;
  presalePreview?: boolean;
  presaleLaunchAt?: string | null;
}

/**
 * The hub plan detail: this week's training sessions.
 */
export function HubPlanScreen({
  themeMode,
  coachName,
  program,
  currentWeek,
  planDelivery,
  recentSessions,
  embedded = false,
  onBack,
  onRefresh,
  clientId,
  onStartWorkout,
  onScheduleWeek,
  onCompleteWorkout,
  onSubmitIntake,
  onLoadIntake,
  onDownloadNutrition,
  onViewWorkoutLogs,
  presalePreview = false,
  presaleLaunchAt = null,
}: HubPlanScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const tabBarScrollPad = useTabBarScrollPadding();

  const weeks = program?.weeks ?? [];
  const totalWeeks = weeks.length;
  const weekNumber = totalWeeks ? Math.min(Math.max(currentWeek ?? 1, 1), totalWeeks) : 0;
  const thisWeek = totalWeeks ? weeks[weekNumber - 1] : null;
  const weekLocked = isProgramWeekLocked(thisWeek);
  const lockedWeeks = weeks.filter((w) => isProgramWeekLocked(w));

  const completedKeys = new Set(
    (recentSessions ?? [])
      .filter((x) => Boolean(x.completed_at))
      .map((x) => {
        const meta = parseCoachingSessionNotes(x.notes);
        const week = meta.week ?? weekNumber;
        const day = meta.day ?? x.day;
        return day != null ? sessionKeyForCoachingWorkout(week, day) : null;
      })
      .filter(Boolean) as string[],
  );
  const sessionIdByKey = new Map<string, string>();
  for (const session of recentSessions ?? []) {
    if (!session.completed_at) continue;
    const meta = parseCoachingSessionNotes(session.notes);
    const week = meta.week ?? weekNumber;
    const day = meta.day ?? session.day;
    if (day == null) continue;
    sessionIdByKey.set(sessionKeyForCoachingWorkout(week, day), session.id);
  }

  const [busy, setBusy] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [schedulingWeek, setSchedulingWeek] = useState(false);
  const [infoExercise, setInfoExercise] = useState<{
    name: string;
    sets?: string;
    reps?: string;
    notes?: string | null;
  } | null>(null);

  const changePending = Boolean(planDelivery?.change_pending);
  const waitingForCoach = isWaitingForCoachDelivery({
    intakeCompleted: Boolean(clientId),
    program,
    planDelivery,
  });

  const scheduleWeek = async () => {
    if (!onScheduleWeek || schedulingWeek) return;
    setSchedulingWeek(true);
    try {
      await onScheduleWeek();
    } finally {
      setSchedulingWeek(false);
    }
  };

  const markDone = async (dayIdx: number, workout: CoachingProgramWorkout) => {
    if (!onCompleteWorkout || busy[dayIdx] || done[dayIdx]) return;
    setBusy((b) => ({ ...b, [dayIdx]: true }));
    try {
      await onCompleteWorkout({
        week: weekNumber,
        day: workout.day ?? dayIdx + 1,
        name: workout.name,
      });
      setDone((d) => ({ ...d, [dayIdx]: true }));
    } finally {
      setBusy((b) => ({ ...b, [dayIdx]: false }));
    }
  };

  return (
    <View style={s.container}>
      {embedded ? (
        <View style={s.embeddedHeader}>
          <CoachingPageHeader
            eyebrow="Your coaching"
            title="Training plan"
            themeMode={themeMode}
          />
        </View>
      ) : (
        <View style={s.header}>
          {onBack ? (
            <Pressable accessibilityRole="button" onPress={onBack} style={s.iconBtn} hitSlop={10}>
              <Ionicons name="chevron-back" size={24} color={c.textPrimary} />
            </Pressable>
          ) : (
            <View style={s.iconBtn} />
          )}
          <Text style={s.headerTitle} numberOfLines={1}>
            Your plan
          </Text>
          <Pressable accessibilityRole="button" onPress={onRefresh} style={s.iconBtn} hitSlop={10}>
            <Ionicons name="refresh" size={20} color={c.primary} />
          </Pressable>
        </View>
      )}

      <ScrollView
        style={s.scroll}
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          { paddingBottom: tabBarScrollPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {presalePreview && presaleLaunchAt ? (
          <PresaleLaunchCountdown
            launchAt={presaleLaunchAt}
            coachName={coachName}
            themeMode={themeMode}
          />
        ) : waitingForCoach ? (
          <CoachPlanWaitingGate
            clientId={clientId}
            coachName={coachName}
            planDelivery={planDelivery}
            themeMode={themeMode}
            variant="plan"
            waiting
          />
        ) : null}

        {thisWeek && !weekLocked && !waitingForCoach && !presalePreview ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>
                Week {weekNumber} of {totalWeeks}
              </Text>
              <View style={s.sectionTitleRow}>
                <Text style={[s.sectionTitle, { flex: 1 }]}>
                  {thisWeek.label || program?.name || "This week"}
                </Text>
                {onScheduleWeek ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={schedulingWeek}
                    onPress={() => void scheduleWeek()}
                    style={s.scheduleWeekBtn}
                  >
                    {schedulingWeek ? (
                      <ActivityIndicator color={c.primary} size="small" />
                    ) : (
                      <Text style={s.scheduleWeekText}>Schedule week</Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
            </View>
            <View style={s.dayList}>
              {thisWeek.workouts.map((workout, di) => {
                const dayNumber = workout.day ?? di + 1;
                const sessionKey = sessionKeyForCoachingWorkout(weekNumber, dayNumber);
                const isDone = done[di] || completedKeys.has(sessionKey);
                const isRest = (workout.exercises?.length ?? 0) === 0;
                const canStart = Boolean(onStartWorkout && program && clientId && !isRest);
                return (
                  <View key={di} style={s.dayCard}>
                    <View style={s.dayHead}>
                      <Text style={s.dayName} numberOfLines={1}>
                        {workout.name}
                      </Text>
                      {isRest ? (
                        <Text style={s.restTag}>Rest</Text>
                      ) : isDone ? (
                        sessionIdByKey.has(sessionKey) && onViewWorkoutLogs ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="View and edit logged sets"
                            onPress={() =>
                              onViewWorkoutLogs(sessionIdByKey.get(sessionKey)!)
                            }
                          >
                            <Text style={s.doneTag}>Done ✓ · Edit</Text>
                          </Pressable>
                        ) : (
                          <Text style={s.doneTag}>Done ✓</Text>
                        )
                      ) : canStart ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            onStartWorkout!({
                              workout,
                              weekNumber,
                              program: program!,
                              clientId: clientId!,
                            })
                          }
                          style={s.startBtn}
                        >
                          <Text style={s.startBtnText}>Start</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy[di] || !onCompleteWorkout}
                          onPress={() => markDone(di, workout)}
                          style={s.startBtn}
                        >
                          {busy[di] ? (
                            <ActivityIndicator color={c.surface} size="small" />
                          ) : (
                            <Text style={s.startBtnText}>Mark done</Text>
                          )}
                        </Pressable>
                      )}
                    </View>
                    {workout.exercises?.length ? (
                      <View style={s.exList}>
                        {workout.exercises.map((ex, ei) => {
                          const hasInfo = Boolean(ex.notes?.trim());
                          return (
                            <View key={ei} style={s.exCard}>
                              <View style={s.exCardText}>
                                <Text style={s.exName} numberOfLines={1}>
                                  {ex.name}
                                </Text>
                                {ex.sets || ex.reps ? (
                                  <Text style={s.exPrescription}>
                                    {ex.sets || "?"} × {ex.reps || "?"}
                                  </Text>
                                ) : null}
                              </View>
                              {hasInfo ? (
                                <Pressable
                                  accessibilityLabel={`How to do ${ex.name}`}
                                  accessibilityRole="button"
                                  hitSlop={8}
                                  onPress={() =>
                                    setInfoExercise({
                                      name: ex.name,
                                      sets: ex.sets,
                                      reps: ex.reps,
                                      notes: ex.notes,
                                    })
                                  }
                                  style={s.exInfoBtn}
                                >
                                  <Ionicons name="information" size={16} color={c.primary} />
                                </Pressable>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {onSubmitIntake && onLoadIntake ? (
          <View style={s.intakeSection}>
            {changePending && !waitingForCoach && !presalePreview ? (
              <View style={s.pendingNote}>
                <Ionicons name="time-outline" size={16} color={c.primary} />
                <Text style={s.pendingText}>Update in progress</Text>
              </View>
            ) : null}
            <CoachingIntakeCard
              clientId={clientId}
              coachName={coachName}
              completed
              onSubmit={onSubmitIntake}
              onLoadIntake={onLoadIntake}
              onCompleted={onRefresh}
              variant="plan-update"
              themeMode={themeMode}
            />
          </View>
        ) : null}

        {weekLocked && !waitingForCoach && !presalePreview ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>Week {weekNumber}</Text>
              <Text style={s.sectionTitle}>Not generated yet</Text>
            </View>
            <Text style={s.lockedBody}>
              Finish your check-in to unlock Week {weekNumber}. Your coach builds it around how last
              week actually went.
            </Text>
            {lockedWeeks.length > 1 ? (
              <Text style={s.lockedMeta}>
                {lockedWeeks.length} upcoming weeks will unlock after check-ins.
              </Text>
            ) : null}
          </View>
        ) : null}

        {!thisWeek && !weekLocked && !waitingForCoach && !presalePreview ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>{coachName} is preparing your plan.</Text>
          </View>
        ) : null}
      </ScrollView>

      <ExerciseInfoModal
        exercise={infoExercise}
        onClose={() => setInfoExercise(null)}
        themeMode={themeMode}
        styles={s}
      />
    </View>
  );
}

function ExerciseInfoModal({
  exercise,
  onClose,
  themeMode,
  styles,
}: {
  exercise: { name: string; sets?: string; reps?: string; notes?: string | null } | null;
  onClose: () => void;
  themeMode: ThemeMode;
  styles: ReturnType<typeof createStyles>;
}) {
  const c = getTheme(themeMode).colors;
  const anim = useRef(new Animated.Value(0)).current;
  const visible = Boolean(exercise);

  useEffect(() => {
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: visible ? 200 : 140,
      useNativeDriver: true,
    }).start();
  }, [anim, visible]);

  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [24, 0] });

  return (
    <Modal animationType="none" onRequestClose={onClose} transparent visible={visible}>
      <Pressable onPress={onClose} style={styles.infoBackdrop}>
        <Animated.View style={{ opacity: anim, width: "100%" }}>
          <Pressable onPress={(e) => e.stopPropagation()} style={{ width: "100%" }}>
            <Animated.View style={[styles.infoSheet, { transform: [{ translateY }] }]}>
              <View style={styles.infoHandle} />
              <View style={styles.infoHead}>
                <View style={styles.infoHeadText}>
                  <Text style={styles.infoTitle}>{exercise?.name}</Text>
                  {exercise?.sets || exercise?.reps ? (
                    <Text style={styles.infoPrescription}>
                      {exercise?.sets || "?"} × {exercise?.reps || "?"}
                    </Text>
                  ) : null}
                </View>
                <Pressable accessibilityRole="button" hitSlop={10} onPress={onClose} style={styles.infoClose}>
                  <Ionicons name="close" size={18} color={c.textPrimary} />
                </Pressable>
              </View>
              <PlanExerciseNotes
                notes={exercise?.notes}
                sets={exercise?.sets}
                reps={exercise?.reps}
                themeMode={themeMode}
              />
            </Animated.View>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  const shared = createCoachingPageStyles(theme);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    embeddedHeader: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: 18,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    headerTitle: { flex: 1, textAlign: "center", fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    scroll: { flex: 1 },
    content: { paddingHorizontal: COACHING_PAGE.padH, paddingTop: 20, gap: 16 },
    contentEmbedded: { paddingTop: 4 },
    section: {
      ...shared.card,
      ...shared.cardMuted,
      gap: 14,
    },
    intakeSection: { gap: 12 },
    sectionHead: { gap: 3 },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    eyebrow: shared.eyebrow,
    sectionTitle: { ...shared.cardTitle, fontSize: 20 },
    scheduleWeekBtn: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 7,
      minWidth: 108,
      alignItems: "center",
    },
    scheduleWeekText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    dayList: { gap: 12 },
    dayCard: { borderRadius: 16, backgroundColor: c.surfaceMuted, padding: 14, gap: 8 },
    dayHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    dayName: { flex: 1, fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    restTag: { fontFamily: F.bold, fontSize: 12, color: c.textMuted, textTransform: "uppercase", letterSpacing: 0.5 },
    doneTag: { fontFamily: F.bold, fontSize: 12, color: c.success },
    startBtn: {
      borderRadius: 999,
      backgroundColor: c.primary,
      paddingHorizontal: 16,
      paddingVertical: 8,
      minWidth: 72,
      alignItems: "center",
      justifyContent: "center",
    },
    startBtnText: { fontFamily: F.bold, fontSize: 13, color: mode === "dark" ? "#1a1208" : "#fff" },
    exList: { gap: 8 },
    exCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    exCardText: { flex: 1, minWidth: 0, gap: 2 },
    exName: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    exPrescription: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    exInfoBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    infoBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.5)",
      justifyContent: "flex-end",
    },
    infoSheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 34,
      gap: 12,
    },
    infoHandle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: c.borderSoft,
      marginBottom: 4,
    },
    infoHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
    infoHeadText: { flex: 1, minWidth: 0, gap: 2 },
    infoTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    infoPrescription: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    infoClose: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    pendingNote: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 10,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    pendingText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    macroCell: {
      width: "23%",
      minWidth: 68,
      flexGrow: 1,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 10,
      gap: 2,
    },
    macroValue: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    macroLabel: { fontFamily: F.bold, fontSize: 10, textTransform: "uppercase", color: c.textMuted },
    preview: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 18,
      color: c.textSecondary,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      padding: 12,
    },
    actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    primaryBtn: {
      minHeight: 42,
      borderRadius: 12,
      backgroundColor: c.primary,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: "row",
      gap: 7,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryBtnText: { fontFamily: F.bold, fontSize: 13, color: mode === "dark" ? "#1a1208" : "#fff" },
    ghostBtn: {
      minHeight: 40,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
      alignItems: "center",
      justifyContent: "center",
    },
    ghostBtnText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    btnDisabled: { opacity: 0.45 },
    changeForm: { gap: 8, paddingTop: 2 },
    changeLabel: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    changeInput: {
      minHeight: 96,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: F.medium,
    },
    changeError: { fontFamily: F.medium, fontSize: 12, color: c.error },
    waitingCard: {
      gap: 5,
      alignItems: "flex-start",
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    waitingTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    waitingBody: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
      color: c.textMuted,
    },
    empty: {
      ...shared.card,
      ...shared.cardMuted,
      alignItems: "center",
    },
    emptyText: { ...shared.cardBody, textAlign: "center" },
    lockedBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
    },
    lockedMeta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      marginTop: 4,
    },
  });
}
