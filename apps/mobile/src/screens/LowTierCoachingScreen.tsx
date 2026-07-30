import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { LowTierCommunityScreen } from "../components/coaching/LowTierCommunityScreen";
import { WeightProgressCard } from "../components/coaching/WeightProgressCard";
import { LowTierProgressScreen } from "../components/coaching/LowTierProgressScreen";
import { DailyCheckInScreen } from "../components/coachhub/DailyCheckInScreen";
import { HubNutritionScreen } from "../components/coachhub/HubNutritionScreen";
import {
  CardioTimerScreen,
  type CoachingCardioFinishArgs,
} from "../components/coachhub/CardioTimerScreen";
import { ManageSubscriptionScreen } from "../components/coachhub/ManageSubscriptionScreen";
import { LowTierBottomNav, type LowTierSection } from "../components/coaching/LowTierBottomNav";
import { LowTierQuiz } from "../components/coaching/LowTierQuiz";
import { CommunityProgrammingScreen } from "../components/community-programming/CommunityProgrammingScreen";
import {
  LowTierHomeScreen,
  type LowTierChecklistItem,
} from "../components/coaching/LowTierHomeScreen";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { BackToWorkoutsChip } from "../components/coaching/BackToWorkoutsChip";
import { F } from "../lib/fonts";
import {
  assignCommunityProgram,
  changeCommunityProgrammingSchedule,
  getCommunityProgrammingCurrent,
  logCoachingCardio,
  saveCommunityProgrammingIntake,
  updateClientNutritionTargets,
} from "../lib/api";
import {
  quizAnswersToCommunityIntake,
  resolveQuizPreview,
  type QuizAnswers,
} from "../lib/lowTierQuiz";
import {
  resolveHubEntitlements,
  resolvePlanEntitlement,
  resolvePresalePreview,
} from "../lib/coachHub";
import { formatCoachDisplayName } from "../lib/coachingCommunityDisplay";
import { useHubHeaderLayout, useTabBarScrollPadding } from "../lib/tabBarLayout";
import { FitFoModal } from "../lib/appInsets";
import { getTheme } from "../theme";
import type { CoachingProgramCardioSession } from "../types";
import type { CoachingTabScreenProps } from "./CoachingTabScreen";
import {
  COMMUNITY_WEEKDAYS,
  communityWeekdayLabel,
  type CommunityNextWorkoutResponse,
  type CommunityWeekday,
} from "../lib/communityProgramming";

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
 * It reuses the non-intake shell props from CoachingTabScreen. The detailed
 * $100 intake callbacks are intentionally excluded so they cannot leak into
 * this tier.
 */
type LowTierCoachingScreenProps = Omit<
  CoachingTabScreenProps,
  "onSubmitIntake" | "onIntakeUiFinished"
> & {
  onCommunityProgramReady?: () => void;
  onStartCommunityWorkout: (
    workout: CommunityNextWorkoutResponse,
  ) => void;
  pendingOpenProgramming?: boolean;
  onPendingOpenProgrammingHandled?: () => void;
};

export function LowTierCoachingScreen({
  me,
  accessToken,
  coachingLoading = false,
  onRefresh,
  onCompleteWorkout,
  onStartCoachingWorkout,
  onScheduleCoachingProgramWeek,
  weekScheduleAssignments,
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
  onCommunityProgramReady,
  onStartCommunityWorkout,
  pendingOpenProgramming = false,
  onPendingOpenProgrammingHandled,
}: LowTierCoachingScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const scrollPad = useTabBarScrollPadding();
  const hubHeaderLayout = useHubHeaderLayout();

  const [section, setSection] = useState<LowTierSection>("home");
  const [hubImmersive, setHubImmersive] = useState(false);
  const [cardioTimer, setCardioTimer] = useState<{
    session: CoachingProgramCardioSession;
    weekNumber: number;
  } | null>(null);
  const [cardioSaving, setCardioSaving] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [nutritionOpen, setNutritionOpen] = useState(false);
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  // Bumps after a daily check-in so the Profile weight card reloads its trend.
  const [weightRefresh, setWeightRefresh] = useState(0);
  const [communityChannel, setCommunityChannel] = useState<"general" | "ask">("general");
  const [communityProgramReady, setCommunityProgramReady] = useState(false);
  // Whether we've checked the backend for an existing program yet. Until then
  // we hold the first-run quiz behind a spinner so it never flashes for
  // members who already finished setup.
  const [intakeChecked, setIntakeChecked] = useState(false);
  // Once we've confirmed the member has a program (or they just finished the
  // quiz) we must never re-show the intake — a token refresh or a transient
  // failure re-running the check must not "randomly" pop the quiz back up.
  const programResolvedRef = useRef(false);
  // "Plan Your Week" — the days the member can train. `weekBaseline` mirrors the
  // program's current preferred days so we can detect unsaved edits.
  const [weekDays, setWeekDays] = useState<CommunityWeekday[]>([]);
  const [weekBaseline, setWeekBaseline] = useState<CommunityWeekday[]>([]);
  const [weekSaving, setWeekSaving] = useState(false);
  const [weekError, setWeekError] = useState<string | null>(null);

  const hubEntitlements = useMemo(() => resolveHubEntitlements(hub), [hub]);
  const communityCoachId = hubEntitlements[0]?.coach?.id ?? null;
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

  const refreshAllRef = useRef<() => void>(() => {});
  refreshAllRef.current = () => {
    onRefetchHub?.();
    onRefresh();
  };
  const refreshAll = useCallback(() => refreshAllRef.current(), []);

  // Order a set of weekdays by the canonical Mon→Sun sequence.
  const sortWeek = useCallback(
    (days: CommunityWeekday[]): CommunityWeekday[] =>
      [...days].sort(
        (a, b) => COMMUNITY_WEEKDAYS.indexOf(a) - COMMUNITY_WEEKDAYS.indexOf(b),
      ),
    [],
  );

  const seedWeek = useCallback(
    (days: CommunityWeekday[] | null | undefined) => {
      const sorted = sortWeek(days ?? []);
      setWeekDays(sorted);
      setWeekBaseline(sorted);
    },
    [sortWeek],
  );

  useEffect(() => {
    let cancelled = false;
    if (!accessToken) return;
    // Already know the member has a program — don't re-check or downgrade, which
    // is what caused the quiz to reappear on token refresh / transient errors.
    if (programResolvedRef.current) {
      setIntakeChecked(true);
      return;
    }
    (async () => {
      try {
        const current = await getCommunityProgrammingCurrent(accessToken);
        if (cancelled) return;
        // A member who already has an assigned program skips the quiz entirely.
        if (current.program) {
          programResolvedRef.current = true;
          setCommunityProgramReady(true);
          seedWeek(current.program.preferred_training_days);
        }
      } catch {
        // If we can't check, keep whatever we already knew (never force the quiz
        // on a member who has already completed it).
      } finally {
        if (!cancelled) setIntakeChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, seedWeek]);

  const handleCommunityProgramReady = useCallback(() => {
    setSection("programming");
    programResolvedRef.current = true;
    setCommunityProgramReady(true);
    onCommunityProgramReady?.();
  }, [onCommunityProgramReady]);

  useEffect(() => {
    if (!pendingOpenProgramming) return;
    setSection("programming");
    onPendingOpenProgrammingHandled?.();
  }, [onPendingOpenProgrammingHandled, pendingOpenProgramming]);

  const handleQuizSubmit = useCallback(
    async (answers: QuizAnswers) => {
      // Persist the intake + assign the matching program (Jacob → 6-day PPL,
      // Nuno → 4-day upper/lower, custom → the member's own days).
      await saveCommunityProgrammingIntake(
        accessToken,
        quizAnswersToCommunityIntake(answers),
      );
      const assigned = await assignCommunityProgram(accessToken);
      seedWeek(assigned.program?.preferred_training_days);
      // Set nutrition targets from the quiz so guidance is live immediately.
      // Best-effort: the program is already assigned even if this fails.
      try {
        const preview = resolveQuizPreview(answers, coachName ?? "Your coach");
        await updateClientNutritionTargets(accessToken, {
          calories: preview.targets.kcal,
          protein_g: preview.targets.protein,
          goal_tier:
            preview.targets.weeklyPct < 0
              ? "cut"
              : preview.targets.weeklyPct > 0
                ? "bulk"
                : "maintain",
        });
      } catch {
        // Non-fatal — targets can be set later in Nutrition.
      }
      handleCommunityProgramReady();
    },
    [accessToken, coachName, handleCommunityProgramReady, seedWeek],
  );

  const toggleWeekday = useCallback((day: CommunityWeekday) => {
    setWeekError(null);
    setWeekDays((current) => {
      if (current.includes(day)) {
        // Keep at least 2 training days so a valid split always exists.
        if (current.length <= 2) return current;
        return current.filter((d) => d !== day);
      }
      // Community splits top out at 6 days/week.
      if (current.length >= 6) return current;
      return [...current, day].sort(
        (a, b) => COMMUNITY_WEEKDAYS.indexOf(a) - COMMUNITY_WEEKDAYS.indexOf(b),
      );
    });
  }, []);

  const saveWeek = useCallback(async () => {
    setWeekSaving(true);
    setWeekError(null);
    try {
      const result = await changeCommunityProgrammingSchedule(accessToken, {
        training_days_per_week: weekDays.length,
        preferred_training_days: weekDays,
      });
      seedWeek(result.program?.preferred_training_days ?? weekDays);
      onRefresh();
    } catch (error) {
      setWeekError(
        error instanceof Error ? error.message : "Couldn't update your week. Try again.",
      );
    } finally {
      setWeekSaving(false);
    }
  }, [accessToken, weekDays, seedWeek, onRefresh]);

  const weekDirty = useMemo(
    () =>
      weekDays.length !== weekBaseline.length ||
      weekDays.some((d, i) => d !== weekBaseline[i]),
    [weekDays, weekBaseline],
  );

  const planWeek = useMemo(
    () =>
      communityProgramReady
        ? {
            days: COMMUNITY_WEEKDAYS.map((key) => ({
              key,
              label: communityWeekdayLabel(key).slice(0, 3),
              available: weekDays.includes(key),
            })),
            onToggleDay: (key: string) => toggleWeekday(key as CommunityWeekday),
            onSave: saveWeek,
            saving: weekSaving,
            dirty: weekDirty,
            error: weekError,
          }
        : null,
    [communityProgramReady, weekDays, toggleWeekday, saveWeek, weekSaving, weekDirty, weekError],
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

  // Live calls / join-meeting links are a higher-tier perk. Low-tier members
  // have no Calls surface, so swallow any "open live" deep link.
  useEffect(() => {
    if (!pendingOpenLive) return;
    onPendingOpenLiveHandled?.();
  }, [pendingOpenLive, onPendingOpenLiveHandled]);

  // Deep link: a pending chat opens Community on the matching channel.
  useEffect(() => {
    if (!pendingCoachingChat) return;
    setSection("community");
    if (pendingCoachingChat.kind === "ask") setCommunityChannel("ask");
    else if (pendingCoachingChat.kind === "general") setCommunityChannel("general");
    onPendingCoachingChatHandled?.();
  }, [pendingCoachingChat, onPendingCoachingChatHandled]);

  const handleFinishCardio = useCallback(
    async (args: CoachingCardioFinishArgs) => {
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

  const hubCoach = hubEntitlements[0]?.coach ?? null;
  const hubCommunityName = hub?.communities?.[0]?.name ?? null;
  const coachIsLive = hubEntitlements[0]?.live?.status === "live";
  const greetingFirstName = userDisplayName?.trim()
    ? userDisplayName.trim().split(/\s+/)[0]
    : null;

  const openAdhocCardio = useCallback(() => {
    setCardioTimer({
      session: {
        id: ADHOC_CARDIO_ID,
        weekday: (new Date().getDay() + 6) % 7,
        modality: "Treadmill",
        duration_min: 20,
        allow_client_modality: true,
      },
      weekNumber: me.current_week ?? 1,
    });
  }, [me.current_week]);

  const checklistItems: LowTierChecklistItem[] = useMemo(() => {
    const workoutSubtitle = "Built for you, updated every week";
    return [
      {
        key: "workout",
        title: "Workout",
        subtitle: workoutSubtitle,
        icon: "barbell-outline",
        accent: "#FF6F22",
        onPress: () => {
          setSection("programming");
        },
      },
      {
        key: "checkin",
        title: "Check-in",
        subtitle: "Log weight, steps and readiness daily",
        icon: "clipboard-outline",
        accent: "#5B8CFF",
        onPress: () => {
          setCheckinOpen(true);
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
  }, [openAdhocCardio]);

  const showBottomBar = !hubImmersive;

  const renderHome = () => (
    <LowTierHomeScreen
      greetingName={greetingFirstName}
      subtitle="Community programming"
      coachName={coachName}
      coachAvatarUrl={coachAvatarUrl}
      coach={hubCoach}
      communityName={hubCommunityName}
      coachIsLive={coachIsLive}
      items={checklistItems}
      planWeek={planWeek}
      themeMode={themeMode}
      onOpenProfile={() => setSection("profile")}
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
    if (!communityCoachId) {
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
      <LowTierCommunityScreen
        accessToken={accessToken}
        coachId={communityCoachId}
        coachName={coachName}
        userId={userId ?? ""}
        themeMode={themeMode}
        initialChannel={communityChannel}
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
        <WeightProgressCard
          accessToken={accessToken}
          themeMode={themeMode}
          refreshKey={weightRefresh}
          onPress={() => setProgressOpen(true)}
        />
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
    if (section === "programming") {
      return (
        <CommunityProgrammingScreen
          accessToken={accessToken}
          active={tabActive && section === "programming"}
          themeMode={themeMode}
          onStartWorkout={onStartCommunityWorkout}
        />
      );
    }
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
          onSectionChange={setSection}
          themeMode={themeMode}
        />
      ) : null}

      <FitFoModal
        visible={tabActive && !communityProgramReady}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          // This first-run intake is required before the low-tier hub unlocks.
        }}
      >
        <View
          style={[
            styles.container,
            { paddingTop: Math.max(hubHeaderLayout.headerPaddingTop - 6, 0) },
          ]}
        >
          {intakeChecked ? (
            <LowTierQuiz
              communityName={hubCommunityName}
              coachLabel={coachName || "Jacob & Nuno"}
              showStandardPrograms
              themeMode={themeMode}
              onSubmit={handleQuizSubmit}
            />
          ) : (
            <View style={styles.quizLoading}>
              <ActivityIndicator color={theme.colors.primary} size="large" />
            </View>
          )}
        </View>
      </FitFoModal>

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
            defaultMode="quick"
            gymFirst
            onBack={() => setCardioTimer(null)}
            onFinish={(args) => void handleFinishCardio(args)}
          />
        ) : null}
      </FitFoModal>

      <FitFoModal
        visible={checkinOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setCheckinOpen(false)}
      >
        {checkinOpen ? (
          <View style={styles.container}>
            <DailyCheckInScreen
              accessToken={accessToken}
              themeMode={themeMode}
              community
              onBack={() => setCheckinOpen(false)}
              onSubmitted={() => {
                setWeightRefresh((n) => n + 1);
                onRefresh();
              }}
            />
          </View>
        ) : null}
      </FitFoModal>

      <FitFoModal
        visible={progressOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setProgressOpen(false)}
      >
        {progressOpen ? (
          <View style={styles.container}>
            <LowTierProgressScreen
              accessToken={accessToken}
              themeMode={themeMode}
              onBack={() => setProgressOpen(false)}
            />
          </View>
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
              coachPhotoUrl={coachAvatarUrl}
              coachHandle={planCoach?.handle ?? me.coach?.handle ?? null}
              coachId={planCoach?.id ?? me.coach?.id ?? null}
              communityName={
                hub?.communities?.find((community) => community.coachId === planCoach?.id)
                  ?.name ??
                hub?.communities?.[0]?.name ??
                null
              }
              onBack={() => setNutritionOpen(false)}
            />
          </View>
        ) : null}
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

    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    quizLoading: { flex: 1, alignItems: "center", justifyContent: "center" },
    backToHubWrap: {
      paddingHorizontal: 16,
      paddingBottom: 8,
    },
    body: { flex: 1 },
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
