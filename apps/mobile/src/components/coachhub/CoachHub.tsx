import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  checkInBadgeLabel,
  checkInSubmittedSubtitle,
  formatLiveTime,
  planCardState,
  planProgressSummary,
} from "../../lib/coachHub";
import type { CoachingHubCoach, CoachingHubEntitlement } from "../../lib/api";
import { getClientChatConfig } from "../../lib/api";
import type { CoachingPlanDelivery, CoachingProgram } from "../../types";
import { HubPlanCard } from "./HubPlanCard";
import { HubPlanScreen } from "./HubPlanScreen";
import { WeeklyCheckInScreen } from "./WeeklyCheckInScreen";
import { LiveSessionsScreen } from "./LiveSessionsScreen";
import { NativeCoachChatScreen } from "./NativeCoachChatScreen";
import type { CoachingChatKind } from "../../lib/api";
import {
  getMutedCoachingChats,
  isChannelMutedInMap,
  syncCoachingChatMutesFromServer,
} from "../../lib/coachingChatMute";
import { ManageSubscriptionScreen } from "./ManageSubscriptionScreen";
import { AddTestimonialScreen } from "./AddTestimonialScreen";
import { HubQuickAccessModal } from "../HubQuickAccessModal";
import { HubCoachHeader } from "./HubCoachHeader";
import { HubGridCard } from "./HubGridCard";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface CoachHubProps {
  accessToken: string;
  entitlements: CoachingHubEntitlement[];
  themeMode: ThemeMode;
  onRefresh: () => void;
  onOpenDiscover?: () => void;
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
  onScheduleCoachingProgramWeek?: () => Promise<void>;
  onRequestPlanChanges?: (request: string) => Promise<void>;
  onDownloadNutrition?: () => void;
  onViewWorkoutLogs?: (sessionId: string) => void;
  userId?: string;
  userEmail?: string | null;
  onProfileEmailSaved?: (email: string) => void;
  pendingChat?: { coachId: string; kind: CoachingChatKind } | null;
  onPendingChatHandled?: () => void;
}

type SubView =
  | { name: "hub" }
  | { name: "checkin" }
  | { name: "live" }
  | { name: "chat"; kind: CoachingChatKind }
  | { name: "manage" }
  | { name: "testimonial" }
  | { name: "plan" };

export function CoachHub({
  accessToken,
  entitlements,
  themeMode,
  onRefresh,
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
  onRequestPlanChanges,
  onDownloadNutrition,
  onViewWorkoutLogs,
  userId = "",
  userEmail = null,
  onProfileEmailSaved,
  pendingChat = null,
  onPendingChatHandled,
}: CoachHubProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<SubView>({ name: "hub" });
  const [chatEnabled, setChatEnabled] = useState<boolean | null>(null);
  const [mutedChats, setMutedChats] = useState<Record<string, true>>({});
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

  useEffect(() => {
    if (!pendingChat) {
      return;
    }
    const index = entitlements.findIndex((entry) => entry.coach.id === pendingChat.coachId);
    if (index >= 0) {
      setSelected(index);
    }
    if (chatEnabled === false) {
      onPendingChatHandled?.();
      return;
    }
    if (chatEnabled !== true) {
      return;
    }
    setView({ name: "chat", kind: pendingChat.kind });
    onPendingChatHandled?.();
  }, [pendingChat, chatEnabled, entitlements, onPendingChatHandled]);

  const active = entitlements[Math.min(selected, entitlements.length - 1)] ?? entitlements[0];
  const coachName = active.coach.name ?? "Your coach";
  const coachId = active.coach.id;

  const openChat = (kind: CoachingChatKind) => {
    if (chatEnabled === false) {
      Alert.alert(
        "Messaging unavailable",
        "Chat isn't configured on this server yet. Weekly check-ins and live calls still work.",
      );
      return;
    }
    setView({ name: "chat", kind });
  };

  const goHub = () => setView({ name: "hub" });

  const multiple = entitlements.length > 1;
  const checkIn = active.checkIn;
  const live = active.live;
  const checkInSubmitted = checkIn.submittedThisWeek;
  const checkInInterval = checkIn.intervalDays ?? 7;

  const planState =
    selected === 0 ? planCardState(planDelivery, program, currentWeek, recentSessions) : { kind: "none" as const };
  const planProgress =
    selected === 0 ? planProgressSummary(program, currentWeek, recentSessions) : null;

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

  const openTestimonial = () => {
    if (testimonial.hasSubmitted) {
      setView({ name: "testimonial" });
      return;
    }
    if (testimonial.locked || !testimonial.canSubmit) {
      const days = testimonial.daysRemaining;
      Alert.alert(
        "Not available yet",
        days > 0
          ? `You can add a testimonial after 2 weeks of coaching. ${days} day${days === 1 ? "" : "s"} left.`
          : "You can add a testimonial after 2 weeks of coaching.",
      );
      return;
    }
    setView({ name: "testimonial" });
  };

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
        contentContainerStyle={[s.content, { paddingBottom: tabBarScrollPad }]}
        showsVerticalScrollIndicator={false}
      >
        <HubCoachHeader
          coach={active.coach}
          themeMode={themeMode}
          onPress={
            onViewCoachProfile ? () => onViewCoachProfile(active.coach) : undefined
          }
        />

        {multiple ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.coachChips}
          >
            {entitlements.map((ent, index) => {
              const selectedChip = index === selected;
              return (
                <Pressable
                  key={ent.id}
                  onPress={() => setSelected(index)}
                  style={[s.chip, selectedChip ? s.chipActive : null]}
                >
                  <Text style={[s.chipText, selectedChip ? s.chipTextActive : null]} numberOfLines={1}>
                    {ent.coach.name ?? "Coach"}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <HubPlanCard
          themeMode={themeMode}
          state={planState}
          progress={planProgress}
          onViewPlan={() => setView({ name: "plan" })}
        />

        <View style={s.gridRow}>
          <HubGridCard
            themeMode={themeMode}
            title="Check-in"
            subtitle={checkInSubtitle}
            primaryLabel={checkInSubmitted ? "View" : "Start"}
            onPrimaryPress={() => setView({ name: "checkin" })}
            ringProgress={checkInRingProgress}
            ringComplete={checkInSubmitted}
            primaryVariant="primary"
          />
          <HubGridCard
            themeMode={themeMode}
            title="Live calls"
            subtitle={liveSubtitle}
            primaryLabel={livePrimary.label}
            onPrimaryPress={livePrimary.onPress}
            icon="videocam-outline"
            accent={isLiveNow ? "live" : undefined}
            primaryVariant={isLiveNow ? "live" : "secondary"}
          />
        </View>

        <View style={s.linkList}>
          {[
            {
              key: "announcements",
              icon: "megaphone-outline" as const,
              title: "Announcements",
              kind: "announcement" as const,
              onPress: () => openChat("announcement"),
            },
            {
              key: "general",
              icon: "chatbubbles-outline" as const,
              title: "General",
              kind: "general" as const,
              onPress: () => openChat("general"),
            },
            {
              key: "ask",
              icon: "help-circle-outline" as const,
              title: "Ask",
              kind: "ask" as const,
              onPress: () => openChat("ask"),
            },
            {
              key: "message",
              icon: "chatbubble-outline" as const,
              title: "Message coach",
              kind: "direct" as const,
              onPress: () => openChat("direct"),
            },
          ].map((row, index, rows) => (
            <HubLinkRow
              key={row.key}
              themeMode={themeMode}
              icon={row.icon}
              title={row.title}
              muted={isChannelMutedInMap(mutedChats, coachId, row.kind)}
              onPress={row.onPress}
              isLast={index === rows.length - 1}
            />
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => setView({ name: "manage" })}
          style={({ pressed }) => [s.membershipLink, pressed ? s.pressed : null]}
        >
          <Ionicons name="card-outline" size={16} color={theme.colors.textSecondary} />
          <Text style={s.membershipText}>Membership</Text>
          <Ionicons name="chevron-forward" size={14} color={theme.colors.textMuted} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={openTestimonial}
          style={({ pressed }) => [
            s.membershipLink,
            testimonial.locked && !testimonial.hasSubmitted ? s.membershipLinkLocked : null,
            pressed ? s.pressed : null,
          ]}
        >
          <Ionicons
            name={
              testimonial.hasSubmitted
                ? "checkmark-circle-outline"
                : testimonial.locked
                  ? "lock-closed-outline"
                  : "chatbox-ellipses-outline"
            }
            size={16}
            color={
              testimonial.locked && !testimonial.hasSubmitted
                ? theme.colors.textMuted
                : theme.colors.textSecondary
            }
          />
          <Text
            style={[
              s.membershipText,
              testimonial.locked && !testimonial.hasSubmitted ? s.membershipTextLocked : null,
            ]}
          >
            {testimonial.hasSubmitted ? "Testimonial submitted" : "Add testimonial"}
          </Text>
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
          onBack={goHub}
          onSubmitted={onRefresh}
        />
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
            coachId={coachId}
            coachName={coachName}
            kind={view.kind}
            themeMode={themeMode}
            userId={userId}
            userEmail={userEmail}
            onEmailSaved={onProfileEmailSaved}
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
          onChanged={onRefresh}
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
          onSubmitted={onRefresh}
        />
      </HubQuickAccessModal>

      <HubQuickAccessModal
        onClose={goHub}
        themeMode={themeMode}
        visible={view.name === "plan"}
      >
        <HubPlanScreen
          themeMode={themeMode}
          coachName={coachName}
          program={program}
          currentWeek={currentWeek}
          planDelivery={planDelivery}
          recentSessions={recentSessions}
          clientId={clientId}
          onBack={goHub}
          onRefresh={onRefresh}
          onStartWorkout={onStartCoachingWorkout}
          onViewWorkoutLogs={onViewWorkoutLogs}
          onScheduleWeek={onScheduleCoachingProgramWeek}
          onCompleteWorkout={onCompleteWorkout}
          onDownloadNutrition={onDownloadNutrition}
          onRequestPlanChanges={onRequestPlanChanges}
        />
      </HubQuickAccessModal>
    </>
  );
}

function liveSubtitleText(live: CoachingHubEntitlement["live"]): string {
  if (live.status === "live") return "Live now";
  if (live.status === "scheduled") {
    return live.title?.trim() || "Upcoming call";
  }
  if (live.status === "replay") return "Replay available";
  return "None scheduled";
}

function computeLivePrimary(
  live: CoachingHubEntitlement["live"],
  openLive: () => void,
): { label: string; onPress: () => void } {
  if (live.status === "live") {
    return {
      label: "Join live",
      onPress: live.joinUrl ? () => void Linking.openURL(live.joinUrl as string) : openLive,
    };
  }
  if (live.status === "scheduled") {
    const when = formatLiveTime(live.scheduledStartAt);
    return { label: when ?? "Upcoming", onPress: openLive };
  }
  if (live.status === "replay" && live.replayUrl) {
    return { label: "Replay", onPress: () => void Linking.openURL(live.replayUrl as string) };
  }
  return { label: "View", onPress: openLive };
}

function HubLinkRow({
  themeMode,
  icon,
  title,
  onPress,
  isLast = false,
  muted = false,
}: {
  themeMode: ThemeMode;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  onPress: () => void;
  isLast?: boolean;
  muted?: boolean;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        s.linkRow,
        isLast ? s.linkRowLast : null,
        pressed ? s.pressed : null,
      ]}
    >
      <View style={s.linkIcon}>
        <Ionicons name={icon} size={18} color={theme.colors.textMuted} />
      </View>
      <Text style={s.linkTitle} numberOfLines={1}>
        {title}
      </Text>
      {muted ? (
        <Ionicons
          name="notifications-off-outline"
          size={16}
          color={theme.colors.textMuted}
          accessibilityLabel="Notifications muted"
        />
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={theme.colors.textMuted} />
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
      paddingTop: 4,
      gap: 12,
    },
    coachChips: { gap: 8, paddingVertical: 2, marginTop: -6 },
    chip: {
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.bold, fontSize: 13, color: c.textSecondary, maxWidth: 160 },
    chipTextActive: { color: mode === "dark" ? "#1a1208" : "#fff" },
    gridRow: {
      flexDirection: "row",
      gap: 10,
      alignItems: "stretch",
    },
    linkList: {
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      overflow: "hidden",
      ...theme.shadows.card,
    },
    linkRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 16,
      paddingHorizontal: COACHING_PAGE.cardPad,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    linkRowPressed: { opacity: 0.88 },
    linkRowLast: { borderBottomWidth: 0 },
    linkIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    linkTitle: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    membershipLink: {
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 4,
      paddingVertical: 13,
      paddingHorizontal: 16,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    membershipText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    membershipLinkLocked: {
      opacity: 0.72,
    },
    membershipTextLocked: {
      color: c.textMuted,
    },
    pressed: { opacity: 0.88 },
  });
}
