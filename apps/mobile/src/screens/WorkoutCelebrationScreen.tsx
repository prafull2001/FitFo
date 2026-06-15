import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { StoryPhotoSourceModal } from "../components/workout/StoryPhotoSourceModal";
import WorkoutStoryShareCanvas, {
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../components/workout/WorkoutStoryShareCanvas";
import { shareStoryToInstagramStories, isInstagramStoriesShareAvailable } from "../lib/shareToInstagramStories";
import {
  buildWorkoutProgressInsights,
  type WorkoutProgressInsightKind,
} from "../lib/workoutProgressInsights";
import {
  buildWorkoutShareStats,
  type WorkoutShareStats,
} from "../lib/workoutShareStats";
import { F } from "../lib/fonts";
import { type NextSessionSummary } from "../lib/stats";
import { getTheme, type ThemeMode } from "../theme";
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
  onDone: () => void;
  onScheduleAgain?: () => void;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  streakDays?: number;
  themeMode?: ThemeMode;
}

export function WorkoutCelebrationScreen({
  workout,
  durationSec,
  liftSnapshots = [],
  nextSession = null,
  onDone,
  onScheduleAgain,
  priorWorkouts = [],
  streakDays = 0,
  themeMode = "dark",
}: WorkoutCelebrationScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets.bottom);
  const storyCaptureRef = useRef<View>(null);
  const storyCaptureReadyRef = useRef<(() => void) | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [shareBackgroundUri, setShareBackgroundUri] = useState<string | null>(null);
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
    if (!shareBackgroundUri) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        storyCaptureReadyRef.current?.();
        storyCaptureReadyRef.current = null;
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [shareBackgroundUri]);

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

    try {
      await Image.prefetch(backgroundImageUri);
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          storyCaptureReadyRef.current = null;
          reject(new Error("story_capture_timeout"));
        }, 5000);
        storyCaptureReadyRef.current = () => {
          clearTimeout(timeout);
          resolve();
        };
        setShareBackgroundUri(backgroundImageUri);
      });

      const result = await shareStoryToInstagramStories(storyCaptureRef);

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
    } catch {
      Alert.alert("Could not share", "Could not prepare your story image. Try again.");
    } finally {
      setShareBackgroundUri(null);
      setIsSharing(false);
    }
  };

  const handleShare = () => {
    if (isSharing) {
      return;
    }
    setPhotoSourceModalVisible(true);
  };

  const handleScheduleAgain = () => {
    posthog.capture("workout_celebration_schedule_again_tapped", {
      workout_id: workout.id,
      streak_days: streakDays,
    });
    onScheduleAgain?.();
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

        {(nextSession || onScheduleAgain) ? (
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
          snap your pic, we&apos;ll add your stats on top. tag{" "}
          <Text style={styles.shareHintAccent}>@fitfo.app</Text>
          {" "}if you feel like it. might repost.
        </Text>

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

      <View pointerEvents="none" style={styles.offscreenStory}>
        {shareBackgroundUri ? (
          <WorkoutStoryShareCanvas
            ref={storyCaptureRef}
            backgroundUri={shareBackgroundUri}
            stats={stats}
          />
        ) : null}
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

const createStyles = (theme: ReturnType<typeof getTheme>, bottomInset: number) =>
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
      justifyContent: "center",
      paddingHorizontal: 24,
      paddingTop: 24,
      paddingBottom: 16,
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
    shareSheet: {
      width: "100%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.surfaceMuted,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 24,
      paddingTop: 20,
      paddingBottom: bottomInset > 0 ? bottomInset + 12 : 16,
      marginBottom: bottomInset > 0 ? -bottomInset : 0,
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
    offscreenStory: {
      left: -5000,
      position: "absolute",
      top: 0,
      width: STORY_LAYOUT_WIDTH,
      height: STORY_LAYOUT_HEIGHT,
    },
  });
