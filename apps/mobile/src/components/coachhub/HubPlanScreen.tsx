import { useEffect, useRef, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  coachingWorkoutNamesMatch,
  parseCoachingSessionNotes,
  sessionKeyForCoachingWorkout,
  isProgramWeekLocked,
  resolveTrainableProgramWeek,
} from "../../lib/coachingProgramPlan";
import {
  isFitFoProPlatformCoach,
  isWaitingForCoachDelivery,
} from "../../lib/coachingWaitState";
import { isSwimProgram } from "../../lib/swimProgram";
import { SwimPlanScreen } from "./SwimPlanScreen";
import type {
  CoachingCardioLog,
  CoachingIntakeSubmission,
  CoachingPlanDelivery,
  CoachingProgram,
  CoachingProgramCardioSession,
  CoachingProgramWorkout,
} from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import {
  COACHING_PAGE,
  coachingCardBorder,
  createCoachingPageStyles,
} from "../coaching/coachingTabStyles";
import { CoachingIntakeCard } from "../coaching/CoachingIntakeCard";
import { CoachPlanWaitingGate } from "../coaching/CoachPlanWaitingGate";
import { PresaleLaunchCountdown } from "../coaching/PresaleLaunchCountdown";
import { PlanExerciseNotes } from "./PlanExerciseNotes";
import {
  ScheduleCoachingWeekModal,
  trainingSessionsForWeek,
  type CoachingWeekAssignment,
} from "../ScheduleCoachingWeekModal";
import {
  ScheduleCoachingCardioModal,
  type CoachingCardioWeekAssignment,
} from "../ScheduleCoachingCardioModal";
import { completedCardioMinutesForWeek, isCardioSessionLogged, weekdayLabel } from "../../lib/coachingCardio";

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
  /** Real intake completion — not merely "has a roster row". */
  intakeCompleted?: boolean;
  coachHandle?: string | null;
  coachId?: string | null;
  coachPhotoUrl?: string | null;
  communityName?: string | null;
  /** Duo headshots when this is a 2:1 community. */
  duoAvatarUrls?: string[] | null;
  /** Length of entitlement.directCoaches (2+ ⇒ equal-duo / 2:1). */
  directCoachCount?: number | null;
  /** When false, suppress the blocking wait modal (tab not focused). */
  surfaceActive?: boolean;
  onStartWorkout?: (args: {
    workout: CoachingProgramWorkout;
    weekNumber: number;
    program: CoachingProgram;
    clientId: string;
  }) => void;
  /** Save week schedule with per-workout weekday assignments (0=Mon…6=Sun). */
  onScheduleWeek?: (assignments: CoachingWeekAssignment[]) => Promise<void>;
  /** Prefill + detect-mode detection for the schedule modal. */
  weekScheduleAssignments?: CoachingWeekAssignment[];
  onCompleteWorkout?: (args: { week: number; day: number; name: string }) => Promise<void>;
  onSubmitIntake?: (submission: CoachingIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<CoachingIntakeSubmission | null>;
  onDownloadNutrition?: () => void;
  /** Opens the logged-set detail/self-edit screen for a completed session. */
  onViewWorkoutLogs?: (sessionId: string) => void;
  /** Opens the weekly check-in flow (used when a newer calendar week is locked). */
  onOpenCheckIn?: () => void;
  cardioLogs?: CoachingCardioLog[];
  onScheduleCardioWeek?: (assignments: CoachingCardioWeekAssignment[]) => Promise<void>;
  onStartCardio?: (session: CoachingProgramCardioSession, weekNumber: number) => void;
  presalePreview?: boolean;
  presaleLaunchAt?: string | null;
  /** Required only for swim programs — the swim surface calls its own API. */
  accessToken?: string;
  /** Coach vertical. Used when there is no program yet so swim clients still hit SwimPlanScreen. */
  coachSport?: string | null;
}

/**
 * Plan surface for the member's vertical.
 *
 * Swim programs (or swim coaches before a program exists) render `SwimPlanScreen`;
 * everything else renders the lift view below, unchanged. Dispatching between
 * two components keeps each hook order independent and means the lift view
 * never has to know swim exists.
 */
export function HubPlanScreen(props: HubPlanScreenProps) {
  const swimSurface =
    Boolean(props.accessToken) &&
    (isSwimProgram(props.program) ||
      String(props.coachSport ?? "").trim().toLowerCase() === "swim");
  if (swimSurface && props.accessToken) {
    return (
      <SwimPlanScreen
        accessToken={props.accessToken}
        themeMode={props.themeMode}
        coachName={props.coachName}
        program={props.program}
        currentWeek={props.currentWeek}
        embedded={props.embedded}
        onBack={props.onBack}
        onRefresh={props.onRefresh}
        onOpenCheckIn={props.onOpenCheckIn}
      />
    );
  }
  return <LiftPlanScreen {...props} />;
}

/**
 * The hub plan detail: this week's training sessions.
 */
function LiftPlanScreen({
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
  intakeCompleted = false,
  coachHandle = null,
  coachId = null,
  coachPhotoUrl = null,
  communityName = null,
  duoAvatarUrls = null,
  directCoachCount = null,
  surfaceActive = true,
  onStartWorkout,
  onScheduleWeek,
  weekScheduleAssignments,
  onCompleteWorkout,
  onSubmitIntake,
  onLoadIntake,
  onDownloadNutrition,
  onViewWorkoutLogs,
  onOpenCheckIn,
  cardioLogs = [],
  onScheduleCardioWeek,
  onStartCardio,
  presalePreview = false,
  presaleLaunchAt = null,
}: HubPlanScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const onPrimary = themeMode === "dark" ? "#1a1208" : "#ffffff";
  const primaryTint = themeMode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)";
  const tabBarScrollPad = useTabBarScrollPadding();

  const weeks = program?.weeks ?? [];
  const totalWeeks = weeks.length;
  const weekResolution = resolveTrainableProgramWeek(weeks, currentWeek);
  const weekNumber = totalWeeks ? weekResolution.displayWeek : 0;
  const calendarWeek = weekResolution.calendarWeek;
  const thisWeek = totalWeeks ? weeks[weekNumber - 1] : null;
  const weekLocked = isProgramWeekLocked(thisWeek);
  const nextWeekLocked =
    weekResolution.calendarWeekLocked &&
    calendarWeek !== weekNumber &&
    weekResolution.hasTrainableWeek;
  const lockedWeeks = weeks.filter((w) => isProgramWeekLocked(w));

  const completedSessions = (recentSessions ?? []).filter((x) =>
    Boolean(x.completed_at),
  );
  const completedKeys = new Set(
    completedSessions
      .map((x) => {
        const meta = parseCoachingSessionNotes(x.notes);
        const week = meta.week ?? weekNumber;
        const day = meta.day ?? x.day;
        return day != null ? sessionKeyForCoachingWorkout(week, day) : null;
      })
      .filter(Boolean) as string[],
  );
  const sessionIdByKey = new Map<string, string>();
  for (const session of completedSessions) {
    const meta = parseCoachingSessionNotes(session.notes);
    const week = meta.week ?? weekNumber;
    const day = meta.day ?? session.day;
    if (day == null) continue;
    sessionIdByKey.set(sessionKeyForCoachingWorkout(week, day), session.id);
  }

  const isSessionDoneForWorkout = (
    workoutName: string | null | undefined,
    dayNumber: number,
  ): boolean => {
    const sessionKey = sessionKeyForCoachingWorkout(weekNumber, dayNumber);
    if (completedKeys.has(sessionKey)) return true;
    // Fallback when day keys drift but notes still carry the plan workout name.
    return completedSessions.some((session) => {
      const meta = parseCoachingSessionNotes(session.notes);
      const week = meta.week ?? weekNumber;
      if (week !== weekNumber) return false;
      return coachingWorkoutNamesMatch(workoutName, meta.name);
    });
  };

  const [busy, setBusy] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [schedulingWeek, setSchedulingWeek] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduleModalError, setScheduleModalError] = useState<string | null>(null);
  const [planPane, setPlanPane] = useState<"program" | "cardio">("program");
  const [cardioScheduleOpen, setCardioScheduleOpen] = useState(false);
  const [cardioScheduleSaving, setCardioScheduleSaving] = useState(false);
  const [cardioScheduleError, setCardioScheduleError] = useState<string | null>(null);
  const [infoExercise, setInfoExercise] = useState<{
    name: string;
    sets?: string;
    reps?: string;
    notes?: string | null;
  } | null>(null);

  const changePending = Boolean(planDelivery?.change_pending);
  const platformProCoach = isFitFoProPlatformCoach({
    id: coachId,
    handle: coachHandle,
    name: coachName,
  });
  const waitingForCoach = isWaitingForCoachDelivery({
    intakeCompleted,
    program,
    planDelivery,
    isPlatformProCoach: platformProCoach,
  });

  // Per-day view model: assign A/B/C badges to training days, flag rest days,
  // and mark the next-incomplete workout as the active ("Up next") session.
  const dayModels = (() => {
    let letter = 0;
    return (thisWeek?.workouts ?? []).map((workout, di) => {
      const dayNumber = workout.day ?? di + 1;
      const sessionKey = sessionKeyForCoachingWorkout(weekNumber, dayNumber);
      const exCount = workout.exercises?.length ?? 0;
      const isRest = exCount === 0;
      return {
        workout,
        di,
        dayNumber,
        sessionKey,
        exCount,
        isRest,
        isDone: done[di] || isSessionDoneForWorkout(workout.name, dayNumber),
        badge: isRest ? "" : String.fromCharCode(65 + letter++),
      };
    });
  })();
  const trainingDays = dayModels.filter((d) => !d.isRest);
  const doneCount = trainingDays.filter((d) => d.isDone).length;
  const activeDay = dayModels.find((d) => !d.isRest && !d.isDone);
  const activeIdx = activeDay ? activeDay.di : null;

  // Accordion: default-open the active day until the user taps a card.
  const [openDay, setOpenDay] = useState<number | null | undefined>(undefined);
  const resolvedOpenDay = openDay === undefined ? activeIdx : openDay;
  const toggleDay = (di: number) =>
    setOpenDay((cur) => {
      const base = cur === undefined ? activeIdx : cur;
      return base === di ? null : di;
    });

  const scheduleSessions = trainingSessionsForWeek(thisWeek?.workouts);
  const hasExistingSchedule = (weekScheduleAssignments?.length ?? 0) > 0;
  const cardioSessions = (thisWeek?.cardio ?? []).filter(
    (row): row is CoachingProgramCardioSession =>
      Boolean(row?.id && row.modality && typeof row.weekday === "number"),
  );
  const cardioTarget = thisWeek?.cardio_target?.mode === "weekly_target"
    ? thisWeek.cardio_target
    : null;
  const cardioMinutesDone = completedCardioMinutesForWeek(cardioLogs, weekNumber);
  const cardioTargetMinutes = Math.max(0, Number(cardioTarget?.total_minutes) || 0);
  const cardioProgress = cardioTargetMinutes
    ? Math.min(1, cardioMinutesDone / cardioTargetMinutes)
    : 0;

  const openScheduleModal = () => {
    if (!onScheduleWeek || scheduleSessions.length === 0 || schedulingWeek) return;
    setScheduleModalError(null);
    setScheduleModalOpen(true);
  };

  const saveCardioSchedule = async (assignments: CoachingCardioWeekAssignment[]) => {
    if (!onScheduleCardioWeek || cardioScheduleSaving) return;
    setCardioScheduleSaving(true);
    setCardioScheduleError(null);
    try {
      await onScheduleCardioWeek(assignments);
      setCardioScheduleOpen(false);
      onRefresh();
    } catch (error) {
      setCardioScheduleError(
        error instanceof Error ? error.message : "Could not save cardio schedule.",
      );
    } finally {
      setCardioScheduleSaving(false);
    }
  };

  const saveScheduleWeek = async (assignments: CoachingWeekAssignment[]) => {
    if (!onScheduleWeek || schedulingWeek) return;
    setSchedulingWeek(true);
    setScheduleModalError(null);
    try {
      await onScheduleWeek(assignments);
      setScheduleModalOpen(false);
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : "Couldn't save your schedule. Try again.";
      setScheduleModalError(message);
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

  const showPlan = Boolean(thisWeek) && !weekLocked && !waitingForCoach && !presalePreview;

  return (
    <View style={s.container}>
      {embedded ? (
        <View style={s.embeddedHeader}>
          <CoachingPageHeader
            eyebrow="Your coaching"
            title="Training plan"
            themeMode={themeMode}
            style={{ flex: 1, marginBottom: 0 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh plan"
            onPress={onRefresh}
            style={s.refreshBox}
            hitSlop={8}
          >
            <Ionicons name="refresh" size={15} color={c.primary} />
          </Pressable>
        </View>
      ) : (
        <View style={s.header}>
          {onBack ? (
            <Pressable accessibilityRole="button" onPress={onBack} style={s.iconBtn} hitSlop={10}>
              <Ionicons name="chevron-back" size={22} color={c.textPrimary} />
            </Pressable>
          ) : (
            <View style={s.iconBtn} />
          )}
          <Text style={s.headerTitle} numberOfLines={1}>
            Your plan
          </Text>
          <Pressable accessibilityRole="button" onPress={onRefresh} style={s.iconBtn} hitSlop={10}>
            <Ionicons name="refresh" size={17} color={c.primary} />
          </Pressable>
        </View>
      )}

      <ScrollView
        style={s.scroll}
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          waitingForCoach ? s.contentWaiting : null,
          // In-flow coaching nav needs a short pad; floating shell keeps the old inset.
          { paddingBottom: embedded ? COACHING_PAGE.scrollBottom : tabBarScrollPad },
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
            coachPhotoUrl={coachPhotoUrl}
            coachHandle={coachHandle}
            coachId={coachId}
            communityName={communityName}
            duoAvatarUrls={duoAvatarUrls}
            directCoachCount={directCoachCount}
            planDelivery={planDelivery}
            surfaceActive={surfaceActive}
            themeMode={themeMode}
            variant="plan"
            waiting
            action={
              onSubmitIntake && onLoadIntake ? (
                <CoachingIntakeCard
                  clientId={clientId}
                  coachName={coachName}
                  coachPhotoUrl={coachPhotoUrl}
                  coachHandle={coachHandle}
                  coachId={coachId}
                  completed
                  onSubmit={onSubmitIntake}
                  onLoadIntake={onLoadIntake}
                  onCompleted={onRefresh}
                  variant="plan-update"
                  appearance="link"
                  themeMode={themeMode}
                />
              ) : null
            }
          />
        ) : null}

        {/* Update-your-plan entry — sits above the week when a plan already exists. */}
        {onSubmitIntake && onLoadIntake && !waitingForCoach ? (
          <View style={s.intakeSection}>
            {changePending && !presalePreview ? (
              <View style={s.pendingNote}>
                <Ionicons name="time-outline" size={16} color={c.primary} />
                <Text style={s.pendingText}>Update in progress</Text>
              </View>
            ) : null}
            <CoachingIntakeCard
              clientId={clientId}
              coachName={coachName}
              coachPhotoUrl={coachPhotoUrl}
              coachHandle={coachHandle}
              coachId={coachId}
              completed
              onSubmit={onSubmitIntake}
              onLoadIntake={onLoadIntake}
              onCompleted={onRefresh}
              variant="plan-update"
              themeMode={themeMode}
            />
          </View>
        ) : null}

        {nextWeekLocked && !waitingForCoach && !presalePreview ? (
          <View style={s.unlockBanner}>
            <View style={s.unlockBannerCopy}>
              <Text style={s.unlockBannerTitle}>Week {calendarWeek} is locked</Text>
              <Text style={s.unlockBannerBody}>
                Showing Week {weekNumber} so you can keep training. Finish your Monday
                check-in to unlock Week {calendarWeek}.
              </Text>
            </View>
            {onOpenCheckIn ? (
              <Pressable
                accessibilityRole="button"
                onPress={onOpenCheckIn}
                style={s.unlockBannerBtn}
              >
                <Text style={[s.unlockBannerBtnText, { color: onPrimary }]}>
                  Go to check-in
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {showPlan && thisWeek ? (
          <View style={s.planWrap}>
            <View style={s.weekSummaryCard}>
              <View style={s.weekBlock}>
                <View style={s.weekHeadRow}>
                  <Text style={s.weekLabel}>
                    Week {weekNumber} of {totalWeeks}
                  </Text>
                  {planPane === "program" && onScheduleWeek && scheduleSessions.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={schedulingWeek}
                      onPress={openScheduleModal}
                      hitSlop={8}
                    >
                      {schedulingWeek ? (
                        <ActivityIndicator color={c.primary} size="small" />
                      ) : (
                        <Text style={s.scheduleWeekText}>
                          {hasExistingSchedule ? "Edit schedule ›" : "Schedule week ›"}
                        </Text>
                      )}
                    </Pressable>
                  ) : null}
                  {planPane === "cardio" && onScheduleCardioWeek && cardioSessions.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setCardioScheduleError(null);
                        setCardioScheduleOpen(true);
                      }}
                      hitSlop={8}
                    >
                      <Text style={s.scheduleWeekText}>Edit schedule ›</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={s.tickRow}>
                  {Array.from({ length: totalWeeks }).map((_, i) => (
                    <View
                      key={i}
                      style={[s.tick, { backgroundColor: i < weekNumber ? c.primary : c.track }]}
                    />
                  ))}
                </View>
              </View>

              <View style={s.paneToggle}>
                {(
                  [
                    { id: "program" as const, label: "Program" },
                    { id: "cardio" as const, label: "Cardio" },
                  ] as const
                ).map((pane) => {
                  const active = planPane === pane.id;
                  return (
                    <Pressable
                      key={pane.id}
                      accessibilityRole="button"
                      onPress={() => setPlanPane(pane.id)}
                      style={[s.paneChip, active ? s.paneChipOn : null]}
                    >
                      <Text style={[s.paneChipText, active ? s.paneChipTextOn : null]}>
                        {pane.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {planPane === "cardio" ? (
                <View style={s.daysHeadRow}>
                  <Text style={s.daysHeadLabel}>
                    {cardioTarget
                      ? `This week · ${cardioTargetMinutes} minute target`
                      : `This week · ${cardioSessions.length} ${cardioSessions.length === 1 ? "session" : "sessions"}`}
                  </Text>
                </View>
              ) : (
                <View style={s.daysHeadRow}>
                  <Text style={s.daysHeadLabel}>
                    This week · {trainingDays.length}{" "}
                    {trainingDays.length === 1 ? "day" : "days"}
                  </Text>
                  <Text style={s.daysHeadDone}>
                    {doneCount} of {trainingDays.length} done
                  </Text>
                </View>
              )}
            </View>

            {planPane === "cardio" ? (
              <View style={s.cardioBlock}>
                {cardioTarget ? (
                  <View style={s.cardioTargetCard}>
                    <Text style={s.cardioTargetTitle}>{cardioTargetMinutes} minutes of cardio this week</Text>
                    <Text style={s.cardioTargetProgress}>{cardioMinutesDone} / {cardioTargetMinutes} minutes completed</Text>
                    <View style={s.cardioProgressTrack}>
                      <View style={[s.cardioProgressFill, { width: `${cardioProgress * 100}%` }]} />
                    </View>
                    {cardioTarget.recommended_modality ? (
                      <Text style={s.dayMeta}>Recommended: {cardioTarget.recommended_modality}</Text>
                    ) : null}
                    {cardioTarget.notes ? <Text style={s.dayMeta}>{cardioTarget.notes}</Text> : null}
                    {onStartCardio ? (
                      <Pressable
                        accessibilityRole="button"
                        style={s.startBtn}
                        onPress={() => onStartCardio({
                          id: `weekly-target-${weekNumber}`,
                          weekday: new Date().getDay() === 0 ? 6 : new Date().getDay() - 1,
                          modality: cardioTarget.recommended_modality || "Cardio",
                          duration_min: cardioTarget.recommended_session_minutes || 30,
                          notes: cardioTarget.notes,
                          allow_client_modality: cardioTarget.allow_client_modality,
                        }, weekNumber)}
                      >
                        <Text style={[s.startBtnText, { color: onPrimary }]}>Log cardio</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : cardioSessions.length === 0 ? (
                  <View style={s.cardioEmpty}>
                    <Text style={s.cardioEmptyText}>No cardio scheduled this week.</Text>
                  </View>
                ) : (
                  <View style={s.dayList}>
                    {cardioSessions.map((session) => {
                      const logged = isCardioSessionLogged(session, cardioLogs, weekNumber);
                      return (
                        <View key={session.id} style={s.dayCard}>
                          <View style={s.dayHead}>
                            <View
                              style={[
                                s.badge,
                                {
                                  backgroundColor: logged ? c.successSoft : primaryTint,
                                },
                              ]}
                            >
                              {logged ? (
                                <Ionicons name="checkmark" size={22} color={c.success} />
                              ) : (
                                <Ionicons name="walk-outline" size={18} color={c.primary} />
                              )}
                            </View>
                            <View style={s.dayHeadText}>
                              <Text style={s.dayName}>{session.modality}</Text>
                              <Text style={s.dayMeta}>
                                {weekdayLabel(session.weekday)} · {session.duration_min} min
                                {logged ? " · Done" : ""}
                              </Text>
                              {session.notes?.trim() ? (
                                <Text style={s.dayMeta} numberOfLines={2}>
                                  {session.notes.trim()}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                          {!logged && onStartCardio ? (
                            <Pressable
                              accessibilityRole="button"
                              style={s.startBtn}
                              onPress={() => onStartCardio(session, weekNumber)}
                            >
                              <Text style={[s.startBtnText, { color: onPrimary }]}>Start</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : null}

            {planPane === "program" ? (
            <>
            {/* Day accordion */}
            <View style={s.dayList}>
              {dayModels.map((d) => {
                const expanded = !d.isRest && resolvedOpenDay === d.di;
                const isActive = d.di === activeIdx;
                const minutes = 20 + d.exCount * 6;
                const canStart = Boolean(onStartWorkout && program && clientId);
                const badgeStyle = d.isDone
                  ? { backgroundColor: c.successSoft }
                  : isActive
                    ? { backgroundColor: c.primary }
                    : { backgroundColor: primaryTint };
                return (
                  <View
                    key={d.di}
                    style={[s.dayCard, isActive ? s.dayCardActive : null]}
                  >
                    <Pressable
                      accessibilityRole={d.isRest ? undefined : "button"}
                      disabled={d.isRest}
                      onPress={() => toggleDay(d.di)}
                      style={s.dayHead}
                    >
                      <View style={[s.badge, badgeStyle]}>
                        {d.isDone ? (
                          <Ionicons name="checkmark" size={22} color={c.success} />
                        ) : d.isRest ? (
                          <Ionicons name="moon" size={18} color={c.textMuted} />
                        ) : (
                          <Text style={[s.badgeText, { color: isActive ? onPrimary : c.primaryBright }]}>
                            {d.badge}
                          </Text>
                        )}
                      </View>
                      <View style={s.dayHeadText}>
                        <View style={s.dayNameRow}>
                          <Text style={s.dayName} numberOfLines={1}>
                            {d.workout.name}
                          </Text>
                          {isActive ? <Text style={s.upNextPill}>Up next</Text> : null}
                        </View>
                        <Text style={s.dayMeta} numberOfLines={1}>
                          {d.isRest
                            ? "Mobility & sleep · optional"
                            : `${d.exCount} exercise${d.exCount === 1 ? "" : "s"} · ~${minutes} min`}
                        </Text>
                      </View>
                      {d.isRest ? null : expanded ? (
                        <Ionicons name="chevron-up" size={20} color={c.primary} />
                      ) : (
                        <Ionicons name="chevron-down" size={20} color={c.textMuted} />
                      )}
                    </Pressable>

                    {expanded ? (
                      <View style={s.dayBody}>
                        {d.workout.exercises.map((ex, ei) => {
                          const hasInfo = Boolean(ex.notes?.trim());
                          return (
                            <View key={ei} style={s.exCard}>
                              <Text style={s.exNum}>{String(ei + 1).padStart(2, "0")}</Text>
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
                                  <Ionicons name="information" size={16} color={c.textMuted} />
                                </Pressable>
                              ) : null}
                            </View>
                          );
                        })}

                        {d.isDone ? (
                          sessionIdByKey.has(d.sessionKey) && onViewWorkoutLogs ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => onViewWorkoutLogs(sessionIdByKey.get(d.sessionKey)!)}
                              style={s.doneAction}
                            >
                              <Ionicons name="checkmark-circle" size={18} color={c.success} />
                              <Text style={s.doneActionText}>Completed · View log</Text>
                            </Pressable>
                          ) : (
                            <View style={s.doneAction}>
                              <Ionicons name="checkmark-circle" size={18} color={c.success} />
                              <Text style={s.doneActionText}>Completed</Text>
                            </View>
                          )
                        ) : canStart ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              onStartWorkout!({
                                workout: d.workout,
                                weekNumber,
                                program: program!,
                                clientId: clientId!,
                              })
                            }
                            style={s.startAction}
                          >
                            <Ionicons name="play" size={17} color={onPrimary} />
                            <Text style={[s.startActionText, { color: onPrimary }]}>Start workout</Text>
                          </Pressable>
                        ) : onCompleteWorkout ? (
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy[d.di]}
                            onPress={() => markDone(d.di, d.workout)}
                            style={s.startAction}
                          >
                            {busy[d.di] ? (
                              <ActivityIndicator color={onPrimary} size="small" />
                            ) : (
                              <Text style={[s.startActionText, { color: onPrimary }]}>Mark done</Text>
                            )}
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            </>
            ) : null}
          </View>
        ) : null}

        {weekLocked && !waitingForCoach && !presalePreview ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>Week {weekNumber}</Text>
              <Text style={s.sectionTitle}>Not generated yet</Text>
            </View>
            <Text style={s.lockedBody}>
              Finish your weekly check-in to unlock Week {weekNumber}. It opens on
              Mondays, your coach builds the week around how last week actually went.
            </Text>
            {lockedWeeks.length > 1 ? (
              <Text style={s.lockedMeta}>
                {lockedWeeks.length} upcoming weeks will unlock after check-ins.
              </Text>
            ) : null}
            {onOpenCheckIn ? (
              <Pressable
                accessibilityRole="button"
                onPress={onOpenCheckIn}
                style={[s.unlockBannerBtn, { alignSelf: "flex-start", marginTop: 14 }]}
              >
                <Text style={[s.unlockBannerBtnText, { color: onPrimary }]}>
                  Go to check-in
                </Text>
              </Pressable>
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

      <ScheduleCoachingWeekModal
        error={scheduleModalError}
        initialAssignments={weekScheduleAssignments}
        isEditing={hasExistingSchedule}
        isSaving={schedulingWeek}
        onClose={() => {
          if (schedulingWeek) return;
          setScheduleModalOpen(false);
          setScheduleModalError(null);
        }}
        onSave={(assignments) => void saveScheduleWeek(assignments)}
        sessions={scheduleSessions}
        themeMode={themeMode}
        visible={scheduleModalOpen}
        weekNumber={weekNumber}
      />

      <ScheduleCoachingCardioModal
        error={cardioScheduleError}
        initialAssignments={cardioSessions.map((session) => ({
          id: session.id,
          weekday: session.weekday,
        }))}
        isEditing
        isSaving={cardioScheduleSaving}
        onClose={() => {
          if (cardioScheduleSaving) return;
          setCardioScheduleOpen(false);
          setCardioScheduleError(null);
        }}
        onSave={(assignments) => void saveCardioSchedule(assignments)}
        sessions={cardioSessions}
        themeMode={themeMode}
        visible={cardioScheduleOpen}
        weekNumber={weekNumber}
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
    <FitFoModal animationType="none" onRequestClose={onClose} transparent visible={visible}>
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
    </FitFoModal>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  const shared = createCoachingPageStyles(theme);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    embeddedHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      paddingBottom: 6,
    },
    refreshBox: {
      width: 32,
      height: 32,
      borderRadius: 10,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      alignItems: "center",
      justifyContent: "center",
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
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: 10,
    },
    contentEmbedded: { paddingTop: 0 },
    contentWaiting: { flexGrow: 1 },

    intakeSection: { gap: 8 },

    // ── week + days ──
    planWrap: { gap: COACHING_PAGE.gap },
    weekSummaryCard: {
      ...shared.card,
      ...shared.cardMuted,
      gap: 14,
    },
    weekBlock: { gap: 10 },
    weekHeadRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    weekLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    scheduleWeekText: { fontFamily: F.bold, fontSize: 12.5, color: c.primary },
    paneToggle: {
      flexDirection: "row",
      gap: 8,
    },
    paneChip: {
      flex: 1,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 10,
      alignItems: "center",
      backgroundColor: c.surfaceMuted,
    },
    paneChipOn: {
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.18)" : "rgba(71,88,240,0.12)",
      borderColor: c.primary,
    },
    paneChipText: { fontFamily: F.semiBold, fontSize: 14, color: c.textMuted },
    paneChipTextOn: { color: c.primary, fontFamily: F.bold },
    cardioBlock: { gap: 12 },
    cardioTargetCard: {
      backgroundColor: c.surface,
      borderColor: c.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      gap: 8,
      padding: 16,
    },
    cardioTargetTitle: { color: c.textPrimary, fontFamily: F.bold, fontSize: 18 },
    cardioTargetProgress: { color: c.textSecondary, fontFamily: F.medium, fontSize: 14 },
    cardioProgressTrack: { backgroundColor: c.track, borderRadius: 4, height: 8, overflow: "hidden" },
    cardioProgressFill: { backgroundColor: c.primary, borderRadius: 4, height: 8 },
    cardioEmpty: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderStyle: "dashed",
      padding: 20,
      alignItems: "center",
    },
    cardioEmptyText: { fontFamily: F.medium, fontSize: 14, color: c.textMuted, textAlign: "center" },
    startBtn: {
      marginTop: 10,
      marginHorizontal: 14,
      marginBottom: 14,
      borderRadius: 14,
      backgroundColor: c.primary,
      alignItems: "center",
      paddingVertical: 12,
    },
    startBtnText: { fontFamily: F.bold, fontSize: 15 },
    tickRow: { flexDirection: "row", gap: 5 },
    tick: { flex: 1, height: 5, borderRadius: 3 },

    daysHeadRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    daysHeadLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.3,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    daysHeadDone: { fontFamily: F.medium, fontSize: 11.5, color: c.textMuted },

    dayList: { gap: 11 },
    dayCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      overflow: "hidden",
    },
    dayCardActive: { borderColor: coachingCardBorder(theme), ...theme.shadows.card },
    dayHead: { flexDirection: "row", alignItems: "center", gap: 13, padding: 14 },
    badge: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeText: { fontFamily: F.black, fontSize: 17 },
    dayHeadText: { flex: 1, minWidth: 0, gap: 3 },
    dayNameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    dayName: { flexShrink: 1, fontFamily: F.bold, fontSize: 16, letterSpacing: -0.2, color: c.textPrimary },
    upNextPill: {
      fontFamily: F.bold,
      fontSize: 9.5,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: c.primary,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      borderRadius: 5,
      paddingHorizontal: 5,
      paddingVertical: 2,
      overflow: "hidden",
    },
    dayMeta: { fontFamily: F.medium, fontSize: 12.5, color: c.textMuted },

    dayBody: { paddingHorizontal: 14, paddingBottom: 14, gap: 8 },
    exCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      borderRadius: 14,
      paddingHorizontal: 13,
      paddingVertical: 11,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    exNum: { width: 22, textAlign: "center", fontFamily: F.bold, fontSize: 15, color: c.textMuted },
    exCardText: { flex: 1, minWidth: 0, gap: 4 },
    exName: { fontFamily: F.bold, fontSize: 14.5, letterSpacing: -0.1, color: c.textPrimary },
    exPrescription: { fontFamily: F.bold, fontSize: 11.5, color: c.primaryBright },
    exInfoBtn: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    startAction: {
      marginTop: 5,
      height: 48,
      borderRadius: 13,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    startActionText: { fontFamily: F.black, fontSize: 15 },
    doneAction: {
      marginTop: 5,
      height: 48,
      borderRadius: 13,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    doneActionText: { fontFamily: F.bold, fontSize: 14, color: c.success },

    // ── locked / empty ──
    section: {
      ...shared.card,
      ...shared.cardMuted,
      gap: 14,
    },
    sectionHead: { gap: 3 },
    eyebrow: shared.eyebrow,
    sectionTitle: { ...shared.cardTitle, fontSize: 20 },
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
    unlockBanner: {
      ...shared.card,
      ...shared.cardMuted,
      gap: 12,
      marginBottom: 4,
    },
    unlockBannerCopy: { gap: 4 },
    unlockBannerTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    unlockBannerBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
      color: c.textSecondary,
    },
    unlockBannerBtn: {
      alignSelf: "stretch",
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    unlockBannerBtnText: {
      fontFamily: F.black,
      fontSize: 14,
    },

    // ── pending-update note ──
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

    // ── exercise info modal ──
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
  });
}
