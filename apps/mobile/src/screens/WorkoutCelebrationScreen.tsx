import {
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WorkoutStatsCarousel } from "../components/workout/WorkoutStatsCarousel";
import { FitFoScoreBreakdownSheet } from "../components/workout/FitFoScoreBreakdownSheet";
import { PersonalizedRecoveryTipsSheet } from "../components/workout/PersonalizedRecoveryTipsSheet";
import {
  ShareCustomizerModal,
  type ShareCustomizerSelection,
  shareSelectedWorkoutCard,
} from "../components/workout/ShareCustomizerModal";
import WorkoutShareCard from "../components/workout/WorkoutShareCard";
import { buildDailyShareText } from "../lib/dailyShareCard";
import { shareDailyCard } from "../lib/workoutShareActions";
import { getDefaultVisibleFields } from "../lib/workoutShareTemplates";
import { useEntitlements } from "../context/EntitlementsContext";
import {
  isInstagramStoriesShareAvailable,
} from "../lib/shareToInstagramStories";
import {
  buildWeeklyProgressInsights,
  buildWorkoutProgressInsights,
  type WeeklyProgressInsightKind,
  type WorkoutProgressInsightKind,
} from "../lib/workoutProgressInsights";
import {
  buildWorkoutShareStats,
  type WorkoutShareStats,
} from "../lib/workoutShareStats";
import { F } from "../lib/fonts";
import { resolveFitFoWorkoutScoreFromRecord } from "../lib/fitfoWorkoutScore";
import { type NextWorkoutOffer } from "../lib/firstWorkoutFlow";
import { type NextSessionSummary } from "../lib/stats";
import {
  buildPersonalizedRecoveryPlan,
  buildPostWorkoutRecoveryPlan,
} from "../lib/workoutRecoveryTips";
import type { AppleHealthWorkoutSyncResult } from "../lib/appleHealthService";
import {
  energySummaryFromStoredCalories,
  type WorkoutEnergySummary,
} from "../lib/workoutEnergyEstimate";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
  UserProfile,
} from "../types";

function progressInsightIcon(kind: WorkoutProgressInsightKind): keyof typeof Ionicons.glyphMap {
  switch (kind) {
    case "sets_completed":
      return "checkmark-circle";
    case "volume_vs_previous":
      return "trending-up";
    case "rep_pr":
      return "ribbon";
    case "weight_pr":
      return "medal-outline";
    default:
      return "sparkles";
  }
}

function weeklyProgressInsightIcon(
  kind: WeeklyProgressInsightKind,
): keyof typeof Ionicons.glyphMap {
  switch (kind) {
    case "workout_count":
      return "calendar-outline";
    case "volume_vs_last_week":
      return "trending-up";
    case "streak":
      return "flame-outline";
    default:
      return "sparkles";
  }
}

interface WorkoutCelebrationScreenProps {
  workout: CompletedWorkoutRecord;
  durationSec: number;
  energySummary?: WorkoutEnergySummary | null;
  appleHealthSync?: AppleHealthWorkoutSyncResult | null;
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  nextSession?: NextSessionSummary | null;
  nextWorkoutOffer?: NextWorkoutOffer | null;
  onDone: () => void;
  onOpenRecovery?: () => void;
  onScheduleAgain?: () => void;
  onScheduleNextWorkout?: () => void;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  profile?: UserProfile | null;
  streakDays?: number;
  themeMode?: ThemeMode;
  username?: string | null;
}

export function WorkoutCelebrationScreen({
  workout,
  durationSec,
  energySummary = null,
  appleHealthSync = null,
  liftSnapshots = [],
  nextSession = null,
  nextWorkoutOffer = null,
  onDone,
  onOpenRecovery,
  onScheduleAgain,
  onScheduleNextWorkout,
  priorWorkouts = [],
  profile = null,
  streakDays = 0,
  themeMode = "dark",
  username = null,
}: WorkoutCelebrationScreenProps) {
  const posthog = usePostHog();
  const { isPro, promptUpgrade } = useEntitlements();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets);
  const [isSharing, setIsSharing] = useState(false);
  const [isQuickSharing, setIsQuickSharing] = useState(false);
  const [isShareCustomizerVisible, setIsShareCustomizerVisible] = useState(false);
  const quickCardRef = useRef<View | null>(null);
  const [isScoreBreakdownVisible, setIsScoreBreakdownVisible] = useState(false);
  const [isPersonalizedRecoveryVisible, setIsPersonalizedRecoveryVisible] = useState(false);
  const instagramShareAvailable = isInstagramStoriesShareAvailable();

  const stats: WorkoutShareStats = useMemo(
    () => buildWorkoutShareStats(workout, durationSec, liftSnapshots),
    [durationSec, liftSnapshots, workout],
  );

  const progressInsights = useMemo(
    () =>
      buildWorkoutProgressInsights({
        workout,
        priorWorkouts,
        liftSnapshots,
      }),
    [liftSnapshots, priorWorkouts, workout],
  );

  const weeklyProgressInsights = useMemo(
    () =>
      buildWeeklyProgressInsights({
        allWorkouts: [workout, ...priorWorkouts],
        streakDays,
      }),
    [priorWorkouts, streakDays, workout],
  );

  const fitfoScore = useMemo(
    () =>
      resolveFitFoWorkoutScoreFromRecord(
        workout,
        priorWorkouts,
        liftSnapshots,
        durationSec,
        profile,
      ),
    [durationSec, liftSnapshots, priorWorkouts, profile, workout],
  );

  const recoveryPlan = useMemo(
    () => buildPostWorkoutRecoveryPlan(workout, durationSec),
    [durationSec, workout],
  );

  const personalizedRecoveryPlan = useMemo(
    () =>
      buildPersonalizedRecoveryPlan({
        profile,
        completedWorkouts: [workout, ...priorWorkouts],
        latestWorkout: workout,
        latestDurationSec: durationSec,
      }),
    [durationSec, priorWorkouts, profile, workout],
  );

  const resolvedEnergySummary = useMemo(
    () => energySummary ?? energySummaryFromStoredCalories(workout.calories),
    [energySummary, workout.calories],
  );

  useEffect(() => {
    posthog.capture("workout_celebration_viewed", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
      has_next_session: Boolean(nextSession),
      has_next_workout_offer: Boolean(nextWorkoutOffer),
      progress_insight_count: progressInsights.length,
      weekly_progress_insight_count: weeklyProgressInsights.length,
      streak_days: streakDays,
    });
  }, [
    nextSession,
    nextWorkoutOffer,
    posthog,
    progressInsights.length,
    weeklyProgressInsights.length,
    stats.hasPersonalRecord,
    stats.topLift,
    streakDays,
    workout.id,
  ]);

  const handleShare = async (
    captureRef: RefObject<View | null>,
    selection: ShareCustomizerSelection,
  ) => {
    if (isSharing || !instagramShareAvailable) {
      return;
    }

    setIsSharing(true);

    posthog.capture("workout_share_started", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
      template_id: selection.templateId,
      selected_metrics: selection.visibleFields,
      has_highlighted_set: Boolean(selection.highlightedSetId),
      is_pro: isPro,
    });

    const result = await shareSelectedWorkoutCard(captureRef);
    setIsSharing(false);

    if (result.ok) {
      setIsShareCustomizerVisible(false);
      posthog.capture("workout_share_completed", {
        workout_id: workout.id,
        destination: "instagram_stories",
        template_id: selection.templateId,
        selected_metrics: selection.visibleFields,
        has_highlighted_set: Boolean(selection.highlightedSetId),
      });
      return;
    }

    posthog.capture("workout_share_failed", {
      workout_id: workout.id,
      reason: "share_failed",
    });

    Alert.alert("Could not share", result.message);
  };

  // One-tap daily share (the Wordle-grid moment): pre-rendered card, straight
  // to the system share sheet — zero writing, zero template picking.
  const handleQuickShare = async () => {
    if (isQuickSharing || isSharing) {
      return;
    }
    setIsQuickSharing(true);
    posthog.capture("workout_share_started", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
      template_id: "daily-card",
      destination: "system_share",
      is_pro: isPro,
    });

    const message = buildDailyShareText(stats, { streakDays });
    const result = await shareDailyCard(quickCardRef, message);
    setIsQuickSharing(false);

    if (result.ok) {
      posthog.capture("workout_share_completed", {
        workout_id: workout.id,
        destination: "system_share",
        template_id: "daily-card",
      });
      return;
    }
    posthog.capture("workout_share_failed", {
      workout_id: workout.id,
      reason: "system_share_failed",
    });
    Alert.alert("Could not share", result.message);
  };

  const handleScheduleAgain = () => {
    posthog.capture("workout_celebration_schedule_again_tapped", {
      workout_id: workout.id,
      streak_days: streakDays,
    });
    onScheduleAgain?.();
  };

  const handleScheduleNextWorkout = () => {
    posthog.capture("workout_celebration_schedule_next_tapped", {
      workout_id: workout.id,
      next_workout_title: nextWorkoutOffer?.title ?? null,
      streak_days: streakDays,
    });
    onScheduleNextWorkout?.();
  };

  return (
    <View style={styles.container}>
      <ScrollView
        bounces={false}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <View style={styles.checkShell}>
          <Ionicons color={theme.colors.surface} name="checkmark" size={48} />
        </View>

        <Text style={styles.eyebrow}>WORKOUT SAVED</Text>
        <Text style={styles.title} numberOfLines={2}>
          {stats.title}
        </Text>

        <View style={styles.heroStatsCard}>
          {stats.volumeLabel ? (
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatEyebrow}>TOTAL VOLUME</Text>
              <Text style={styles.heroStatValue}>{stats.volumeLabel}</Text>
              <Text style={styles.heroStatSubtext}>lifted this session</Text>
            </View>
          ) : null}

          {stats.volumeLabel && stats.topLift ? (
            <View style={styles.heroStatDivider} />
          ) : null}

          {stats.topLift ? (
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatEyebrow}>TOP LIFT</Text>
              <Text style={styles.heroStatValue}>{stats.topLift.label}</Text>
              <Text style={styles.heroStatDetail} numberOfLines={1}>
                {stats.topLift.exerciseName}
              </Text>
            </View>
          ) : null}

          {!stats.volumeLabel && !stats.topLift ? (
            <View style={styles.heroStatBlock}>
              <Text style={styles.heroStatEyebrow}>SETS</Text>
              <Text style={styles.heroStatValue}>{stats.setsLabel}</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.sessionMeta}>
          {stats.durationLabel} session
          {stats.volumeLabel || stats.topLift ? ` · ${stats.setsLabel}` : null}
        </Text>

        <WorkoutStatsCarousel
          appleHealthSync={appleHealthSync}
          energySummary={resolvedEnergySummary}
          fitfoScore={fitfoScore}
          isPro={isPro}
          onOpenBreakdown={() => setIsScoreBreakdownVisible(true)}
          onOpenRecovery={onOpenRecovery}
          onPromptUpgrade={() => promptUpgrade("workout_score")}
          onSeePersonalizedTips={() => setIsPersonalizedRecoveryVisible(true)}
          recoveryPlan={recoveryPlan}
          selfGrade={workout.difficulty}
          showPersonalizedTipsLock={!isPro}
          themeMode={themeMode}
        />

        {weeklyProgressInsights.length > 0 ? (
          <View style={styles.progressCard}>
            <Text style={styles.progressEyebrow}>SINCE LAST WEEK</Text>
            {weeklyProgressInsights.map((insight) => (
              <View key={insight.kind} style={styles.progressRow}>
                <Ionicons
                  color={theme.colors.primary}
                  name={weeklyProgressInsightIcon(insight.kind)}
                  size={18}
                />
                <Text style={styles.progressText}>{insight.message}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {progressInsights.length > 0 ? (
          <View style={styles.progressCard}>
            <Text style={styles.progressEyebrow}>TODAY&apos;S PROGRESS</Text>
            {progressInsights.map((insight) => (
              <View key={insight.kind} style={styles.progressRow}>
                <Ionicons
                  color={theme.colors.primary}
                  name={progressInsightIcon(insight.kind)}
                  size={18}
                />
                <Text style={styles.progressText}>{insight.message}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {nextWorkoutOffer && onScheduleNextWorkout ? (
          <View style={styles.loopCard}>
            <View style={styles.nextSessionBlock}>
              <Text style={styles.loopEyebrow}>UP NEXT</Text>
              <Text numberOfLines={2} style={styles.nextSessionTitle}>
                {nextWorkoutOffer.title}
              </Text>
              <Text numberOfLines={2} style={styles.loopEmpty}>
                {nextWorkoutOffer.subtitle}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Schedule ${nextWorkoutOffer.title}`}
                onPress={handleScheduleNextWorkout}
                style={({ pressed }) => [
                  styles.scheduleNextButton,
                  pressed ? styles.scheduleNextButtonPressed : null,
                ]}
              >
                <Ionicons color="#fff" name="calendar-outline" size={18} />
                <Text numberOfLines={1} style={styles.scheduleNextButtonText}>
                  Schedule this workout
                </Text>
              </Pressable>
            </View>
            {nextSession ? (
              <Text style={styles.scheduledHint}>
                Scheduled: {nextSession.title} · {nextSession.whenLabel}
              </Text>
            ) : null}
          </View>
        ) : (nextSession || onScheduleAgain) ? (
          <View style={styles.loopCard}>
            {nextSession ? (
              <View style={styles.nextSessionBlock}>
                <Text style={styles.loopEyebrow}>NEXT SESSION</Text>
                <Text numberOfLines={2} style={styles.nextSessionTitle}>
                  {nextSession.title}
                </Text>
                <Text style={styles.nextSessionWhen}>{nextSession.whenLabel}</Text>
              </View>
            ) : onScheduleAgain ? (
              <View style={styles.nextSessionBlock}>
                <Text style={styles.loopEyebrow}>SCHEDULE AGAIN</Text>
                <Text numberOfLines={2} style={styles.nextSessionTitle}>
                  {stats.title}
                </Text>
                <Text numberOfLines={1} style={styles.loopEmpty}>
                  Put it back on your calendar.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Schedule ${stats.title} again`}
                  onPress={handleScheduleAgain}
                  style={({ pressed }) => [
                    styles.scheduleNextButton,
                    pressed ? styles.scheduleNextButtonPressed : null,
                  ]}
                >
                  <Ionicons color="#fff" name="calendar-outline" size={18} />
                  <Text numberOfLines={1} style={styles.scheduleNextButtonText}>
                    Schedule again
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

      </ScrollView>

      <View style={styles.shareSheet}>
        <Text style={styles.shareHint}>
          one tap sends today&apos;s card to any chat. tag{" "}
          <Text style={styles.shareHintAccent}>@fitfo.app</Text>
          {" "}if you feel like it.
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share today's card"
          disabled={isQuickSharing}
          onPress={() => void handleQuickShare()}
          style={({ pressed }) => [
            styles.shareButton,
            pressed ? styles.shareButtonPressed : null,
            isQuickSharing ? styles.shareButtonDisabled : null,
          ]}
        >
          {isQuickSharing ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Ionicons color="#fff" name="share-outline" size={20} />
              <Text style={styles.shareButtonText}>Share today&apos;s card</Text>
            </>
          )}
        </Pressable>

        {instagramShareAvailable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Customize for Instagram Stories"
            disabled={isSharing}
            onPress={() => {
              setIsShareCustomizerVisible(true);
            }}
            style={({ pressed }) => [
              styles.customizeButton,
              pressed ? styles.shareButtonPressed : null,
            ]}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="color-wand-outline"
              size={17}
            />
            <Text style={styles.customizeButtonText}>Customize for Stories</Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Done"
          onPress={onDone}
          style={({ pressed }) => [styles.doneButton, pressed ? styles.doneButtonPressed : null]}
        >
          <Text style={styles.doneButtonText}>Done</Text>
        </Pressable>
      </View>

      {/* Offscreen render feeding the one-tap capture (same pattern as
          ShareCustomizerModal's offscreenCapture). */}
      <View pointerEvents="none" style={styles.offscreenQuickCard}>
        <WorkoutShareCard
          ref={quickCardRef}
          exercises={workout.exercises}
          stats={stats}
          templateId="classic-stats"
          username={username}
          visibleFields={getDefaultVisibleFields("classic-stats")}
        />
      </View>

      <ShareCustomizerModal
        exercises={workout.exercises}
        isPro={isPro}
        isSharing={isSharing}
        onClose={() => {
          if (!isSharing) {
            setIsShareCustomizerVisible(false);
          }
        }}
        onPromptUpgrade={() => promptUpgrade("workout_share")}
        onShare={handleShare}
        stats={stats}
        username={username}
        visible={isShareCustomizerVisible}
      />

      <FitFoScoreBreakdownSheet
        onClose={() => setIsScoreBreakdownVisible(false)}
        score={fitfoScore}
        themeMode={themeMode}
        visible={isScoreBreakdownVisible}
      />

      <PersonalizedRecoveryTipsSheet
        isPro={isPro}
        onClose={() => setIsPersonalizedRecoveryVisible(false)}
        onPromptUpgrade={() => promptUpgrade("recovery_tips")}
        plan={personalizedRecoveryPlan}
        themeMode={themeMode}
        visible={isPersonalizedRecoveryVisible}
      />
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, insets: { top: number; bottom: number }) =>
  StyleSheet.create({
    container: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.background,
      zIndex: 40,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      flexGrow: 1,
      alignItems: "center",
      paddingHorizontal: 24,
      paddingTop: insets.top + 16,
      paddingBottom: 24,
      gap: 14,
    },
    checkShell: {
      width: 96,
      height: 96,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      marginBottom: 4,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.6,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.display,
      fontSize: 28,
      lineHeight: 32,
      letterSpacing: -0.5,
      color: theme.colors.textPrimary,
      textAlign: "center",
      maxWidth: 320,
    },
    heroStatsCard: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 20,
      paddingHorizontal: 18,
      marginTop: 4,
      gap: 16,
      alignItems: "center",
    },
    heroStatBlock: {
      width: "100%",
      alignItems: "center",
      gap: 4,
    },
    heroStatEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.primary,
    },
    heroStatValue: {
      fontFamily: F.black,
      fontSize: 34,
      lineHeight: 38,
      letterSpacing: -0.8,
      color: theme.colors.textPrimary,
      textAlign: "center",
    },
    heroStatSubtext: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.textMuted,
    },
    heroStatDetail: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
      maxWidth: 300,
      textAlign: "center",
    },
    heroStatDivider: {
      width: "100%",
      height: 1,
      backgroundColor: theme.colors.borderSoft,
    },
    sessionMeta: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.textMuted,
      letterSpacing: 0.2,
    },
    progressCard: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 10,
    },
    progressEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    progressRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    progressText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textPrimary,
    },
    loopCard: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 10,
      alignItems: "center",
    },
    nextSessionBlock: {
      width: "100%",
      alignItems: "center",
      gap: 4,
    },
    loopEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.textMuted,
    },
    nextSessionTitle: {
      fontFamily: F.bold,
      fontSize: 16,
      lineHeight: 20,
      color: theme.colors.textPrimary,
      textAlign: "center",
      maxWidth: 300,
    },
    nextSessionWhen: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.primary,
      textAlign: "center",
    },
    loopEmpty: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      textAlign: "center",
      maxWidth: 320,
    },
    scheduleNextButton: {
      marginTop: 4,
      width: "100%",
      minHeight: 46,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 16,
    },
    scheduleNextButtonPressed: {
      opacity: 0.9,
    },
    scheduleNextButtonText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: "#fff",
      letterSpacing: 0.2,
    },
    scheduledHint: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textMuted,
      textAlign: "center",
      maxWidth: 320,
    },
    shareSheet: {
      width: "100%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.surfaceMuted,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 24,
      paddingTop: 20,
      paddingBottom: insets.bottom > 0 ? insets.bottom + 20 : 32,
      marginBottom: insets.bottom > 0 ? -insets.bottom : 0,
      gap: 12,
      alignItems: "center",
      shadowColor: "#000",
      shadowOpacity: 0.22,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: -4 },
      elevation: 12,
    },
    shareHint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      textAlign: "center",
      maxWidth: 320,
    },
    shareHintAccent: {
      fontFamily: F.bold,
      color: theme.colors.primary,
    },
    shareButton: {
      width: "100%",
      maxWidth: 360,
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    shareButtonPressed: {
      opacity: 0.9,
    },
    shareButtonDisabled: {
      opacity: 0.7,
    },
    shareButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: "#fff",
      letterSpacing: 0.2,
    },
    shareUnavailableHint: {
      fontFamily: F.regular,
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.textMuted,
      textAlign: "center",
      maxWidth: 300,
    },
    customizeButton: {
      width: "100%",
      maxWidth: 360,
      minHeight: 42,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
    },
    customizeButtonText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textSecondary,
      letterSpacing: 0.2,
    },
    offscreenQuickCard: {
      position: "absolute",
      left: -5000,
      top: 0,
    },
    doneButton: {
      width: "100%",
      maxWidth: 360,
      minHeight: 48,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    doneButtonPressed: {
      opacity: 0.85,
      backgroundColor: theme.colors.background,
    },
    doneButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
      letterSpacing: 0.2,
    },
  });
