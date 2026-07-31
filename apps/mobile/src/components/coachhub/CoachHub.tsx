import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { Pressable, ScrollView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  checkInBadgeLabel,
  checkInSubmittedSubtitle,
  formatLiveTime,
} from "../../lib/coachHub";
import type {
  ClientDailyDashboard,
  CoachingHubCoach,
  CoachingHubCommunity,
  CoachingHubEntitlement,
  CoachingChatKind,
} from "../../lib/api";
import {
  fetchClientDailyDashboard,
  getClientChatConfig,
  getDailyCheckinToday,
  logCoachingCardio,
  scheduleCoachingCardioWeek,
} from "../../lib/api";
import type {
  CoachingIntakeSubmission,
  CoachingPlanDelivery,
  CoachingProgram,
  CoachingProgramCardioSession,
} from "../../types";
import { formatCoachDisplayName } from "../../lib/coachingCommunityDisplay";
import { resolveCoachingWorkoutToStart } from "../../lib/coachingProgramPlan";
import {
  liveSessionCalendarInputFromCoachingSession,
  syncLiveSessionToCalendar,
} from "../../lib/liveSessionCalendarSync";
import { ensureLiveSessionCalendarReady } from "../../lib/calendarSyncService";
import { FitFoModal } from "../../lib/appInsets";
import { PresaleLaunchCountdown } from "../coaching/PresaleLaunchCountdown";
import { HubPlanScreen } from "./HubPlanScreen";
import { CardioTimerScreen } from "./CardioTimerScreen";
import { DailyCheckInScreen } from "./DailyCheckInScreen";
import { WeeklyCheckInScreen } from "./WeeklyCheckInScreen";
import { LiveSessionsScreen } from "./LiveSessionsScreen";
import { NativeCoachChatScreen } from "./NativeCoachChatScreen";
import {
  HubDailyCommandCenter,
  type DailyDashboardActionKey,
} from "./HubDailyCommandCenter";
import {
  getMutedCoachingChats,
  isChannelMutedInMap,
  syncCoachingChatMutesFromServer,
} from "../../lib/coachingChatMute";
import {
  primeCoachingChatSeenFromSnapshot,
  setActiveCoachingChat,
} from "../../lib/coachingChatNotifications";
import { ManageSubscriptionScreen } from "./ManageSubscriptionScreen";
import { AddTestimonialScreen } from "./AddTestimonialScreen";
import { HubQuickAccessModal } from "../HubQuickAccessModal";
import { HubGridCard } from "./HubGridCard";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface CoachHubProps {
  accessToken: string;
  entitlements: CoachingHubEntitlement[];
  communities?: CoachingHubCommunity[];
  themeMode: ThemeMode;
  onRefresh: () => void;
  onOpenDiscover?: () => void;
  onOpenNutrition?: () => void;
  onViewCoachProfile?: (coach: CoachingHubCoach) => void;
  /** Hide the floating tab bar while a full-screen hub sub-view is open. */
  onImmersiveChange?: (immersive: boolean) => void;
  /** The member's current training plan, for the "Your Plan" card + detail. */
  program?: CoachingProgram | null;
  currentWeek?: number | null;
  planDelivery?: CoachingPlanDelivery | null;
  recentSessions?: { id: string; day?: number | null; completed_at: string | null; notes?: string | null }[];
  clientId?: string | null;
  onCompleteWorkout?: (args: { week: number; day: number; name: string }) => Promise<void>;
  onStartCoachingWorkout?: (args: {
    workout: import("../../types").CoachingProgramWorkout;
    weekNumber: number;
    program: import("../../types").CoachingProgram;
    clientId: string;
  }) => void;
  onScheduleCoachingProgramWeek?: (
    assignments: { day: number; weekday: number }[],
  ) => Promise<void>;
  weekScheduleAssignments?: { day: number; weekday: number }[];
  onSubmitIntake?: (submission: CoachingIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<CoachingIntakeSubmission | null>;
  onDownloadNutrition?: () => void;
  onViewWorkoutLogs?: (sessionId: string) => void;
  userId?: string;
  userEmail?: string | null;
  onProfileEmailSaved?: (email: string) => void;
  pendingChat?: { coachId: string; kind: CoachingChatKind } | null;
  onPendingChatHandled?: () => void;
  /** Deep-link into the live sessions sheet (Today / Workouts hub join CTA). */
  pendingOpenLive?: boolean;
  onPendingOpenLiveHandled?: () => void;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
  /**
   * "full" (default) keeps the legacy single-scroll hub (daily command center +
   * community). "coachTab" is the redesigned Coach destination: the daily block
   * lives on the separate Today tab, chats become a 3-across tile row.
   */
  variant?: "full" | "coachTab";
  /**
   * Whether to surface the standalone "Daily check-in" row. Hidden on the
   * low-tier (self-serve) flow, which doesn't include daily check-ins.
   */
  showDailyCheckin?: boolean;
}

type SubView =
  | { name: "hub" }
  | { name: "checkin" }
  | { name: "dailyCheckin" }
  | { name: "live" }
  | {
      name: "chat";
      kind: CoachingChatKind;
      /** Override when opening a specific 2:1 partner DM. */
      coachId?: string;
      coachName?: string;
    }
  | { name: "manage" }
  | { name: "testimonial" }
  | { name: "plan" };

export function CoachHub({
  accessToken,
  entitlements,
  communities = [],
  themeMode,
  onRefresh,
  onOpenNutrition,
  onViewCoachProfile,
  onImmersiveChange,
  program = null,
  currentWeek = null,
  planDelivery = null,
  recentSessions,
  clientId = null,
  onCompleteWorkout,
  onStartCoachingWorkout,
  onScheduleCoachingProgramWeek,
  weekScheduleAssignments,
  onSubmitIntake,
  onLoadIntake,
  onDownloadNutrition,
  onViewWorkoutLogs,
  userId = "",
  userEmail = null,
  onProfileEmailSaved,
  pendingChat = null,
  onPendingChatHandled,
  pendingOpenLive = false,
  onPendingOpenLiveHandled,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
  variant = "full",
  showDailyCheckin = true,
}: CoachHubProps) {
  const isCoachTab = variant === "coachTab";
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<SubView>({ name: "hub" });
  const [cardioTimer, setCardioTimer] = useState<{
    session: CoachingProgramCardioSession;
    weekNumber: number;
  } | null>(null);
  const [cardioSaving, setCardioSaving] = useState(false);
  const [chatEnabled, setChatEnabled] = useState<boolean | null>(null);
  const [mutedChats, setMutedChats] = useState<Record<string, true>>({});
  const [dailyDashboard, setDailyDashboard] = useState<ClientDailyDashboard | null>(null);
  const [dailyCheckinDone, setDailyCheckinDone] = useState(false);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const onImmersiveChangeRef = useRef(onImmersiveChange);
  onImmersiveChangeRef.current = onImmersiveChange;

  useEffect(() => {
    onImmersiveChangeRef.current?.(view.name !== "hub");
  }, [view.name]);

  useEffect(() => {
    return () => {
      onImmersiveChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getClientChatConfig(accessToken)
      .then((config) => {
        if (!cancelled) setChatEnabled(config.enabled);
      })
      .catch(() => {
        if (!cancelled) setChatEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const refreshMutedChats = useCallback(async () => {
    if (!userId.trim()) {
      setMutedChats({});
      return;
    }
    if (accessToken.trim()) {
      const merged = await syncCoachingChatMutesFromServer({ accessToken, userId });
      setMutedChats(merged);
      return;
    }
    setMutedChats(await getMutedCoachingChats(userId));
  }, [accessToken, userId]);

  useEffect(() => {
    void refreshMutedChats();
  }, [refreshMutedChats]);

  useEffect(() => {
    if (view.name === "hub") {
      void refreshMutedChats();
    }
  }, [refreshMutedChats, view.name]);

  const selectedCoachId =
    entitlements[Math.min(selected, Math.max(entitlements.length - 1, 0))]?.coach.id ?? null;

  const loadDailyCheckinStatus = useCallback(async () => {
    if (!accessToken.trim()) {
      setDailyCheckinDone(false);
      return;
    }
    try {
      const today = await getDailyCheckinToday(accessToken);
      setDailyCheckinDone(Boolean(today.completed || today.checkin));
    } catch {
      /* keep prior status */
    }
  }, [accessToken]);

  const loadDailyDashboard = useCallback(async () => {
    // The Coach tab (coachTab variant) doesn't render the daily command center —
    // the Today tab owns it and fetches its own — so skip the redundant call.
    if (isCoachTab || !accessToken.trim() || !selectedCoachId) {
      setDailyDashboard(null);
      setDailyLoading(false);
      setDailyError(null);
      return;
    }
    setDailyLoading(true);
    setDailyError(null);
    try {
      const payload = await fetchClientDailyDashboard(accessToken, selectedCoachId);
      setDailyDashboard(payload);
    } catch (err) {
      setDailyError(err instanceof Error ? err.message : "Couldn’t load today’s coaching.");
    } finally {
      setDailyLoading(false);
    }
  }, [accessToken, selectedCoachId, isCoachTab]);

  useEffect(() => {
    void loadDailyDashboard();
    void loadDailyCheckinStatus();
  }, [loadDailyDashboard, loadDailyCheckinStatus]);

  useEffect(() => {
    if (view.name === "hub") {
      void loadDailyDashboard();
      void loadDailyCheckinStatus();
    }
  }, [loadDailyDashboard, loadDailyCheckinStatus, view.name]);

  const refreshHub = useCallback(() => {
    onRefresh();
    void loadDailyDashboard();
    void loadDailyCheckinStatus();
  }, [onRefresh, loadDailyDashboard, loadDailyCheckinStatus]);

  useEffect(() => {
    if (!pendingChat) {
      return;
    }
    const index = entitlements.findIndex(
      (entry) =>
        entry.coach.id === pendingChat.coachId ||
        (entry.directCoaches ?? []).some((coach) => coach.id === pendingChat.coachId),
    );
    if (index >= 0) {
      setSelected(index);
    }
    // Never open a 1:1 DM for a low-tier grant, even from a deep link / push —
    // the entitlement's own tier wins over its offer tier.
    if (pendingChat.kind === "direct") {
      const targetEntitlement = index >= 0 ? entitlements[index] : entitlements[0];
      const targetTier =
        targetEntitlement?.tier ?? targetEntitlement?.offer?.tier ?? null;
      if (targetTier === "low_tier") {
        onPendingChatHandled?.();
        return;
      }
    }
    if (chatEnabled === false) {
      onPendingChatHandled?.();
      return;
    }
    if (chatEnabled !== true) {
      return;
    }
    const pendingName =
      entitlements
        .flatMap((entry) => entry.directCoaches ?? [])
        .find((coach) => coach.id === pendingChat.coachId)?.name?.trim() ||
      entitlements.find((entry) => entry.coach.id === pendingChat.coachId)?.coach.name?.trim() ||
      undefined;
    setActiveCoachingChat({ coachId: pendingChat.coachId, kind: pendingChat.kind });
    setView({
      name: "chat",
      kind: pendingChat.kind,
      coachId: pendingChat.coachId,
      coachName: pendingName,
    });
    if (userId.trim()) {
      void primeCoachingChatSeenFromSnapshot({
        accessToken,
        userId,
        coachId: pendingChat.coachId,
        kind: pendingChat.kind,
      });
    }
    onPendingChatHandled?.();
  }, [pendingChat, chatEnabled, entitlements, onPendingChatHandled, accessToken, userId]);

  useEffect(() => {
    if (!pendingOpenLive) return;
    setView({ name: "live" });
    onPendingOpenLiveHandled?.();
  }, [pendingOpenLive, onPendingOpenLiveHandled]);

  const active = entitlements[Math.min(selected, entitlements.length - 1)] ?? entitlements[0];

  useEffect(() => {
    const live = active?.live;
    if (!live || live.status !== "scheduled" || !live.id || !live.scheduledStartAt) return;
    const input = liveSessionCalendarInputFromCoachingSession({
      id: live.id,
      title: live.title,
      scheduledStartAt: live.scheduledStartAt,
    });
    if (!input) return;
    void (async () => {
      const ready = await ensureLiveSessionCalendarReady({ requestPermission: true });
      if (!ready.ready) return;
      await syncLiveSessionToCalendar(input);
    })();
  }, [
    active?.live?.id,
    active?.live?.scheduledStartAt,
    active?.live?.status,
    active?.live?.title,
  ]);

  if (!active) {
    return (
      <View style={[s.container, s.emptyState]}>
        <Text style={s.emptyTitle}>Almost ready</Text>
        <Text style={s.emptyBody}>Your hub will appear here automatically.</Text>
      </View>
    );
  }
  const coachName = formatCoachDisplayName({
    coachName: active.coach.name,
    handle: active.coach.handle,
    communityName: communities[0]?.name,
  });
  const coachId = active.coach.id;
  const directCoaches = (active.directCoaches ?? []).filter((coach) =>
    Boolean(coach?.id),
  );
  const hasDuoDirect = directCoaches.length > 1;
  // Low-tier (self-serve community) members don't get 1:1 DMs with the coach
  // (e.g. Jacob & Nuno) — community channels (General / News / Ask) stay open.
  // The grant's own tier wins over the offer's tier, mirroring
  // resolveCoachingTier: a low_tier access code must lock DMs even when the
  // coach has no published low_tier offer (or the offer reads high_tier).
  const resolvedTier = active.tier ?? active.offer?.tier ?? null;
  const canDirectMessage = resolvedTier !== "low_tier";
  // Low-tier community tab: lead with chat, push Calls to the end.
  const isLowTierTab = isCoachTab && resolvedTier === "low_tier";

  const openChat = (
    kind: CoachingChatKind,
    target?: { coachId: string; coachName?: string | null },
  ) => {
    if (chatEnabled === false) {
      Alert.alert(
        "Messaging unavailable",
        "Chat isn't configured on this server yet. Weekly check-ins and live calls still work.",
      );
      return;
    }
    const targetCoachId = target?.coachId?.trim() || coachId;
    // Prefer the person name for partner DMs — do not collapse to "Jacob & Nuno".
    const targetCoachName =
      target?.coachName?.trim() ||
      (targetCoachId === coachId ? coachName : targetCoachId);
    setActiveCoachingChat({ coachId: targetCoachId, kind });
    setView({
      name: "chat",
      kind,
      coachId: targetCoachId,
      coachName: targetCoachName,
    });
    if (userId.trim()) {
      void primeCoachingChatSeenFromSnapshot({
        accessToken,
        userId,
        coachId: targetCoachId,
        kind,
      });
    }
  };

  const openDirectChat = (target?: {
    coachId: string;
    coachName?: string | null;
  }) => {
    // Low-tier members never open a 1:1 DM, even via a deep link / pending chat.
    if (!canDirectMessage) {
      return;
    }
    if (target?.coachId) {
      openChat("direct", target);
      return;
    }
    if (hasDuoDirect) {
      const first = directCoaches[0]!;
      openChat("direct", {
        coachId: first.id,
        coachName: first.name,
      });
      return;
    }
    openChat("direct");
  };

  const goHub = () => {
    setActiveCoachingChat(null);
    setView({ name: "hub" });
  };

  const multiple = entitlements.length > 1;
  const checkIn = active.checkIn;
  const live = active.live;
  const checkInSubmitted = checkIn.submittedThisWeek;
  const checkInInterval = checkIn.intervalDays ?? 7;

  // Up to 3 distinct workouts pulled from the client's program, each with its
  // top few lifts, offered as favorite-workout picks on the check-in.
  const checkInWorkouts = (() => {
    const seen = new Set<string>();
    const out: { name: string; lifts: string[] }[] = [];
    for (const week of program?.weeks ?? []) {
      for (const workout of week.workouts ?? []) {
        const name = workout.name?.trim();
        if (!name || seen.has(name)) continue;
        const lifts = (workout.exercises ?? [])
          .map((exercise) => exercise.name?.trim())
          .filter((n): n is string => Boolean(n));
        if (lifts.length === 0) continue;
        seen.add(name);
        out.push({ name, lifts: lifts.slice(0, 3) });
        if (out.length >= 3) return out;
      }
    }
    return out;
  })();

  const startTodayWorkout = () => {
    if (!program || !clientId || !onStartCoachingWorkout) {
      setView({ name: "plan" });
      return;
    }
    const resolved = resolveCoachingWorkoutToStart({
      program,
      weekNumber: dailyDashboard?.today_workout?.week_number ?? currentWeek ?? 1,
      day: dailyDashboard?.today_workout?.day ?? null,
    });
    if (!resolved) {
      setView({ name: "plan" });
      return;
    }
    onStartCoachingWorkout({
      workout: resolved.workout,
      weekNumber: resolved.weekNumber,
      program,
      clientId,
    });
  };

  const handleDailyAction = (key: DailyDashboardActionKey) => {
    switch (key) {
      case "start_workout":
      case "continue_workout":
        startTodayWorkout();
        return;
      case "start_cardio": {
        const cardio = dailyDashboard?.today_workout?.cardio;
        const weekNumber =
          dailyDashboard?.today_workout?.week_number ?? currentWeek ?? 1;
        if (cardio?.modality) {
          setCardioTimer({
            session: {
              id: String(cardio.id || "").trim() || `cardio-${cardio.weekday ?? 0}`,
              weekday: Number(cardio.weekday ?? 0),
              modality: String(cardio.modality),
              duration_min: Number(cardio.duration_min || 20),
              notes: cardio.notes ?? undefined,
            },
            weekNumber,
          });
          return;
        }
        setView({ name: "plan" });
        return;
      }
      case "log_meal":
      case "finish_protein":
        onOpenNutrition?.();
        return;
      case "complete_checkin":
        setView({ name: "checkin" });
        return;
      case "view_weekly_review":
        setView({ name: "checkin" });
        return;
      case "review_updated_plan":
        setView({ name: "plan" });
        return;
      default:
        return;
    }
  };

  const checkInSubtitle = checkInSubmitted
    ? checkInSubmittedSubtitle(checkInInterval)
    : checkInBadgeLabel({ ...checkIn, intervalDays: checkInInterval }).replace(/^Due /, "Due ");
  const liveSubtitle = liveSubtitleText(live);
  const livePrimary = computeLivePrimary(live, () => setView({ name: "live" }));
  const isLiveNow = live.status === "live";
  const testimonial = active.testimonial ?? {
    canSubmit: false,
    locked: true,
    daysRemaining: 14,
    hasSubmitted: false,
  };
  const presalePreview = Boolean(
    active.subscription?.presalePreview && active.subscription?.launchAt,
  );
  const presaleLaunchAt = active.subscription?.launchAt ?? null;

  const checkInRingProgress = checkInSubmitted
    ? 100
    : checkIn.daysLeft != null
      ? Math.max(
          20,
          Math.min(
            90,
            Math.round(100 - (checkIn.daysLeft / Math.max(checkInInterval, 1)) * 100),
          ),
        )
      : 72;

  return (
    <>
      <ScrollView
        style={s.container}
        contentContainerStyle={[
          s.content,
          {
            paddingBottom: isCoachTab
              ? COACHING_PAGE.scrollBottom
              : tabBarScrollPad,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {multiple ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.coachChips}
          >
            {entitlements.map((ent, index) => {
              const selectedChip = index === selected;
              const chipName = formatCoachDisplayName({
                coachName: ent.coach.name,
                handle: ent.coach.handle,
                communityName: communities[0]?.name,
              });
              return (
                <Pressable
                  key={ent.id}
                  onPress={() => setSelected(index)}
                  style={[s.chip, selectedChip ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, selectedChip ? s.chipTextActive : null]} numberOfLines={1}>
                    {chipName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {presalePreview && presaleLaunchAt ? (
          <PresaleLaunchCountdown
            launchAt={presaleLaunchAt}
            coachName={coachName}
            themeMode={themeMode}
          />
        ) : isCoachTab ? null : (
          <HubDailyCommandCenter
            themeMode={themeMode}
            dashboard={dailyDashboard}
            loading={dailyLoading}
            error={dailyError}
            onRetry={() => void loadDailyDashboard()}
            onAction={handleDailyAction}
            onOpenPlan={() => setView({ name: "plan" })}
          />
        )}

        {isCoachTab ? (
          <CoachingPageHeader
            eyebrow="Your coaching"
            title="Coach"
            subtitle={coachName}
            themeMode={themeMode}
            style={{ marginBottom: 2 }}
          />
        ) : null}

        {presalePreview ? (
          <View style={s.section}>
            <Text style={s.sectionLabel}>Lounge</Text>
            <View style={s.linkList}>
              <HubLinkRow
                themeMode={themeMode}
                icon="people-outline"
                title="Presale lounge"
                muted={isChannelMutedInMap(mutedChats, coachId, "presale")}
                onPress={() => openChat("presale")}
                isLast
              />
            </View>
          </View>
        ) : (
          <>
            <View style={s.section}>
              <Text style={s.sectionLabel}>Check-ins</Text>
              <View style={s.sectionBody}>
                <View style={s.gridRow}>
                  <HubGridCard
                    themeMode={themeMode}
                    title="Weekly check-in"
                    subtitle={checkInSubtitle}
                    primaryLabel={checkInSubmitted ? "View" : "Open"}
                    onPrimaryPress={() => setView({ name: "checkin" })}
                    ringProgress={checkInRingProgress}
                    ringComplete={checkInSubmitted}
                    primaryVariant="primary"
                  />
                  {/* Community (low-tier) members lead with chat, not calls — the
                      Calls tile moves into Community below. */}
                  {isLowTierTab ? null : (
                    <HubGridCard
                      themeMode={themeMode}
                      title="Calls"
                      subtitle={liveSubtitle}
                      primaryLabel={livePrimary.label}
                      onPrimaryPress={livePrimary.onPress}
                      icon="videocam-outline"
                      accent={isLiveNow ? "live" : undefined}
                      primaryVariant={isLiveNow ? "live" : "secondary"}
                    />
                  )}
                </View>

                {showDailyCheckin ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      dailyCheckinDone
                        ? "Open today’s daily check-in"
                        : "Log today’s daily check-in"
                    }
                    onPress={() => setView({ name: "dailyCheckin" })}
                    style={({ pressed }) => [
                      s.fuelRow,
                      dailyCheckinDone ? s.fuelRowDone : null,
                      pressed ? s.pressed : null,
                    ]}
                  >
                    <View style={[s.fuelIcon, dailyCheckinDone ? s.fuelIconDone : null]}>
                      <Ionicons
                        name={dailyCheckinDone ? "checkmark" : "pulse-outline"}
                        size={18}
                        color={dailyCheckinDone ? "#fff" : theme.colors.primary}
                      />
                    </View>
                    <View style={s.fuelCopy}>
                      <Text
                        style={[s.fuelTitle, dailyCheckinDone ? s.fuelTitleDone : null]}
                      >
                        Daily check-in
                      </Text>
                      <Text
                        style={[s.fuelSubtitle, dailyCheckinDone ? s.fuelSubtitleDone : null]}
                      >
                        {dailyCheckinDone
                          ? "Logged today. Tap to view or edit"
                          : "One per day. View or edit anytime"}
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={
                        dailyCheckinDone ? "rgba(255,255,255,0.85)" : theme.colors.textMuted
                      }
                    />
                  </Pressable>
                ) : null}
              </View>
            </View>

            {hasDuoDirect && canDirectMessage ? (
              <View style={s.section}>
                <Text style={s.sectionLabel}>Messages</Text>
                <View style={s.linkList}>
                  {directCoaches.map((coach, index) => {
                    const personName =
                      coach.name?.trim() || coach.handle?.trim() || "Coach";
                    return (
                      <HubLinkRow
                        key={coach.id}
                        themeMode={themeMode}
                        icon="mail-outline"
                        title={`Message ${personName}`}
                        muted={isChannelMutedInMap(mutedChats, coach.id, "direct")}
                        onPress={() =>
                          openDirectChat({
                            coachId: coach.id,
                            coachName: personName,
                          })
                        }
                        isLast={index === directCoaches.length - 1}
                      />
                    );
                  })}
                </View>
              </View>
            ) : null}

            {isCoachTab ? (
              <View style={s.section}>
                <Text style={s.sectionLabel}>Community</Text>
                <View style={s.chatTileRow}>
                  {(
                    [
                      ...(hasDuoDirect || !canDirectMessage
                        ? []
                        : [
                            {
                              key: "direct" as const,
                              icon: "mail-outline" as const,
                              title: "DM",
                            },
                          ]),
                      {
                        key: "general" as const,
                        icon: "chatbubbles-outline" as const,
                        title: "General",
                      },
                      {
                        key: "announcement" as const,
                        icon: "megaphone-outline" as const,
                        title: "News",
                      },
                      {
                        key: "ask" as const,
                        icon: "help-circle-outline" as const,
                        title: "Ask",
                      },
                    ] as const
                  ).map((row) => {
                    const muted = isChannelMutedInMap(mutedChats, coachId, row.key);
                    return (
                      <Pressable
                        key={row.key}
                        accessibilityRole="button"
                        accessibilityLabel={row.title}
                        onPress={() => openChat(row.key)}
                        style={({ pressed }) => [
                          s.chatTile,
                          muted ? s.chatTileMuted : null,
                          pressed ? s.pressed : null,
                        ]}
                      >
                        <Ionicons
                          name={row.icon}
                          size={20}
                          color={theme.colors.textSecondary}
                        />
                        <Text style={s.chatTileLabel}>{row.title}</Text>
                      </Pressable>
                    );
                  })}
                  {isLowTierTab ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Calls"
                      onPress={livePrimary.onPress}
                      style={({ pressed }) => [
                        s.chatTile,
                        isLiveNow ? s.chatTileLive : null,
                        pressed ? s.pressed : null,
                      ]}
                    >
                      <Ionicons
                        name="videocam-outline"
                        size={20}
                        color={
                          isLiveNow ? theme.colors.primary : theme.colors.textSecondary
                        }
                      />
                      <Text style={s.chatTileLabel}>Calls</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : (
              <View style={s.section}>
                <Text style={s.sectionLabel}>Community</Text>
                <View style={s.linkList}>
                  {[
                    ...(hasDuoDirect || !canDirectMessage
                      ? []
                      : [
                          {
                            key: "direct",
                            icon: "mail-outline" as const,
                            title: "Coach DM",
                            kind: "direct" as const,
                            onPress: () => openDirectChat(),
                            comingSoon: false,
                          },
                        ]),
                    {
                      key: "general",
                      icon: "chatbubbles-outline" as const,
                      title: "General",
                      kind: "general" as const,
                      onPress: () => openChat("general"),
                      comingSoon: false,
                    },
                    {
                      key: "announcements",
                      icon: "megaphone-outline" as const,
                      title: "Announcements",
                      kind: "announcement" as const,
                      onPress: () => openChat("announcement"),
                      comingSoon: false,
                    },
                    {
                      key: "ask",
                      icon: "help-circle-outline" as const,
                      title: "Ask",
                      kind: "ask" as const,
                      onPress: () => openChat("ask"),
                      comingSoon: false,
                    },
                  ].map((row, index, rows) => (
                    <HubLinkRow
                      key={row.key}
                      themeMode={themeMode}
                      icon={row.icon}
                      title={row.title}
                      muted={
                        !row.comingSoon &&
                        isChannelMutedInMap(mutedChats, coachId, row.kind)
                      }
                      onPress={row.onPress}
                      isLast={index === rows.length - 1}
                      comingSoon={row.comingSoon}
                    />
                  ))}
                </View>
              </View>
            )}
          </>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => setView({ name: "manage" })}
          style={({ pressed }) => [s.membershipLink, pressed ? s.pressed : null]}
        >
          <Ionicons name="card-outline" size={16} color={theme.colors.textSecondary} />
          <Text style={s.membershipText}>Membership</Text>
          <Ionicons name="chevron-forward" size={14} color={theme.colors.textMuted} />
        </Pressable>
      </ScrollView>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "checkin"}
      >
        <WeeklyCheckInScreen
          accessToken={accessToken}
          coachId={coachId}
          coachName={coachName}
          themeMode={themeMode}
          workouts={checkInWorkouts}
          onBack={goHub}
          onSubmitted={refreshHub}
        />
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "dailyCheckin"}
      >
        {view.name === "dailyCheckin" ? (
          <DailyCheckInScreen
            accessToken={accessToken}
            themeMode={themeMode}
            community={resolvedTier === "low_tier"}
            onBack={goHub}
            onSubmitted={() => {
              setDailyCheckinDone(true);
              refreshHub();
            }}
          />
        ) : null}
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "live"}
      >
        <LiveSessionsScreen
          accessToken={accessToken}
          coachId={coachId}
          coachName={coachName}
          themeMode={themeMode}
          onBack={goHub}
          onSaveUsername={onSaveUsername}
          username={username}
          usernameChangedAt={usernameChangedAt}
        />
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "chat"}
      >
        {view.name === "chat" ? (
          <NativeCoachChatScreen
            accessToken={accessToken}
            coachId={view.coachId ?? coachId}
            coachName={view.coachName ?? coachName}
            kind={view.kind}
            themeMode={themeMode}
            userId={userId}
            onBack={goHub}
          />
        ) : null}
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "manage"}
      >
        <ManageSubscriptionScreen
          accessToken={accessToken}
          entitlement={active}
          coachName={coachName}
          themeMode={themeMode}
          onBack={goHub}
          onChanged={refreshHub}
          userId={userId}
          userEmail={userEmail}
          username={username}
        />
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "testimonial"}
      >
        <AddTestimonialScreen
          accessToken={accessToken}
          coachId={coachId}
          coachName={coachName}
          testimonial={testimonial}
          themeMode={themeMode}
          onBack={goHub}
          onSubmitted={refreshHub}
        />
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "plan"}
      >
        <HubPlanScreen
          accessToken={accessToken}
          themeMode={themeMode}
          coachName={coachName}
          coachHandle={active.coach.handle ?? null}
          coachId={active.coach.id ?? null}
          coachPhotoUrl={active.coach.avatarUrl ?? null}
          communityName={communities[0]?.name ?? null}
          duoAvatarUrls={
            directCoaches.length >= 2
              ? directCoaches
                  .map((coach) => coach.avatarUrl?.trim())
                  .filter((url): url is string => Boolean(url))
                  .slice(0, 2)
              : null
          }
          directCoachCount={directCoaches.length}
          program={program}
          currentWeek={currentWeek}
          planDelivery={planDelivery}
          recentSessions={recentSessions}
          clientId={clientId}
          onBack={goHub}
          onRefresh={refreshHub}
          onStartWorkout={onStartCoachingWorkout}
          onViewWorkoutLogs={onViewWorkoutLogs}
          onOpenCheckIn={() => setView({ name: "checkin" })}
          onScheduleWeek={onScheduleCoachingProgramWeek}
          weekScheduleAssignments={weekScheduleAssignments}
          onCompleteWorkout={onCompleteWorkout}
          onDownloadNutrition={onDownloadNutrition}
          onSubmitIntake={onSubmitIntake}
          onLoadIntake={onLoadIntake}
          onScheduleCardioWeek={async (assignments) => {
            await scheduleCoachingCardioWeek(
              accessToken,
              currentWeek ?? 1,
              assignments,
            );
            refreshHub();
          }}
          onStartCardio={(session, weekNumber) =>
            setCardioTimer({ session, weekNumber })
          }
        />
      </HubQuickAccessModal>

      <FitFoModal
        visible={Boolean(cardioTimer)}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (!cardioSaving) setCardioTimer(null);
        }}
      >
        {cardioTimer ? (
          <CardioTimerScreen
            session={cardioTimer.session}
            weekNumber={cardioTimer.weekNumber}
            themeMode={themeMode}
            isSaving={cardioSaving}
            onBack={() => setCardioTimer(null)}
            onFinish={async (args) => {
              setCardioSaving(true);
              try {
                await logCoachingCardio(accessToken, args);
                setCardioTimer(null);
                refreshHub();
              } catch (error) {
                Alert.alert(
                  "Couldn't log cardio",
                  error instanceof Error ? error.message : "Try again in a moment.",
                );
              } finally {
                setCardioSaving(false);
              }
            }}
          />
        ) : null}
      </FitFoModal>
    </>
  );
}

function liveSubtitleText(live: CoachingHubEntitlement["live"]): string {
  if (live.status === "live") return "Live now";
  if (live.status === "scheduled") {
    return live.title?.trim() || "Upcoming call";
  }
  if (live.status === "replay") return "Video library";
  return "None scheduled";
}

function computeLivePrimary(
  live: CoachingHubEntitlement["live"],
  openLive: () => void,
): { label: string; onPress: () => void } {
  if (live.status === "live") {
    // Always open the Calls list so members can open or copy an external Meet/Zoom
    // join URL, or enter the in-app Agora viewer from the session card.
    return {
      label: "Join live",
      onPress: openLive,
    };
  }
  if (live.status === "scheduled") {
    const when = formatLiveTime(live.scheduledStartAt);
    return { label: when ?? "Upcoming", onPress: openLive };
  }
  if (live.status === "replay" && live.replayUrl) {
    return { label: "Watch", onPress: openLive };
  }
  return { label: "Library", onPress: openLive };
}

function HubLinkRow({
  themeMode,
  icon,
  title,
  onPress,
  isLast = false,
  muted = false,
  comingSoon = false,
}: {
  themeMode: ThemeMode;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  onPress: () => void;
  isLast?: boolean;
  muted?: boolean;
  comingSoon?: boolean;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: comingSoon }}
      disabled={comingSoon}
      onPress={comingSoon ? undefined : onPress}
      style={({ pressed }) => [
        s.linkRow,
        isLast ? s.linkRowLast : null,
        !comingSoon && pressed ? s.pressed : null,
      ]}
    >
      <View style={[s.linkIcon, comingSoon ? s.linkIconDisabled : null]}>
        <Ionicons name={icon} size={18} color={theme.colors.textMuted} />
      </View>
      <Text
        style={[s.linkTitle, comingSoon ? s.linkTitleDisabled : null]}
        numberOfLines={1}
      >
        {title}
      </Text>
      {comingSoon ? (
        <View style={s.comingSoonPill}>
          <Text style={s.comingSoonText}>Coming soon</Text>
        </View>
      ) : (
        <>
          {muted ? (
            <Ionicons
              name="notifications-off-outline"
              size={15}
              color={theme.colors.textMuted}
              accessibilityLabel="Notifications muted"
            />
          ) : null}
          <Ionicons name="chevron-forward" size={15} color={theme.colors.textMuted} />
        </>
      )}
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: 22,
    },
    section: {
      gap: 10,
    },
    sectionLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      color: c.textMuted,
      paddingHorizontal: 2,
    },
    sectionBody: {
      gap: 10,
    },
    coachChips: { gap: 8, paddingVertical: 0 },
    chip: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 12, color: c.textSecondary, maxWidth: 160 },
    chipTextActive: { color: mode === "dark" ? "#1a1208" : "#fff" },
    gridRow: {
      flexDirection: "row",
      gap: 10,
      alignItems: "stretch",
    },
    fuelRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    fuelRowDone: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    fuelIcon: {
      width: 34,
      height: 34,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,140,60,0.14)" : "rgba(255,111,34,0.12)",
    },
    fuelIconDone: {
      backgroundColor: "rgba(255,255,255,0.22)",
    },
    fuelCopy: { flex: 1, gap: 1 },
    fuelTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    fuelTitleDone: {
      color: "#fff",
    },
    fuelSubtitle: {
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textMuted,
    },
    fuelSubtitleDone: {
      color: "rgba(255,255,255,0.88)",
    },
    linkList: {
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      overflow: "hidden",
    },
    chatTileRow: {
      flexDirection: "row",
      gap: 8,
    },
    chatTile: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 14,
      paddingHorizontal: 6,
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    chatTileMuted: {
      opacity: 0.5,
    },
    chatTileLive: {
      borderColor: c.primary,
      backgroundColor: "rgba(255,111,34,0.08)",
    },
    chatTileLabel: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: c.textPrimary,
    },
    linkRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    linkRowPressed: { opacity: 0.88 },
    linkRowLast: { borderBottomWidth: 0 },
    linkIcon: {
      width: 32,
      height: 32,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    linkTitle: {
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textPrimary,
    },
    linkTitleDisabled: {
      color: c.textMuted,
    },
    linkIconDisabled: {
      opacity: 0.6,
    },
    comingSoonPill: {
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 999,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    comingSoonText: {
      fontFamily: F.bold,
      fontSize: 10,
      color: c.textMuted,
    },
    membershipLink: {
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 0,
      paddingVertical: 9,
      paddingHorizontal: COACHING_PAGE.cardPad,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    membershipText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textPrimary,
    },
    membershipLinkLocked: {
      opacity: 0.72,
    },
    membershipTextLocked: {
      color: c.textMuted,
    },
    pressed: { opacity: 0.88 },
    emptyState: {
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      gap: 10,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 22,
      color: c.textPrimary,
      textAlign: "center",
    },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      textAlign: "center",
    },
  });
}
