import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import { Text } from "../components/LocalizedText";
import { CoachHub } from "../components/coachhub/CoachHub";
import { TodayScreen } from "../components/coachhub/TodayScreen";
import { HubPlanScreen } from "../components/coachhub/HubPlanScreen";
import { HubNutritionScreen } from "../components/coachhub/HubNutritionScreen";
import {
  CardioTimerScreen,
  type CoachingCardioFinishArgs,
} from "../components/coachhub/CardioTimerScreen";
import {
  PublicLiveBanner,
  usePublicLiveSessions,
} from "../components/coachhub/PublicLiveBanner";
import {
  CoachingBottomNav,
  type CoachingSection,
} from "../components/coaching/CoachingBottomNav";
import { CoachingSectionPager } from "../components/coaching/CoachingSectionPager";
import { CoachingIntakeCard } from "../components/coaching/CoachingIntakeCard";
import { SwimIntakeCard } from "../components/coaching/SwimIntakeCard";
import { BackToWorkoutsChip } from "../components/coaching/BackToWorkoutsChip";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { COACHING_PAGE } from "../components/coaching/coachingTabStyles";
import { F } from "../lib/fonts";
import {
  getCoachingIntake,
  logCoachingCardio,
  scheduleCoachingCardioWeek,
} from "../lib/api";
import { getSwimIntake, submitSwimIntake } from "../lib/swimApi";
import { isSwimCoach } from "../lib/swimProgram";
import type { CoachingChatKind, CoachingHubResponse } from "../lib/api";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useTabBarScrollPadding, useHubHeaderLayout } from "../lib/tabBarLayout";
import {
  resolveCoachProfileFromHub,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import {
  hasCoachingPlanEntitlement,
  isNonPlanHubEntitlement,
  resolveHubEntitlements,
  resolvePresalePreview,
} from "../lib/coachHub";
import { isFitFoProPlatformCoach } from "../lib/coachingWaitState";
import { formatCoachDisplayName } from "../lib/coachingCommunityDisplay";
import { PresaleLaunchCountdown } from "../components/coaching/PresaleLaunchCountdown";
import { FitFoModal } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CoachingClientMe,
  CoachingIntakeSubmission,
  CoachingProgramCardioSession,
  UserOnboarding,
} from "../types";

export interface CoachingTabScreenProps {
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
  onPreviewCoachingWorkout?: (args: {
    workout: import("../types").CoachingProgramWorkout;
    weekNumber: number;
    program: import("../types").CoachingProgram;
    lockedUntil?: string | null;
  }) => void;
  onScheduleCoachingProgramWeek?: (
    assignments: { day: number; weekday: number }[],
  ) => Promise<void>;
  weekScheduleAssignments?: { day: number; weekday: number }[];
  onSubmitIntake: (submission: CoachingIntakeSubmission) => Promise<void>;
  /** After blocking intake Done — refresh me/hub and run post-intake UI (review, etc.). */
  onIntakeUiFinished?: () => void | Promise<void>;
  onViewWorkoutLogs?: (sessionId: string) => void;
  onOpenCoachProfile: (coach: CreatorWorkoutCatalog) => void;
  onCoachingImmersiveChange?: (immersive: boolean) => void;
  themeMode?: ThemeMode;
  userId: string;
  userEmail?: string | null;
  onProfileEmailSaved?: (email: string) => void;
  userDisplayName?: string | null;
  onboarding?: UserOnboarding | null;
  pendingCoachingChat?: { coachId: string; kind: CoachingChatKind } | null;
  onPendingCoachingChatHandled?: () => void;
  /** Deep-link into Coach → live sessions (Today / Workouts hub). */
  pendingOpenLive?: boolean;
  onPendingOpenLiveHandled?: () => void;
  /** Opens the app-level public lives viewer (free streams, no entitlement). */
  onOpenPublicLives?: () => void;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
  hub: CoachingHubResponse | null;
  hubLoading?: boolean;
  hubError?: string | null;
  onRefetchHub?: () => void;
  /** When false, background refresh/polling is paused (tab not visible). */
  tabActive?: boolean;
  /** Leaves the coaching experience back to the Workouts tab (Today header). */
  onBackToWorkouts?: () => void;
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
  onPreviewCoachingWorkout,
  onScheduleCoachingProgramWeek,
  weekScheduleAssignments,
  onSubmitIntake,
  onIntakeUiFinished,
  onViewWorkoutLogs,
  onOpenCoachProfile,
  onCoachingImmersiveChange,
  themeMode = "dark",
  userId,
  userEmail = null,
  onProfileEmailSaved,
  userDisplayName = null,
  onboarding = null,
  pendingCoachingChat = null,
  onPendingCoachingChatHandled,
  pendingOpenLive = false,
  onPendingOpenLiveHandled,
  onOpenPublicLives,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
  hub,
  hubLoading = false,
  hubError = null,
  onRefetchHub,
  tabActive = true,
  onBackToWorkouts,
}: CoachingTabScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const tabBarScrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();
  const { catalog: coachingCoaches } = useCoachingCoaches();
  const [hubImmersive, setHubImmersive] = useState(false);
  const [cardioTimer, setCardioTimer] = useState<{
    session: CoachingProgramCardioSession;
    weekNumber: number;
  } | null>(null);
  const [cardioSaving, setCardioSaving] = useState(false);

  const openPublicLives = useCallback(() => {
    onOpenPublicLives?.();
  }, [onOpenPublicLives]);

  const handleScheduleCardioWeek = useCallback(
    async (assignments: { id: string; weekday: number }[]) => {
      const week = me.current_week ?? 1;
      await scheduleCoachingCardioWeek(accessToken, week, assignments);
      onRefresh();
    },
    [accessToken, me.current_week, onRefresh],
  );

  const handleFinishCardio = useCallback(
    async (args: CoachingCardioFinishArgs) => {
      setCardioSaving(true);
      try {
        await logCoachingCardio(accessToken, args);
        setCardioTimer(null);
        onRefresh();
      } catch (error) {
        Alert.alert(
          "Couldn't log cardio",
          error instanceof Error ? error.message : "Try again in a moment.",
        );
      } finally {
        setCardioSaving(false);
      }
    },
    [accessToken, onRefresh],
  );

  const hubEntitlements = useMemo(() => resolveHubEntitlements(hub), [hub]);
  const planEntitlement = useMemo(
    () => hubEntitlements.find((entry) => !isNonPlanHubEntitlement(entry)) ?? null,
    [hubEntitlements],
  );
  const presalePreview = useMemo(() => resolvePresalePreview(hub), [hub]);
  const hasHub = hubEntitlements.length > 0;
  const planDelivery = me.plan_delivery ?? null;
  // Intake / plan copy must follow the paid plan coach from the hub — not an
  // older /me roster row (e.g. Jesse) when the member just joined Gabe.
  const planCoach = planEntitlement?.coach ?? null;
  const sameCoachAsMe = Boolean(planCoach?.id && planCoach.id === me.coach?.id);
  const planCommunityName =
    hub?.communities?.find((community) => community.coachId === planCoach?.id)?.name ??
    hub?.communities?.[0]?.name ??
    null;
  const coachName = formatCoachDisplayName({
    coachName: planCoach?.name ?? me.coach?.name,
    brandName: sameCoachAsMe || !planCoach ? me.coach?.brand_name : null,
    handle: planCoach?.handle ?? me.coach?.handle,
    communityName: planCommunityName,
  });
  const directCoachCount = planEntitlement?.directCoaches?.length ?? 0;
  const duoAvatarUrls = useMemo(() => {
    const fromDirect = (planEntitlement?.directCoaches ?? [])
      .map((coach) => coach.avatarUrl?.trim())
      .filter((url): url is string => Boolean(url));
    if (fromDirect.length >= 2) return fromDirect.slice(0, 2);
    return null;
  }, [planEntitlement?.directCoaches]);
  // Community join mints a roster row; only paid/coached entitlements need intake.
  const hubReady = !hubLoading && hub !== null;
  const needsIntakeGate =
    hubReady &&
    hasCoachingPlanEntitlement(hub) &&
    Boolean(me.client?.id) &&
    !me.client?.intake_completed_at;
  const waitingForIntakeStatus =
    coachingLoading && hasHub && !me.client?.intake_completed_at && !me.client?.id;
  // Right after redeem, hub often lags behind coaching/me — keep a loader up so
  // the tab doesn't flash empty black before the intake welcome mounts.
  const waitingForPostJoinIntake =
    Boolean(me.linked || me.client?.id) &&
    !me.client?.intake_completed_at &&
    !hubReady &&
    !hubError;

  const loadSavedIntake = useCallback(async () => {
    const result = await getCoachingIntake(accessToken);
    return result.intake;
  }, [accessToken]);

  const isSwimVertical = useMemo(
    () =>
      isSwimCoach(planCoach) ||
      isSwimCoach(me.coach) ||
      isSwimCoach({ sport: me.program?.sport }),
    [me.coach, me.program?.sport, planCoach],
  );

  const loadSavedSwimIntake = useCallback(async () => {
    const result = await getSwimIntake(accessToken);
    return result.intake;
  }, [accessToken]);

  const handleSubmitSwimIntake = useCallback(
    async (submission: Parameters<typeof submitSwimIntake>[1]) => {
      await submitSwimIntake(accessToken, submission);
    },
    [accessToken],
  );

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

  // Leaving coach/plan clears immersive sub-views so the tab bar returns.
  useEffect(() => {
    if (section === "coach" || section === "plan") {
      return;
    }
    setHubImmersive(false);
    onCoachingImmersiveChange?.(false);
  }, [onCoachingImmersiveChange, section]);

  // Refresh when switching tabs — not on every parent re-render.
  useEffect(() => {
    if (!tabActive) {
      return;
    }
    refreshAllRef.current();
  }, [section, tabActive]);

  useEffect(() => {
    if (!tabActive) {
      return;
    }
    const preparing =
      !me.program &&
      (!planDelivery ||
        planDelivery.status === "queued" ||
        planDelivery.status === "generating" ||
        planDelivery.status === "pending_review");
    const intervalMs =
      section === "plan" && preparing
        ? 15_000
        : (section === "today" || section === "coach") && preparing
          ? 20_000
          : 30_000;
    const id = setInterval(() => refreshAllRef.current(), intervalMs);
    return () => clearInterval(id);
  }, [me.program, planDelivery, section, tabActive]);

  const showBottomBar = !hubImmersive;
  // Prefetch while any coaching section is open so landing on Coach doesn't
  // insert an empty banner slot (or pop one in after fetch) and shove content down.
  const publicLiveSessions = usePublicLiveSessions(accessToken, tabActive);
  const hasPublicLive = publicLiveSessions.length > 0;

  const primaryCoachId =
    hubEntitlements[0]?.coach?.id ?? me.coach?.id ?? null;
  const hubCoach = hubEntitlements[0]?.coach ?? null;
  const hubCommunityName = hub?.communities?.[0]?.name ?? null;
  const coachIsLive = hubEntitlements[0]?.live?.status === "live";
  const greetingFirstName = userDisplayName?.trim()
    ? userDisplayName.trim().split(/\s+/)[0]
    : null;

  const renderToday = () => {
    return (
      <TodayScreen
        themeMode={themeMode}
        accessToken={accessToken}
        coachId={primaryCoachId}
        active={tabActive && section === "today"}
        greetingName={greetingFirstName}
        hubCoach={hubCoach}
        hubCommunityName={hubCommunityName}
        coachIsLive={coachIsLive}
        program={me.program ?? null}
        currentWeek={me.current_week ?? null}
        clientId={me.client?.id ?? null}
        onStartCoachingWorkout={onStartCoachingWorkout}
        onPreviewCoachingWorkout={onPreviewCoachingWorkout}
        onStartCardio={(session, weekNumber) => setCardioTimer({ session, weekNumber })}
        onOpenPlan={() => onSectionChange("plan")}
        onOpenCoach={() => onSectionChange("coach")}
        onOpenNutrition={() => onSectionChange("fuel")}
      />
    );
  };

  const renderCoach = () => {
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
        variant="coachTab"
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
        weekScheduleAssignments={weekScheduleAssignments}
        onSubmitIntake={onSubmitIntake}
        onLoadIntake={loadSavedIntake}
        onDownloadNutrition={() => void downloadNutritionPlan()}
        onRefresh={refreshAll}
        onOpenNutrition={() => onSectionChange("fuel")}
        onViewCoachProfile={hubCoachProfileHandler}
        userId={userId}
        userEmail={userEmail}
        onProfileEmailSaved={onProfileEmailSaved}
        pendingChat={pendingCoachingChat}
        onPendingChatHandled={onPendingCoachingChatHandled}
        pendingOpenLive={pendingOpenLive}
        onPendingOpenLiveHandled={onPendingOpenLiveHandled}
        onSaveUsername={onSaveUsername}
        username={username}
        usernameChangedAt={usernameChangedAt}
      />
    );
  };

  const renderPlan = () => {
    const needsIntake =
      hasCoachingPlanEntitlement(hub) &&
      !me.program &&
      !planDelivery &&
      Boolean(me.client?.id);

    if (needsIntake) {
      return (
        <ScrollView
          contentContainerStyle={styles.planContent}
          showsVerticalScrollIndicator={false}
        >
          <CoachingPageHeader eyebrow="Your coaching" title="Training plan" themeMode={themeMode} />
          <CoachingIntakeCard
            clientId={me.client?.id}
            coachName={coachName}
            coachPhotoUrl={me.coach?.photo_url}
            coachHandle={me.coach?.handle}
            coachId={me.coach?.id}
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

    const platformProCoach = isFitFoProPlatformCoach(me.coach);
    return (
      <HubPlanScreen
        embedded
        accessToken={accessToken}
        themeMode={themeMode}
        coachName={coachName}
        coachHandle={planCoach?.handle ?? me.coach?.handle ?? null}
        coachId={planCoach?.id ?? me.coach?.id ?? null}
        coachPhotoUrl={
          planCoach?.avatarUrl ?? me.coach?.photo_url ?? null
        }
        coachSport={planCoach?.sport ?? me.coach?.sport ?? me.program?.sport}
        communityName={planCommunityName}
        duoAvatarUrls={duoAvatarUrls}
        directCoachCount={directCoachCount}
        program={me.program ?? null}
        currentWeek={me.current_week ?? null}
        planDelivery={planDelivery}
        recentSessions={me.recent_sessions}
        clientId={me.client?.id ?? null}
        intakeCompleted={Boolean(me.client?.intake_completed_at)}
        surfaceActive={tabActive && section === "plan"}
        onRefresh={refreshAll}
        onStartWorkout={onStartCoachingWorkout}
        onScheduleWeek={onScheduleCoachingProgramWeek}
        weekScheduleAssignments={weekScheduleAssignments}
        onCompleteWorkout={onCompleteWorkout}
        onViewWorkoutLogs={onViewWorkoutLogs}
        onOpenCheckIn={() => onSectionChange("coach")}
        cardioLogs={me.cardio_logs}
        onScheduleCardioWeek={handleScheduleCardioWeek}
        onStartCardio={(session, weekNumber) => setCardioTimer({ session, weekNumber })}
        onSubmitIntake={platformProCoach ? undefined : onSubmitIntake}
        onLoadIntake={platformProCoach ? undefined : loadSavedIntake}
        onDownloadNutrition={() => void downloadNutritionPlan()}
        presalePreview={presalePreview.active}
        presaleLaunchAt={presalePreview.launchAt}
      />
    );
  };

  const renderFuel = () => {
    return (
      <HubNutritionScreen
        accessToken={accessToken}
        themeMode={themeMode}
        embedded
        active={tabActive && section === "fuel"}
        clientId={me.client?.id ?? null}
        planDelivery={planDelivery}
        presalePreview={presalePreview.active}
        presaleLaunchAt={presalePreview.launchAt}
        coachName={coachName}
        coachPhotoUrl={planCoach?.avatarUrl ?? me.coach?.photo_url ?? null}
        coachHandle={planCoach?.handle ?? me.coach?.handle ?? null}
        coachId={planCoach?.id ?? me.coach?.id ?? null}
        communityName={planCommunityName}
        duoAvatarUrls={duoAvatarUrls}
        directCoachCount={directCoachCount}
      />
    );
  };

  if (waitingForPostJoinIntake || waitingForIntakeStatus) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={theme.colors.primary} />
        <Text style={styles.loadingText}>Setting up your coaches…</Text>
      </View>
    );
  }

  if (needsIntakeGate) {
    if (isSwimVertical) {
      return (
        <View style={styles.container}>
          <SwimIntakeCard
            blocking
            forceOpen
            themeMode={themeMode}
            coachName={coachName}
            coachPhotoUrl={planCoach?.avatarUrl ?? me.coach?.photo_url}
            coachHandle={planCoach?.handle ?? me.coach?.handle}
            coachId={planCoach?.id ?? me.coach?.id}
            completed={false}
            onSubmit={handleSubmitSwimIntake}
            onLoadIntake={loadSavedSwimIntake}
            onCompleted={() => {
              void (onIntakeUiFinished ?? refreshAll)();
            }}
            onGoToHub={onBackToWorkouts}
          />
        </View>
      );
    }
    return (
      <View style={styles.container}>
        <CoachingIntakeCard
          clientId={me.client?.id}
          coachName={coachName}
          coachPhotoUrl={me.coach?.photo_url}
          coachHandle={me.coach?.handle}
          coachId={me.coach?.id}
          completed={false}
          onSubmit={onSubmitIntake}
          onLoadIntake={loadSavedIntake}
          onCompleted={() => {
            void (onIntakeUiFinished ?? refreshAll)();
          }}
          blocking
          forceOpen
          onboardingPrefill={onboarding}
          themeMode={themeMode}
          onGoToHub={onBackToWorkouts}
        />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        // Tighter top than the Workouts hub — Today’s back + greeting need less air.
        { paddingTop: Math.max(hubHeaderLayout.headerPaddingTop - 6, 0) },
      ]}
    >
      {onBackToWorkouts && !hubImmersive ? (
        <View style={styles.backToWorkoutsWrap}>
          <BackToWorkoutsChip onPress={onBackToWorkouts} themeMode={themeMode} />
        </View>
      ) : null}
      {section === "coach" && !hubImmersive && hasPublicLive ? (
        <View style={styles.publicLiveBannerWrap}>
          <PublicLiveBanner
            sessions={publicLiveSessions}
            themeMode={themeMode}
            onOpen={openPublicLives}
          />
        </View>
      ) : null}
      {presalePreview.active && presalePreview.launchAt ? (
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
        <CoachingSectionPager
          section={section}
          onSectionChange={onSectionChange}
          scrollEnabled={!hubImmersive}
          renderSection={(key) => {
            if (key === "today") return renderToday();
            if (key === "plan") return renderPlan();
            if (key === "fuel") return renderFuel();
            return renderCoach();
          }}
        />
      </View>
      {showBottomBar ? (
        <CoachingBottomNav
          section={section}
          onSectionChange={onSectionChange}
          themeMode={themeMode}
        />
      ) : null}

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
            onFinish={(args) => void handleFinishCardio(args)}
          />
        ) : null}
      </FitFoModal>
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
    backToWorkoutsWrap: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingBottom: COACHING_PAGE.gap,
    },
    publicLiveBannerWrap: {
      paddingHorizontal: COACHING_PAGE.padH,
      marginBottom: COACHING_PAGE.gap,
    },
    presaleCountdownWrap: {
      paddingHorizontal: COACHING_PAGE.padH,
      marginBottom: COACHING_PAGE.gap,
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
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
      paddingBottom: COACHING_PAGE.scrollBottom,
    },
  });
