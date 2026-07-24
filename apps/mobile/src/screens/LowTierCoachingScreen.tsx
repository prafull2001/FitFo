import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { CoachHub } from "../components/coachhub/CoachHub";
import { TodayScreen } from "../components/coachhub/TodayScreen";
import { HubNutritionScreen } from "../components/coachhub/HubNutritionScreen";
import { CardioTimerScreen } from "../components/coachhub/CardioTimerScreen";
import { WeeklyCheckInScreen } from "../components/coachhub/WeeklyCheckInScreen";
import { ManageSubscriptionScreen } from "../components/coachhub/ManageSubscriptionScreen";
import { LowTierQuiz } from "../components/coaching/LowTierQuiz";
import { LowTierBottomNav, type LowTierSection } from "../components/coaching/LowTierBottomNav";
import {
  LowTierHomeScreen,
  type LowTierChecklistItem,
} from "../components/coaching/LowTierHomeScreen";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { BackToWorkoutsChip } from "../components/coaching/BackToWorkoutsChip";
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
import {
  formatCoachCopyLabel,
  formatCoachDisplayName,
} from "../lib/coachingCommunityDisplay";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useHubHeaderLayout, useTabBarScrollPadding } from "../lib/tabBarLayout";
import { FitFoModal } from "../lib/appInsets";
import { getTheme } from "../theme";
import type { CoachingProgramCardioSession } from "../types";
import type { CoachingTabScreenProps } from "./CoachingTabScreen";

/**
 * Sentinel id for an ad-hoc cardio log started straight from the Home
 * checklist (no program-assigned session behind it). handleFinishCardio drops
 * the source_cardio_id when it sees this so the backend logs a free cardio
 * entry instead of trying to resolve a non-existent program session.
 */
const ADHOC_CARDIO_ID = "adhoc";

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
  onBackToWorkouts,
}: CoachingTabScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const scrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();
  const { catalog: coachingCoaches } = useCoachingCoaches();

  const [section, setSection] = useState<LowTierSection>("home");
  const [homeView, setHomeView] = useState<"home" | "workout">("home");
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [hubImmersive, setHubImmersive] = useState(false);
  const [cardioTimer, setCardioTimer] = useState<{
    session: CoachingProgramCardioSession;
    weekNumber: number;
  } | null>(null);
  const [cardioSaving, setCardioSaving] = useState(false);
  const [programSoonOpen, setProgramSoonOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [nutritionOpen, setNutritionOpen] = useState(false);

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

  // Onboarding-quiz copy: "Jacob and Nuno build…" for the duo, first name for a
  // solo coach. The coaches' standard programs (Jacob 6-day PPL, Nuno 4-day
  // upper/lower) only exist for the Jacob & Nuno community, so they are only
  // offered when the community resolves to that duo.
  const coachCopy = formatCoachCopyLabel({
    coachName: planCoach?.name ?? me.coach?.name,
    brandName: sameCoachAsMe || !planCoach ? me.coach?.brand_name : null,
    handle: planCoach?.handle ?? me.coach?.handle,
    communityName:
      hub?.communities?.find((community) => community.coachId === planCoach?.id)?.name ??
      hub?.communities?.[0]?.name,
  });
  const quizCoachLabel = coachCopy.isDuo ? "Jacob and Nuno" : coachCopy.label;
  const showStandardPrograms = coachCopy.isDuo;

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
        const { source_cardio_id, ...rest } = args;
        const body =
          source_cardio_id && source_cardio_id !== ADHOC_CARDIO_ID
            ? { ...rest, source_cardio_id }
            : rest;
        await logCoachingCardio(accessToken, body);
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

  // The weekly check-in needs a coach to submit against. Prefer the hub's
  // primary coach, then the linked coach on `me`.
  const checkInCoachId = primaryCoachId;
  const checkInWorkouts = useMemo(() => {
    const weeks = me.program?.weeks ?? [];
    const week =
      weeks.find((w) => w.week === (me.current_week ?? 1)) ?? weeks[0] ?? null;
    return (week?.workouts ?? [])
      .filter((w) => (w.exercises?.length ?? 0) > 0)
      .map((w) => ({
        name: w.name,
        lifts: (w.exercises ?? []).map((e) => e.name),
      }));
  }, [me.program, me.current_week]);

  const openAdhocCardio = useCallback(() => {
    setCardioTimer({
      session: {
        id: ADHOC_CARDIO_ID,
        weekday: (new Date().getDay() + 6) % 7,
        modality: "Walk",
        duration_min: 20,
        allow_client_modality: true,
      },
      weekNumber: me.current_week ?? 1,
    });
  }, [me.current_week]);

  // A workout is only "assigned" when the current program week actually has a
  // session with exercises. An empty/absent program means the coach hasn't
  // built it yet — tapping Workout should say so instead of opening a blank plan.
  const hasAssignedWorkout = useMemo(() => {
    const weeks = me.program?.weeks ?? [];
    if (!weeks.length) return false;
    const week = weeks.find((w) => w.week === (me.current_week ?? 1)) ?? weeks[0] ?? null;
    return (week?.workouts ?? []).some((w) => (w.exercises?.length ?? 0) > 0);
  }, [me.program, me.current_week]);

  const showProgramComingSoon = useCallback(() => {
    setProgramSoonOpen(true);
  }, []);

  const checklistItems: LowTierChecklistItem[] = useMemo(() => {
    const workoutSubtitle = hasAssignedWorkout ? "Your session for today" : "Program coming soon";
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
        onPress: () => {
          if (hasAssignedWorkout) setHomeView("workout");
          else showProgramComingSoon();
        },
      },
      {
        key: "checkin",
        title: "Check-in",
        subtitle: checkInSubtitle,
        icon: "clipboard-outline",
        accent: "#5B8CFF",
        done: checkInDone,
        onPress: () => {
          if (checkInCoachId) setCheckInOpen(true);
          else setSection("community");
        },
      },
      {
        key: "nutrition",
        title: "Nutrition",
        subtitle: "Log your meals and macros",
        icon: "flame-outline",
        accent: "#FF4D6A",
        onPress: () => setNutritionOpen(true),
      },
      {
        key: "cardio",
        title: "Cardio",
        subtitle: "Log type, minutes and intensity",
        icon: "walk-outline",
        accent: "#3DDC97",
        onPress: openAdhocCardio,
      },
    ];
  }, [
    checkIn,
    checkInDone,
    checkInCoachId,
    hasAssignedWorkout,
    openAdhocCardio,
    showProgramComingSoon,
  ]);

  const showBottomBar = !hubImmersive && !(section === "home" && homeView === "workout");

  if (needsIntakeGate) {
    return (
      <View style={styles.container}>
        <LowTierQuiz
          communityName={hubCommunityName ?? "The Community"}
          coachLabel={quizCoachLabel}
          showStandardPrograms={showStandardPrograms}
          onSubmit={onSubmitIntake}
          onCompleted={() => {
            void (onIntakeUiFinished ?? refreshAll)();
          }}
          themeMode={themeMode}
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
            onOpenNutrition={() => setNutritionOpen(true)}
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
        coach={hubCoach}
        communityName={hubCommunityName}
        coachIsLive={coachIsLive}
        items={checklistItems}
        themeMode={themeMode}
        onOpenProfile={() => setSection("profile")}
      />
    );
  };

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
        showDailyCheckin={false}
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
        onOpenNutrition={() => setNutritionOpen(true)}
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
          onPress={() => {
            if (planEntitlement) {
              setManageOpen(true);
            } else {
              Alert.alert(
                "Membership",
                "We couldn't load your membership details right now. Pull to refresh and try again.",
              );
            }
          }}
          style={({ pressed }) => [styles.manageBtn, pressed ? styles.retryButtonPressed : null]}
        >
          <Text style={styles.manageBtnText}>Manage membership</Text>
        </Pressable>
      </ScrollView>
    );
  };

  const renderSection = () => {
    if (section === "home") return renderHome();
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
      {onBackToWorkouts && !hubImmersive && section !== "profile" ? (
        <View style={styles.backToHubWrap}>
          <BackToWorkoutsChip onPress={onBackToWorkouts} themeMode={themeMode} />
        </View>
      ) : null}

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

      <FitFoModal
        visible={nutritionOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setNutritionOpen(false)}
      >
        {nutritionOpen ? (
          <View style={styles.container}>
            <HubNutritionScreen
              accessToken={accessToken}
              themeMode={themeMode}
              active={nutritionOpen}
              clientId={me.client?.id ?? null}
              planDelivery={planDelivery}
              presalePreview={presalePreview.active}
              presaleLaunchAt={presalePreview.launchAt}
              coachName={coachName}
              onBack={() => setNutritionOpen(false)}
            />
          </View>
        ) : null}
      </FitFoModal>

      <FitFoModal
        visible={programSoonOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setProgramSoonOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setProgramSoonOpen(false)}>
          <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalIconWrap}>
              <Ionicons name="barbell-outline" size={26} color={theme.colors.primary} />
            </View>
            <Text style={styles.modalTitle}>Program coming soon</Text>
            <Text style={styles.modalBody}>
              Your coach is still putting your training plan together. Check back soon.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setProgramSoonOpen(false)}
              style={({ pressed }) => [styles.modalButton, pressed ? styles.modalButtonPressed : null]}
            >
              <Text style={styles.modalButtonText}>Got it</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </FitFoModal>

      <FitFoModal
        visible={manageOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setManageOpen(false)}
      >
        {manageOpen && planEntitlement ? (
          <ManageSubscriptionScreen
            accessToken={accessToken}
            entitlement={planEntitlement}
            coachName={coachName}
            themeMode={themeMode}
            onBack={() => setManageOpen(false)}
            onChanged={refreshAll}
            userId={userId}
            userEmail={userEmail}
            username={username}
          />
        ) : null}
      </FitFoModal>

      <FitFoModal
        visible={checkInOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setCheckInOpen(false)}
      >
        {checkInOpen && checkInCoachId ? (
          <WeeklyCheckInScreen
            accessToken={accessToken}
            coachId={checkInCoachId}
            coachName={coachName}
            themeMode={themeMode}
            workouts={checkInWorkouts}
            onBack={() => setCheckInOpen(false)}
            onSubmitted={() => {
              setCheckInOpen(false);
              refreshAll();
            }}
          />
        ) : null}
      </FitFoModal>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    backToHubWrap: {
      paddingHorizontal: 16,
      paddingBottom: 8,
    },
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
    modalBackdrop: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      backgroundColor: "rgba(0,0,0,0.6)",
    },
    modalCard: {
      width: "100%",
      maxWidth: 360,
      alignItems: "center",
      borderRadius: 22,
      paddingTop: 24,
      paddingBottom: 16,
      paddingHorizontal: 22,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    modalIconWrap: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${theme.colors.primary}1F`,
    },
    modalTitle: {
      marginTop: 14,
      fontFamily: F.bold,
      fontSize: 19,
      textAlign: "center",
      color: theme.colors.textPrimary,
    },
    modalBody: {
      marginTop: 8,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
      color: theme.colors.textMuted,
    },
    modalButton: {
      marginTop: 20,
      alignSelf: "stretch",
      alignItems: "center",
      borderRadius: 999,
      paddingVertical: 13,
      backgroundColor: theme.colors.primary,
    },
    modalButtonPressed: { opacity: 0.9 },
    modalButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.mode === "dark" ? "#1A0A02" : "#FFFFFF",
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
