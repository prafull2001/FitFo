import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { StoryPhotoSourceModal } from "../components/workout/StoryPhotoSourceModal";
import WorkoutShareSticker from "../components/workout/WorkoutShareSticker";
import { shareStickerViewToInstagramStories, isInstagramStoriesShareAvailable } from "../lib/shareToInstagramStories";
import { APP_STORE_URL } from "../lib/storeUrls";
import {
  buildWorkoutProgressInsights,
  type WorkoutProgressInsightKind,
} from "../lib/workoutProgressInsights";
import {
  buildWorkoutShareStats,
  type WorkoutShareStats,
} from "../lib/workoutShareStats";
import { F } from "../lib/fonts";
import { formatStreakLabel, type NextSessionSummary } from "../lib/stats";
import { getTheme, type ThemeMode } from "../theme";
import type { NextSessionRecommendation } from "../lib/workoutSessionRecommendation";
import type {
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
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

interface WorkoutCelebrationScreenProps {
  workout: CompletedWorkoutRecord;
  durationSec: number;
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  nextSession?: NextSessionSummary | null;
  nextSessionRecommendation?: NextSessionRecommendation | null;
  onDone: () => void;
  onScheduleNext?: () => void;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  streakDays?: number;
  themeMode?: ThemeMode;
}

export function WorkoutCelebrationScreen({
  workout,
  durationSec,
  liftSnapshots = [],
  nextSession = null,
  nextSessionRecommendation = null,
  onDone,
  onScheduleNext,
  priorWorkouts = [],
  streakDays = 0,
  themeMode = "dark",
}: WorkoutCelebrationScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const stickerCaptureRef = useRef<View>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [photoSourceModalVisible, setPhotoSourceModalVisible] = useState(false);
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

  useEffect(() => {
    posthog.capture("workout_celebration_viewed", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
      has_next_session: Boolean(nextSession),
      progress_insight_count: progressInsights.length,
      streak_days: streakDays,
    });
  }, [
    nextSession,
    posthog,
    progressInsights.length,
    stats.hasPersonalRecord,
    stats.topLift,
    streakDays,
    workout.id,
  ]);

  const completeShare = async (backgroundImageUri: string) => {
    setIsSharing(true);

    posthog.capture("workout_share_started", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
      has_background_photo: true,
    });

    const result = await shareStickerViewToInstagramStories(
      stickerCaptureRef,
      backgroundImageUri,
    );
    setIsSharing(false);

    if (result.ok) {
      posthog.capture("workout_share_completed", {
        workout_id: workout.id,
        destination: "instagram_stories",
      });
      return;
    }

    posthog.capture("workout_share_failed", {
      workout_id: workout.id,
      reason: result.reason,
    });

    Alert.alert("Could not share", result.message);
  };

  const handleShare = () => {
    if (isSharing) {
      return;
    }
    setPhotoSourceModalVisible(true);
  };

  const handleScheduleNext = () => {
    posthog.capture("workout_celebration_schedule_next_tapped", {
      workout_id: workout.id,
      streak_days: streakDays,
    });
    onScheduleNext?.();
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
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

        <View style={styles.loopCard}>
          {streakDays > 0 ? (
            <View style={styles.streakRow}>
              <Ionicons color={theme.colors.primary} name="flame" size={18} />
              <Text style={styles.streakLabel}>{formatStreakLabel(streakDays)}</Text>
            </View>
          ) : null}

          {nextSession ? (
            <View style={styles.nextSessionBlock}>
              <Text style={styles.loopEyebrow}>NEXT SESSION</Text>
              <Text numberOfLines={2} style={styles.nextSessionTitle}>
                {nextSession.title}
              </Text>
              <Text style={styles.nextSessionWhen}>{nextSession.whenLabel}</Text>
            </View>
          ) : nextSessionRecommendation && onScheduleNext ? (
            <View style={styles.nextSessionBlock}>
              <Text style={styles.loopEyebrow}>UP NEXT</Text>
              <Text numberOfLines={1} style={styles.nextSessionTitle}>
                {nextSessionRecommendation.headline}
              </Text>
              <Text numberOfLines={1} style={styles.loopEmpty}>
                {nextSessionRecommendation.subtitle}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Schedule ${nextSessionRecommendation.title}`}
                onPress={handleScheduleNext}
                style={({ pressed }) => [
                  styles.scheduleNextButton,
                  pressed ? styles.scheduleNextButtonPressed : null,
                ]}
              >
                <Ionicons color="#fff" name="calendar-outline" size={18} />
                <Text numberOfLines={1} style={styles.scheduleNextButtonText}>
                  {nextSessionRecommendation.routinePreview
                    ? `Schedule ${nextSessionRecommendation.title}`
                    : "Pick your next session"}
                </Text>
              </Pressable>
            </View>
          ) : onScheduleNext ? (
            <View style={styles.nextSessionBlock}>
              <Text style={styles.loopEyebrow}>KEEP THE MOMENTUM</Text>
              <Text numberOfLines={1} style={styles.loopEmpty}>
                Pick your next lift while you&apos;re still warm.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pick your next session"
                onPress={handleScheduleNext}
                style={({ pressed }) => [
                  styles.scheduleNextButton,
                  pressed ? styles.scheduleNextButtonPressed : null,
                ]}
              >
                <Ionicons color="#fff" name="calendar-outline" size={18} />
                <Text style={styles.scheduleNextButtonText}>Pick your next session</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <Text style={styles.shareHint}>
          snap your pic, we&apos;ll add your stats on top. tag{" "}
          <Text style={styles.shareHintAccent}>@fitfo.app</Text>
          {" "}if you feel like it. might repost.
        </Text>

        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Get Fitfo on the App Store"
          onPress={() => {
            void Linking.openURL(APP_STORE_URL);
          }}
          style={({ pressed }) => [
            styles.storeLinkButton,
            pressed ? styles.storeLinkButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.primary} name="logo-apple" size={14} />
          <Text style={styles.storeLinkButtonText}>get fitfo</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share workout to Instagram Stories"
          disabled={isSharing || !instagramShareAvailable}
          onPress={() => {
            void handleShare();
          }}
          style={({ pressed }) => [
            styles.shareButton,
            pressed ? styles.shareButtonPressed : null,
            isSharing || !instagramShareAvailable ? styles.shareButtonDisabled : null,
          ]}
        >
          {isSharing ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Ionicons color="#fff" name="logo-instagram" size={20} />
              <Text style={styles.shareButtonText}>
                {instagramShareAvailable ? "Share to Instagram" : "Share (dev build only)"}
              </Text>
            </>
          )}
        </Pressable>

        {!instagramShareAvailable ? (
          <Text style={styles.shareUnavailableHint}>
            Instagram Stories sharing requires a native Fitfo build, not Expo Go.
          </Text>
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

      <View pointerEvents="none" style={styles.offscreenSticker}>
        <WorkoutShareSticker ref={stickerCaptureRef} stats={stats} />
      </View>

      <StoryPhotoSourceModal
        onClose={() => setPhotoSourceModalVisible(false)}
        onPhotoPicked={(uri) => {
          setPhotoSourceModalVisible(false);
          void completeShare(uri);
        }}
        themeMode={themeMode}
        visible={photoSourceModalVisible}
      />
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.background,
      zIndex: 40,
    },
    content: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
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
    streakRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    streakLabel: {
      fontFamily: F.bold,
      fontSize: 14,
      color: theme.colors.primary,
      letterSpacing: 0.2,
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
    shareHint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      textAlign: "center",
      maxWidth: 320,
      marginTop: 4,
    },
    shareHintAccent: {
      fontFamily: F.bold,
      color: theme.colors.primary,
    },
    storeLinkButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255, 111, 34, 0.35)",
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    storeLinkButtonPressed: {
      opacity: 0.8,
    },
    storeLinkButtonText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.primary,
      letterSpacing: 0.2,
    },
    shareButton: {
      width: "100%",
      maxWidth: 320,
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 8,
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
    doneButton: {
      paddingVertical: 12,
      paddingHorizontal: 18,
    },
    doneButtonPressed: {
      opacity: 0.75,
    },
    doneButtonText: {
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.textMuted,
    },
    offscreenSticker: {
      left: -4000,
      position: "absolute",
      top: 0,
    },
  });
