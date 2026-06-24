import { useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { checkInBadgeLabel, liveBadgeLabel } from "../../lib/coachHub";
import type { CoachingHubEntitlement } from "../../lib/api";
import { getClientChatConfig } from "../../lib/api";
import { HubActionCard, type HubBadgeTone } from "./HubActionCard";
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
}

type SubView =
  | { name: "hub" }
  | { name: "checkin" }
  | { name: "live" }
  | { name: "chat"; kind: CoachingChatKind }
  | { name: "manage" };

export function CoachHub({
  accessToken,
  entitlements,
  themeMode,
  onRefresh,
  onOpenDiscover,
  onViewCoachProfile,
  onImmersiveChange,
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

  const multiple = entitlements.length > 1;
  const checkIn = active.checkIn;
  const live = active.live;
  const checkInSubmitted = checkIn.submittedThisWeek;
  const liveTone: HubBadgeTone = live.status === "live" ? "live" : "neutral";

  const liveCta = computeLiveCta(live, () => setView({ name: "live" }));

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

      <HubActionCard
        themeMode={themeMode}
        icon="people-outline"
        title="Member Community"
        body={`Chat with everyone inside ${coachName}'s coaching group. Ask questions, share progress, and talk with other members.`}
        primary={{ label: "Open community →", onPress: () => openChat("community") }}
      />

      <HubActionCard
        themeMode={themeMode}
        icon="chatbubble-ellipses-outline"
        title={`Message ${coachName}`}
        body="Send private questions, form videos, nutrition questions, or personal updates directly to your coach."
        primary={{ label: "Message coach →", onPress: () => openChat("direct") }}
      />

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

function computeLiveCta(
  live: CoachingHubEntitlement["live"],
  openLive: () => void,
): {
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
} {
  if (live.status === "live" && live.joinUrl) {
    return {
      primary: { label: "Join live →", onPress: () => void Linking.openURL(live.joinUrl as string) },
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
