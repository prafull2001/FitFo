import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { Text } from "../components/LocalizedText";
import { CoachHub } from "../components/coachhub/CoachHub";
import { TodayScreen } from "../components/coachhub/TodayScreen";
import { HubNutritionScreen } from "../components/coachhub/HubNutritionScreen";
import { CardioTimerScreen } from "../components/coachhub/CardioTimerScreen";
import { CoachingIntakeCard } from "../components/coaching/CoachingIntakeCard";
import { LowTierBottomNav, type LowTierSection } from "../components/coaching/LowTierBottomNav";
import {
  LowTierHomeScreen,
  type LowTierChecklistItem,
} from "../components/coaching/LowTierHomeScreen";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { F } from "../lib/fonts";
import { getCoachingIntake, logCoachingCardio } from "../lib/api";
import {
  checkInBadgeLabel,
  checkInSubmittedSubtitle,
  hasCoachingPlanEntitlement,
  resolveHubEntitlements,
  resolvePlanEntitlement,
  resolvePresalePreview,
} from "../lib/coachHub";
import { resolveCoachProfileFromHub } from "../lib/creatorWorkouts";
import { formatCoachDisplayName } from "../lib/coachingCommunityDisplay";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useHubHeaderLayout, useTabBarScrollPadding } from "../lib/tabBarLayout";
import { FitFoModal } from "../lib/appInsets";
import { getTheme } from "../theme";
import type { CoachingProgramCardioSession } from "../types";
import type { CoachingTabScreenProps } from "./CoachingTabScreen";

/**
 * The low-tier (self-serve / community) coaching experience — a real,
 * backend-connected port of the fitfo.app/demo flow. Renders a demo-style
 * shell (Home checklist / Fuel / Community / Profile) but reuses the same real
 * coaching sub-screens as the full high-tier flow. Everything that already
 * exists is high_tier (see CoachingTabScreen); this screen only mounts when the
 * member's plan offer is marked low_tier.
 *
 * It intentionally accepts the same props as CoachingTabScreen so App.tsx can
 * render either with identical wiring.
 */
export function LowTierCoachingScreen({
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
  onSaveUsername,
  username = null,
  usernameChangedAt = null,
  hub,
  hubLoading = false,
  hubError = null,
  onRefetchHub,
  tabActive = true,
}: CoachingTabScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const scrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();
  const { catalog: coachingCoaches } = useCoachingCoaches();

  const [section, setSection] = useState<LowTierSection>("home");
  const [homeView, setHomeView] = useState<"home" | "workout">("home");
  const [hubImmersive, setHubImmersive] = useState(false);
  const [cardioTimer, setCardioTimer] = useState<{
    session: CoachingProgramCardioSession;
    weekNumber: number;
  } | null>(null);
  const [cardioSaving, setCardioSaving] = useState(false);

  const hubEntitlements = useMemo(() => resolveHubEntitlements(hub), [hub]);
  const planEntitlement = useMemo(() => resolvePlanEntitlement(hub), [hub]);
  const presalePreview = useMemo(() => resolvePresalePreview(hub), [hub]);
  const planDelivery = me.plan_delivery ?? null;
  const planCoach = planEntitlement?.coach ?? null;
  const sameCoachAsMe = Boolean(planCoach?.id && planCoach.id === me.coach?.id);
  const coachName = formatCoachDisplayName({
    coachName: planCoach?.name ?? me.coach?.name,
    brandName: sameCoachAsMe || !planCoach ? me.coach?.brand_name : null,
    handle: planCoach?.handle ?? me.coach?.handle,
    communityName:
      hub?.communities?.find((community) => community.coachId === planCoach?.id)?.name ??
      hub?.communities?.[0]?.name,
  });
  const coachAvatarUrl = planCoach?.avatarUrl ?? me.coach?.photo_url ?? null;

  const hubReady = !hubLoading && hub !== null;
  const needsIntakeGate =
    hubReady &&
    hasCoachingPlanEntitlement(hub) &&
    Boolean(me.client?.id) &&
    !me.client?.intake_completed_at;

  const loadSavedIntake = useCallback(async () => {
    const result = await getCoachingIntake(accessToken);
    return result.intake;
  }, [accessToken]);

  const refreshAllRef = useRef<() => void>(() => {});
  refreshAllRef.current = () => {
    onRefetchHub?.();
    onRefresh();
  };
  const refreshAll = useCallback(() => refreshAllRef.current(), []);

  const handleImmersiveChange = useCallback(
    (next: boolean) => {
      setHubImmersive(next);
      onCoachingImmersiveChange?.(next);
    },
    [onCoachingImmersiveChange],
  );

  // Leaving the community hub clears immersive sub-views so the tab bar returns.
  useEffect(() => {
    if (section === "community") return;
    setHubImmersive(false);
    onCoachingImmersiveChange?.(false);
  }, [onCoachingImmersiveChange, section]);

  useEffect(() => {
    if (!tabActive) return;
    refreshAllRef.current();
  }, [section, tabActive]);

  const handleFinishCardio = useCallback(
    async (args: {
      duration_min: number;
      modality: string;
      notes?: string;
      source_cardio_id: string;
      program_week: number;
    }) => {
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

  const hubCoachProfileHandler = useMemo(() => {
    if (!onOpenCoachProfile) return undefined;
    return (coach: Parameters<typeof resolveCoachProfileFromHub>[0]) => {
      onOpenCoachProfile(resolveCoachProfileFromHub(coach, coachingCoaches));
    };
  }, [coachingCoaches, onOpenCoachProfile]);

  const primaryCoachId = hubEntitlements[0]?.coach?.id ?? me.coach?.id ?? null;
  const hubCoach = hubEntitlements[0]?.coach ?? null;
  const hubCommunityName = hub?.communities?.[0]?.name ?? null;
  const coachIsLive = hubEntitlements[0]?.live?.status === "live";
  const greetingFirstName = userDisplayName?.trim()
    ? userDisplayName.trim().split(/\s+/)[0]
    : null;

  const checkIn = planEntitlement?.checkIn ?? null;
  const checkInDone = Boolean(checkIn?.submittedThisWeek);

  const checklistItems: LowTierChecklistItem[] = useMemo(() => {
    const workoutSubtitle = me.program ? "Your session for today" : "Start your training";
    const checkInSubtitle = checkInDone
      ? checkInSubmittedSubtitle(checkIn?.intervalDays)
      : checkIn
        ? checkInBadgeLabel({
            submittedThisWeek: Boolean(checkIn.submittedThisWeek),
            daysLeft: checkIn.daysLeft ?? null,
            intervalDays: checkIn.intervalDays,
          })
        : "Log how training is going";
    return [
      {
        key: "workout",
        title: "Workout",
        subtitle: workoutSubtitle,
        icon: "barbell-outline",
        accent: "#FF6F22",
        onPress: () => setHomeView("workout"),
      },
      {
        key: "checkin",
        title: "Check-in",
        subtitle: checkInSubtitle,
        icon: "clipboard-outline",
        accent: "#5B8CFF",
        done: checkInDone,
        onPress: () => setSection("community"),
      },
      {
        key: "nutrition",
        title: "Nutrition",
        subtitle: "Log your meals and macros",
        icon: "flame-outline",
        accent: "#FF4D6A",
        onPress: () => setSection("fuel"),
      },
      {
        key: "cardio",
        title: "Cardio",
        subtitle: "Log type, minutes and intensity",
        icon: "walk-outline",
        accent: "#3DDC97",
        onPress: () => setHomeView("workout"),
      },
    ];
  }, [checkIn, checkInDone, me.program]);

  const showBottomBar = !hubImmersive && !(section === "home" && homeView === "workout");

  if (needsIntakeGate) {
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
          shortIntake
        />
      </View>
    );
  }

  const renderHome = () => {
    if (homeView === "workout") {
      return (
        <View style={styles.workoutView}>
          <View style={styles.workoutBackRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setHomeView("home")}
              style={({ pressed }) => [styles.backChip, pressed ? styles.backChipPressed : null]}
            >
              <Text style={styles.backChipText}>‹ Home</Text>
            </Pressable>
          </View>
          <TodayScreen
            themeMode={themeMode}
            accessToken={accessToken}
            coachId={primaryCoachId}
            active={tabActive && section === "home"}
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
            onOpenPlan={() => setHomeView("home")}
            onOpenCoach={() => setSection("community")}
            onOpenNutrition={() => setSection("fuel")}
          />
        </View>
      );
    }
    return (
      <LowTierHomeScreen
        greetingName={greetingFirstName}
        subtitle={me.program?.name ?? coachName}
        coachName={coachName}
        coachAvatarUrl={coachAvatarUrl}
        items={checklistItems}
        themeMode={themeMode}
      />
    );
  };

  const renderFuel = () => (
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
    />
  );

  const renderCommunity = () => {
    if (hubError) {
      return (
        <ScrollView
          contentContainerStyle={[styles.emptyContent, { paddingBottom: scrollPad }]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.emptyTitle}>Couldn&apos;t load community</Text>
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
    if (hubEntitlements.length === 0) {
      return (
        <ScrollView
          contentContainerStyle={[styles.emptyContent, { paddingBottom: scrollPad }]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.emptyTitle}>Almost ready</Text>
          <Text style={styles.emptyBody}>Your community will appear here automatically.</Text>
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
        onRefresh={refreshAll}
        onOpenNutrition={() => setSection("fuel")}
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

  const renderProfile = () => {
    const workoutsLogged = me.recent_sessions?.length ?? 0;
    const week = me.current_week ?? 1;
    return (
      <ScrollView
        contentContainerStyle={[styles.profileContent, { paddingBottom: scrollPad }]}
        showsVerticalScrollIndicator={false}
      >
        <CoachingPageHeader eyebrow="Your membership" title="Profile" themeMode={themeMode} />
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{workoutsLogged}</Text>
            <Text style={styles.statLabel}>Recent workouts</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{week}</Text>
            <Text style={styles.statLabel}>Program week</Text>
          </View>
        </View>
        <View style={styles.profileCard}>
          <Text style={styles.profileName}>{userDisplayName || username || "Member"}</Text>
          {coachName ? <Text style={styles.profileCoach}>Coached by {coachName}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setSection("community")}
          style={({ pressed }) => [styles.manageBtn, pressed ? styles.retryButtonPressed : null]}
        >
          <Text style={styles.manageBtnText}>Manage membership</Text>
        </Pressable>
      </ScrollView>
    );
  };

  const renderSection = () => {
    if (section === "home") return renderHome();
    if (section === "fuel") return renderFuel();
    if (section === "community") return renderCommunity();
    return renderProfile();
  };

  return (
    <View
      style={[
        styles.container,
        { paddingTop: Math.max(hubHeaderLayout.headerPaddingTop - 6, 0) },
      ]}
    >
      <View style={styles.body}>{renderSection()}</View>

      {showBottomBar ? (
        <LowTierBottomNav
          section={section}
          onSectionChange={(next) => {
            setHomeView("home");
            setSection(next);
          }}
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
    container: { flex: 1, backgroundColor: theme.colors.background },
    body: { flex: 1 },
    workoutView: { flex: 1 },
    workoutBackRow: { paddingHorizontal: 16, paddingBottom: 6 },
    backChip: {
      alignSelf: "flex-start",
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    backChipPressed: { opacity: 0.7 },
    backChipText: { fontFamily: F.bold, fontSize: 13, color: theme.colors.textSecondary },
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
    retryButtonPressed: { opacity: 0.9 },
    retryButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.mode === "dark" ? "#1A0A02" : "#FFFFFF",
    },
    profileContent: {
      paddingHorizontal: 16,
      paddingTop: 4,
      gap: 12,
    },
    statsRow: { flexDirection: "row", gap: 12 },
    statCard: {
      flex: 1,
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    statValue: { fontFamily: F.bold, fontSize: 24, color: theme.colors.textPrimary },
    statLabel: { marginTop: 2, fontFamily: F.medium, fontSize: 12, color: theme.colors.textMuted },
    profileCard: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    profileName: { fontFamily: F.bold, fontSize: 17, color: theme.colors.textPrimary },
    profileCoach: { marginTop: 2, fontFamily: F.medium, fontSize: 13, color: theme.colors.textMuted },
    manageBtn: {
      marginTop: 4,
      paddingVertical: 13,
      borderRadius: 14,
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    manageBtnText: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
  });
