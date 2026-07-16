import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import { Text } from "../components/LocalizedText";
import { CoachHub } from "../components/coachhub/CoachHub";
import { HubPlanScreen } from "../components/coachhub/HubPlanScreen";
import { HubNutritionScreen } from "../components/coachhub/HubNutritionScreen";
import { PublicLiveBanner } from "../components/coachhub/PublicLiveBanner";
import {
  CoachingSectionNav,
  type CoachingSection,
} from "../components/coaching/CoachingSectionNav";
import { CoachingIntakeCard } from "../components/coaching/CoachingIntakeCard";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { COACHING_PAGE } from "../components/coaching/coachingTabStyles";
import { F } from "../lib/fonts";
import { getCoachingIntake } from "../lib/api";
import type { CoachingChatKind, CoachingHubResponse } from "../lib/api";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useTabBarScrollPadding, useHubHeaderLayout } from "../lib/tabBarLayout";
import {
  resolveCoachProfileFromHub,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { resolveHubEntitlements, resolvePresalePreview } from "../lib/coachHub";
import { formatCoachDisplayName, formatCoachingCommunityName } from "../lib/coachingCommunityDisplay";
import { PresaleLaunchCountdown } from "../components/coaching/PresaleLaunchCountdown";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CoachingClientMe,
  CoachingIntakeSubmission,
  SavedRoutinePreview,
  UserOnboarding,
} from "../types";
import { CreatorWorkoutsScreen } from "./CreatorWorkoutsScreen";

interface CoachingTabScreenProps {
  section: CoachingSection;
  onSectionChange: (section: CoachingSection) => void;
  me: CoachingClientMe;
  accessToken: string;
  coachingLoading?: boolean;
  onRefresh: () => void;
  onCompleteWorkout: (args: { week: number; day: number; name: string }) => Promise<void>;
  onStartCoachingWorkout?: (args: {
    workout: import("../types").CoachingProgramWorkout;
    weekNumber: number;
    program: import("../types").CoachingProgram;
    clientId: string;
  }) => void;
  onScheduleCoachingProgramWeek?: () => Promise<void>;
  onSubmitIntake: (submission: CoachingIntakeSubmission) => Promise<void>;
  onViewWorkoutLogs?: (sessionId: string) => void;
  onOpenCoachProfile: (coach: CreatorWorkoutCatalog) => void;
  onCoachingImmersiveChange?: (immersive: boolean) => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  themeMode?: ThemeMode;
  userId: string;
  userEmail?: string | null;
  onProfileEmailSaved?: (email: string) => void;
  userAvatarUrl?: string | null;
  userDisplayName?: string | null;
  availableEquipment?: string[] | null;
  onboarding?: UserOnboarding | null;
  pendingCoachingChat?: { coachId: string; kind: CoachingChatKind } | null;
  onPendingCoachingChatHandled?: () => void;
  /** Opens the app-level public lives viewer (free streams, no entitlement). */
  onOpenPublicLives?: () => void;
  hub: CoachingHubResponse | null;
  hubLoading?: boolean;
  hubError?: string | null;
  onRefetchHub?: () => void;
  /** When false, background refresh/polling is paused (tab not visible). */
  tabActive?: boolean;
}

export function CoachingTabScreen({
  section,
  onSectionChange,
  me,
  accessToken,
  coachingLoading = false,
  onRefresh,
  onCompleteWorkout,
  onStartCoachingWorkout,
  onScheduleCoachingProgramWeek,
  onSubmitIntake,
  onViewWorkoutLogs,
  onOpenCoachProfile,
  onCoachingImmersiveChange,
  onOpenWorkout,
  onStartSession,
  themeMode = "dark",
  userId,
  userEmail = null,
  onProfileEmailSaved,
  userAvatarUrl = null,
  userDisplayName = null,
  availableEquipment = null,
  onboarding = null,
  pendingCoachingChat = null,
  onPendingCoachingChatHandled,
  onOpenPublicLives,
  hub,
  hubLoading = false,
  hubError = null,
  onRefetchHub,
  tabActive = true,
}: CoachingTabScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const tabBarScrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();
  const { catalog: coachingCoaches } = useCoachingCoaches();
  const [hubImmersive, setHubImmersive] = useState(false);

  const openPublicLives = useCallback(() => {
    onOpenPublicLives?.();
  }, [onOpenPublicLives]);

  const hubEntitlements = useMemo(() => resolveHubEntitlements(hub), [hub]);
  const presalePreview = useMemo(() => resolvePresalePreview(hub), [hub]);
  const hasHub = hubEntitlements.length > 0;
  const planDelivery = me.plan_delivery ?? null;
  const coachName = formatCoachDisplayName({
    coachName: me.coach?.name,
    brandName: me.coach?.brand_name,
    handle: me.coach?.handle,
    communityName: hub?.communities?.[0]?.name,
  });
  const needsIntakeGate = Boolean(me.client?.id) && !me.client?.intake_completed_at;
  const waitingForIntakeStatus =
    coachingLoading && hasHub && !me.client?.intake_completed_at && !me.client?.id;

  const loadSavedIntake = useCallback(async () => {
    const result = await getCoachingIntake(accessToken);
    return result.intake;
  }, [accessToken]);

  const waitingForHub = hubLoading && hub === null && !hubError;

  useEffect(() => {
    if (waitingForHub) {
      setHubImmersive(false);
      onCoachingImmersiveChange?.(false);
    }
  }, [onCoachingImmersiveChange, waitingForHub]);

  const refreshAllRef = useRef<() => void>(() => {});
  refreshAllRef.current = () => {
    onRefetchHub?.();
    onRefresh();
  };

  const refreshAll = useCallback(() => {
    refreshAllRef.current();
  }, []);

  const downloadNutritionPlan = async () => {
    const markdown = planDelivery?.nutrition_markdown?.trim();
    if (!markdown) return;
    try {
      const uri = `${FileSystem.documentDirectory ?? ""}fitfo-nutrition-plan.md`;
      await FileSystem.writeAsStringAsync(uri, markdown, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const Share = (await import("react-native-share")).default;
      await Share.open({
        url: uri,
        type: "text/markdown",
        title: "FitFo Nutrition Plan",
        failOnCancel: false,
      });
    } catch {
      // Non-fatal — user can retry from the plan screen.
    }
  };

  const handleImmersiveChange = useCallback(
    (next: boolean) => {
      setHubImmersive(next);
      onCoachingImmersiveChange?.(next);
    },
    [onCoachingImmersiveChange],
  );

  const hubCoachProfileHandler = useMemo(() => {
    if (!onOpenCoachProfile) return undefined;
    return (coach: Parameters<typeof resolveCoachProfileFromHub>[0]) => {
      onOpenCoachProfile(resolveCoachProfileFromHub(coach, coachingCoaches));
    };
  }, [coachingCoaches, onOpenCoachProfile]);

  // Leaving hub/plan clears immersive sub-views so the tab bar returns.
  useEffect(() => {
    if (section === "hub" || section === "plan") {
      return;
    }
    setHubImmersive(false);
    onCoachingImmersiveChange?.(false);
  }, [onCoachingImmersiveChange, section]);

  // Refresh when switching tabs — not on every parent re-render.
  useEffect(() => {
    if (!tabActive || (section !== "hub" && section !== "plan")) {
      return;
    }
    refreshAllRef.current();
  }, [section, tabActive]);

  useEffect(() => {
    if (!tabActive || (section !== "hub" && section !== "plan")) {
      return;
    }
    const preparing =
      !me.program &&
      (!planDelivery ||
        planDelivery.status === "queued" ||
        planDelivery.status === "generating" ||
        planDelivery.status === "pending_review");
    const intervalMs =
      section === "plan" && preparing ? 15_000 : section === "hub" && preparing ? 20_000 : 30_000;
    const id = setInterval(() => refreshAllRef.current(), intervalMs);
    return () => clearInterval(id);
  }, [me.program, planDelivery, section, tabActive]);

  const showSectionNav = !hubImmersive;

  const renderHub = () => {
    if (waitingForIntakeStatus || waitingForHub) {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
          <Text style={styles.loadingText}>Loading…</Text>
        </View>
      );
    }

    if (hubError) {
      return (
        <ScrollView
          contentContainerStyle={[styles.emptyContent, { paddingBottom: tabBarScrollPad }]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.emptyTitle}>Couldn&apos;t load hub</Text>
          <Text style={styles.emptyBody}>{hubError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={refreshAll}
            style={({ pressed }) => [styles.retryButton, pressed ? styles.retryButtonPressed : null]}
          >
            <Text style={styles.retryButtonText}>Try again</Text>
          </Pressable>
        </ScrollView>
      );
    }

    if (!hasHub) {
      return (
        <ScrollView
          contentContainerStyle={[styles.emptyContent, { paddingBottom: tabBarScrollPad }]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.emptyTitle}>Almost ready</Text>
          <Text style={styles.emptyBody}>Your hub will appear here automatically.</Text>
        </ScrollView>
      );
    }

    return (
      <CoachHub
        accessToken={accessToken}
        entitlements={hubEntitlements}
        communities={hub?.communities ?? []}
        themeMode={themeMode}
        onImmersiveChange={handleImmersiveChange}
        program={me.program ?? null}
        currentWeek={me.current_week ?? null}
        planDelivery={planDelivery}
        recentSessions={me.recent_sessions}
        clientId={me.client?.id ?? null}
        onCompleteWorkout={onCompleteWorkout}
        onViewWorkoutLogs={onViewWorkoutLogs}
        onStartCoachingWorkout={onStartCoachingWorkout}
        onScheduleCoachingProgramWeek={onScheduleCoachingProgramWeek}
        onSubmitIntake={onSubmitIntake}
        onLoadIntake={loadSavedIntake}
        onDownloadNutrition={() => void downloadNutritionPlan()}
        onRefresh={refreshAll}
        onOpenDiscover={() => onSectionChange("discover")}
        onOpenNutrition={() => onSectionChange("nutrition")}
        onViewCoachProfile={hubCoachProfileHandler}
        userId={userId}
        userEmail={userEmail}
        onProfileEmailSaved={onProfileEmailSaved}
        pendingChat={pendingCoachingChat}
        onPendingChatHandled={onPendingCoachingChatHandled}
      />
    );
  };

  const renderPlan = () => {
    const needsIntake =
      !me.program && !planDelivery && Boolean(me.client?.id);

    if (needsIntake) {
      return (
        <ScrollView
          contentContainerStyle={[styles.planContent, { paddingBottom: tabBarScrollPad }]}
          showsVerticalScrollIndicator={false}
        >
          <CoachingPageHeader eyebrow="Your coaching" title="Training plan" themeMode={themeMode} />
          <CoachingIntakeCard
            clientId={me.client?.id}
            coachName={coachName}
            completed={Boolean(me.client?.intake_completed_at)}
            onSubmit={onSubmitIntake}
            onLoadIntake={loadSavedIntake}
            onCompleted={refreshAll}
            onboardingPrefill={onboarding}
            themeMode={themeMode}
          />
        </ScrollView>
      );
    }

    return (
      <HubPlanScreen
        embedded
        themeMode={themeMode}
        coachName={coachName}
        program={me.program ?? null}
        currentWeek={me.current_week ?? null}
        planDelivery={planDelivery}
        recentSessions={me.recent_sessions}
        clientId={me.client?.id ?? null}
        onRefresh={refreshAll}
        onStartWorkout={onStartCoachingWorkout}
        onScheduleWeek={onScheduleCoachingProgramWeek}
        onCompleteWorkout={onCompleteWorkout}
        onViewWorkoutLogs={onViewWorkoutLogs}
        onSubmitIntake={onSubmitIntake}
        onLoadIntake={loadSavedIntake}
        onDownloadNutrition={() => void downloadNutritionPlan()}
        presalePreview={presalePreview.active}
        presaleLaunchAt={presalePreview.launchAt}
      />
    );
  };

  const renderNutrition = () => {
    return (
      <HubNutritionScreen
        accessToken={accessToken}
        themeMode={themeMode}
        embedded
        active={tabActive && section === "nutrition"}
        clientId={me.client?.id ?? null}
        planDelivery={planDelivery}
        presalePreview={presalePreview.active}
        presaleLaunchAt={presalePreview.launchAt}
        coachName={coachName}
      />
    );
  };

  const renderDiscover = () => {
    const memberCommunityName = formatCoachingCommunityName({
      communityName: hub?.communities?.[0]?.name,
      coachName: hubEntitlements[0]?.coach?.name ?? me.coach?.name,
      brandName: me.coach?.brand_name,
      handle: me.coach?.handle,
    });

    return (
      <CreatorWorkoutsScreen
        onOpenCreator={onOpenCoachProfile}
        onOpenWorkout={onOpenWorkout}
        onStartSession={onStartSession}
        themeMode={themeMode}
        userId={userId}
        userAvatarUrl={userAvatarUrl}
        userDisplayName={userDisplayName}
        availableEquipment={availableEquipment}
        variant="coaching"
        embeddedInCoachingTab
        isCommunityMember={hasHub}
        memberCommunityName={memberCommunityName}
        onOpenCommunity={() => onSectionChange("hub")}
      />
    );
  };

  if (needsIntakeGate) {
    return (
      <View style={[styles.container, { paddingTop: hubHeaderLayout.headerPaddingTop }]}>
        <CoachingIntakeCard
          clientId={me.client?.id}
          coachName={coachName}
          completed={false}
          onSubmit={onSubmitIntake}
          onLoadIntake={loadSavedIntake}
          onCompleted={refreshAll}
          blocking
          forceOpen
          onboardingPrefill={onboarding}
          themeMode={themeMode}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: hubHeaderLayout.headerPaddingTop }]}>
      {showSectionNav ? (
        <CoachingSectionNav
          section={section}
          onSectionChange={onSectionChange}
          themeMode={themeMode}
        />
      ) : null}
      {!hubImmersive ? (
        <View style={styles.publicLiveBannerWrap}>
          <PublicLiveBanner
            accessToken={accessToken}
            themeMode={themeMode}
            onOpen={openPublicLives}
          />
        </View>
      ) : null}
      {presalePreview.active &&
      presalePreview.launchAt &&
      section !== "discover" ? (
        <View style={styles.presaleCountdownWrap}>
          <PresaleLaunchCountdown
            launchAt={presalePreview.launchAt}
            coachName={coachName}
            themeMode={themeMode}
            variant="banner"
          />
        </View>
      ) : null}
      <View style={styles.body}>
        {section === "hub" ? (
          <View style={styles.sectionPane}>{renderHub()}</View>
        ) : null}
        {section === "plan" ? (
          <View style={styles.sectionPane}>{renderPlan()}</View>
        ) : null}
        {section === "nutrition" ? (
          <View style={styles.sectionPane}>{renderNutrition()}</View>
        ) : null}
        {section === "discover" ? (
          <View style={styles.sectionPane}>{renderDiscover()}</View>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    body: {
      flex: 1,
    },
    sectionPane: {
      flex: 1,
    },
    publicLiveBannerWrap: {
      paddingHorizontal: 16,
      marginBottom: 4,
    },
    presaleCountdownWrap: {
      paddingHorizontal: 16,
      marginBottom: 8,
    },
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingHorizontal: 24,
    },
    loadingText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    emptyContent: {
      flexGrow: 1,
      paddingHorizontal: 24,
      paddingTop: 48,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 22,
      color: theme.colors.textPrimary,
      textAlign: "center",
    },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    retryButton: {
      marginTop: 8,
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    retryButtonPressed: {
      opacity: 0.9,
    },
    retryButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.mode === "dark" ? "#1A0A02" : "#FFFFFF",
    },
    planContent: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: 4,
      gap: COACHING_PAGE.gap,
    },
  });
