import { useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { checkInBadgeLabel, liveBadgeLabel, planCardState } from "../../lib/coachHub";
import type { CoachingHubEntitlement } from "../../lib/api";
import { getClientChatConfig } from "../../lib/api";
import type { CoachingPlanDelivery, CoachingProgram } from "../../types";
import { HubActionCard, type HubBadgeTone } from "./HubActionCard";
import { HubPlanCard } from "./HubPlanCard";
import { HubPlanScreen } from "./HubPlanScreen";
import { CoachProfileMiniCard } from "./CoachProfileMiniCard";
import { WeeklyCheckInScreen } from "./WeeklyCheckInScreen";
import { LiveSessionsScreen } from "./LiveSessionsScreen";
import { NativeCoachChatScreen } from "./NativeCoachChatScreen";
import type { CoachingChatKind } from "../../lib/api";
import { ManageSubscriptionScreen } from "./ManageSubscriptionScreen";

interface CoachHubProps {
  accessToken: string;
  entitlements: CoachingHubEntitlement[];
  themeMode: ThemeMode;
  onRefresh: () => void;
  onOpenDiscover?: () => void;
  onViewCoachProfile?: (coach: { id: string; handle: string | null }) => void;
  /** Hide the floating tab bar while a full-screen hub sub-view is open. */
  onImmersiveChange?: (immersive: boolean) => void;
  /** The member's current training plan, for the "Your Plan" card + detail. */
  program?: CoachingProgram | null;
  currentWeek?: number | null;
  planDelivery?: CoachingPlanDelivery | null;
  recentSessions?: { id: string; day?: number | null; completed_at: string | null }[];
  onCompleteWorkout?: (args: { week: number; day: number; name: string }) => Promise<void>;
  onRequestPlanChanges?: (request: string) => Promise<void>;
  onDownloadNutrition?: () => void;
}

type SubView =
  | { name: "hub" }
  | { name: "checkin" }
  | { name: "live" }
  | { name: "chat"; kind: CoachingChatKind }
  | { name: "manage" }
  | { name: "plan" };

export function CoachHub({
  accessToken,
  entitlements,
  themeMode,
  onRefresh,
  onOpenDiscover,
  onViewCoachProfile,
  onImmersiveChange,
  program = null,
  currentWeek = null,
  planDelivery = null,
  recentSessions,
  onCompleteWorkout,
  onRequestPlanChanges,
  onDownloadNutrition,
}: CoachHubProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<SubView>({ name: "hub" });
  const [chatEnabled, setChatEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    onImmersiveChange?.(view.name !== "hub");
  }, [onImmersiveChange, view.name]);

  useEffect(() => {
    return () => {
      onImmersiveChange?.(false);
    };
  }, [onImmersiveChange]);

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

  if (view.name === "checkin") {
    return (
      <WeeklyCheckInScreen
        accessToken={accessToken}
        coachId={coachId}
        coachName={coachName}
        themeMode={themeMode}
        onBack={goHub}
        onSubmitted={onRefresh}
      />
    );
  }
  if (view.name === "live") {
    return (
      <LiveSessionsScreen
        accessToken={accessToken}
        coachId={coachId}
        coachName={coachName}
        themeMode={themeMode}
        onBack={goHub}
      />
    );
  }
  if (view.name === "chat") {
    return (
      <NativeCoachChatScreen
        accessToken={accessToken}
        coachId={coachId}
        coachName={coachName}
        kind={view.kind}
        themeMode={themeMode}
        onBack={goHub}
      />
    );
  }
  if (view.name === "manage") {
    return (
      <ManageSubscriptionScreen
        accessToken={accessToken}
        entitlement={active}
        coachName={coachName}
        themeMode={themeMode}
        onBack={goHub}
        onChanged={onRefresh}
      />
    );
  }
  if (view.name === "plan") {
    return (
      <HubPlanScreen
        themeMode={themeMode}
        coachName={coachName}
        program={program}
        currentWeek={currentWeek}
        planDelivery={planDelivery}
        recentSessions={recentSessions}
        onBack={goHub}
        onRefresh={onRefresh}
        onCompleteWorkout={onCompleteWorkout}
        onRequestPlanChanges={onRequestPlanChanges}
        onDownloadNutrition={onDownloadNutrition}
      />
    );
  }

  const multiple = entitlements.length > 1;
  const checkIn = active.checkIn;
  const live = active.live;
  const checkInSubmitted = checkIn.submittedThisWeek;
  const liveTone: HubBadgeTone = live.status === "live" ? "live" : "neutral";

  const liveCta = computeLiveCta(live, () => setView({ name: "live" }));

  // The "Your Plan" card only renders for the primary (first-selected) coach's
  // plan data, which lives on the member payload rather than per-entitlement.
  const planState = selected === 0 ? planCardState(planDelivery, program, currentWeek, recentSessions) : { kind: "none" as const };

  return (
    <ScrollView
      style={s.container}
      contentContainerStyle={[s.content, { paddingBottom: tabBarScrollPad }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={s.header}>
        <Text style={s.eyebrow}>Your Coaching</Text>
        <Text style={s.title} numberOfLines={2}>
          {multiple ? "Your Coaching" : `${coachName} Coaching`}
        </Text>
        <View style={s.subtitleRow}>
          <View style={s.dot} />
          <Text style={s.subtitle}>Active member • Private coaching access</Text>
        </View>
      </View>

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
        onViewPlan={() => setView({ name: "plan" })}
        onCheckStatus={onRefresh}
      />

      <HubActionCard
        themeMode={themeMode}
        icon="checkmark-circle-outline"
        title="Weekly Check-In"
        prominent
        badge={{
          label: checkInBadgeLabel(checkIn),
          tone: checkInSubmitted ? "success" : "due",
        }}
        body={
          checkInSubmitted
            ? "Your check-in is complete. Your next check-in opens Monday."
            : "Upload your progress photos, weight, and notes so your coach can review your week."
        }
        primary={{
          label: checkInSubmitted ? "View check-in →" : "Start check-in →",
          onPress: () => setView({ name: "checkin" }),
        }}
      />

      <HubActionCard
        themeMode={themeMode}
        icon="videocam-outline"
        title="Live Coaching Calls"
        urgent={live.status === "live"}
        badge={{ label: liveBadgeLabel(live), tone: liveTone }}
        body="Join private coach lives, chat during the call, and ask questions for your coach to answer."
        primary={liveCta.primary}
        secondary={liveCta.secondary}
      />

      <View style={s.twoUp}>
        <HubLinkTile
          themeMode={themeMode}
          icon="chatbubble-ellipses-outline"
          title={`Message ${coachName}`}
          body="Form videos, nutrition, private questions."
          linkLabel="Message coach"
          onPress={() => openChat("direct")}
        />
        <HubLinkTile
          themeMode={themeMode}
          icon="people-outline"
          title="Member Community"
          body={`Chat with everyone in ${coachName}'s group.`}
          linkLabel="Open community"
          onPress={() => openChat("community")}
        />
      </View>

      <CoachProfileMiniCard
        themeMode={themeMode}
        coach={active.coach}
        onViewProfile={
          onViewCoachProfile
            ? () => onViewCoachProfile({ id: active.coach.id, handle: active.coach.handle })
            : undefined
        }
      />

      <Pressable
        style={s.manageRow}
        onPress={() => setView({ name: "manage" })}
        accessibilityRole="button"
      >
        <View style={s.manageIcon}>
          <Ionicons name="card-outline" size={18} color={theme.colors.textSecondary} />
        </View>
        <View style={s.discoverCopy}>
          <Text style={s.manageTitle}>Manage membership</Text>
          <Text style={s.manageBody} numberOfLines={1}>
            {active.subscription?.cancelAtPeriodEnd
              ? "Ends at period end — tap to resume"
              : "View billing or cancel anytime"}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
      </Pressable>

      {onOpenDiscover ? (
        <Pressable style={s.discover} onPress={onOpenDiscover} accessibilityRole="button">
          <View style={s.discoverIcon}>
            <Ionicons name="compass-outline" size={20} color={theme.colors.textSecondary} />
          </View>
          <View style={s.discoverCopy}>
            <Text style={s.discoverTitle}>Discover more coaches</Text>
            <Text style={s.discoverBody} numberOfLines={2}>
              Explore other coaching options on FitFo.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.textMuted} />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

/** Compact half-width tile used for the Message / Community two-up row. */
function HubLinkTile({
  themeMode,
  icon,
  title,
  body,
  linkLabel,
  onPress,
}: {
  themeMode: ThemeMode;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  linkLabel: string;
  onPress: () => void;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.tile, pressed ? s.tilePressed : null]}
    >
      <View style={s.tileIcon}>
        <Ionicons name={icon} size={20} color={theme.colors.primary} />
      </View>
      <Text style={s.tileTitle} numberOfLines={2}>
        {title}
      </Text>
      <Text style={s.tileBody} numberOfLines={2}>
        {body}
      </Text>
      <View style={s.tileSpacer} />
      <View style={s.tileLink}>
        <Text style={s.tileLinkText}>{linkLabel}</Text>
        <Ionicons name="arrow-forward" size={14} color={theme.colors.primary} />
      </View>
    </Pressable>
  );
}

function computeLiveCta(
  live: CoachingHubEntitlement["live"],
  openLive: () => void,
): {
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
} {
  if (live.status === "live") {
    return {
      primary: {
        label: "Join live →",
        onPress: live.joinUrl ? () => void Linking.openURL(live.joinUrl as string) : openLive,
      },
      secondary: { label: "Ask question", onPress: openLive },
    };
  }
  if (live.status === "replay" && live.replayUrl) {
    return {
      primary: { label: "Watch replay", onPress: () => void Linking.openURL(live.replayUrl as string) },
      secondary: { label: "View schedule", onPress: openLive },
    };
  }
  if (live.status === "scheduled") {
    return {
      primary: { label: "View schedule", onPress: openLive },
      secondary: { label: "Ask question", onPress: openLive },
    };
  }
  return { primary: { label: "View schedule", onPress: openLive } };
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { paddingHorizontal: 18, paddingTop: 8, gap: 14 },
    header: { gap: 6, marginBottom: 2 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.primary,
    },
    title: { fontFamily: F.display, fontSize: 30, color: c.textPrimary, lineHeight: 34 },
    subtitleRow: { flexDirection: "row", alignItems: "center", gap: 7 },
    dot: { width: 7, height: 7, borderRadius: 999, backgroundColor: c.success },
    subtitle: { fontFamily: F.medium, fontSize: 13, color: c.textSecondary },
    coachChips: { gap: 8, paddingVertical: 2 },
    chip: {
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 13, color: c.textSecondary, maxWidth: 160 },
    chipTextActive: { color: mode === "dark" ? "#1a1208" : "#fff" },
    twoUp: { flexDirection: "row", gap: 12 },
    tile: {
      flex: 1,
      minHeight: 172,
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 16,
    },
    tilePressed: { opacity: 0.9 },
    tileIcon: {
      width: 38,
      height: 38,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    tileTitle: { fontFamily: F.display, fontSize: 16, color: c.textPrimary, marginTop: 11, lineHeight: 19 },
    tileBody: { fontFamily: F.regular, fontSize: 12.5, lineHeight: 17, color: c.textMuted, marginTop: 5 },
    tileSpacer: { flex: 1 },
    tileLink: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 12 },
    tileLinkText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    discover: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: theme.radii.large,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 14,
      marginTop: 2,
    },
    discoverIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surface,
    },
    discoverCopy: { flex: 1, gap: 2 },
    discoverTitle: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    discoverBody: { fontFamily: F.regular, fontSize: 13, color: c.textSecondary },
    manageRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 12,
      paddingHorizontal: 14,
      marginTop: 2,
    },
    manageIcon: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    manageTitle: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    manageBody: { fontFamily: F.regular, fontSize: 12, color: c.textMuted },
  });
}
