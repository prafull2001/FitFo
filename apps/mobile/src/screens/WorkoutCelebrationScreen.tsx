import {
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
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

import WorkoutShareSticker from "../components/workout/WorkoutShareSticker";
import { pickStoryBackgroundPhoto } from "../lib/pickStoryBackgroundPhoto";
import {
  isInstagramStoriesShareAvailable,
  shareStickerViewToInstagramStories,
} from "../lib/shareToInstagramStories";
import {
  buildWorkoutProgressInsights,
  type WorkoutProgressInsightKind,
} from "../lib/workoutProgressInsights";
import {
  buildWorkoutShareStats,
  getDefaultStickerStatKey,
  getStickerStatDisplay,
  getStickerStatOptions,
  type StickerStatKey,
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
  /** Opens the post composer to share this workout to the personal profile feed. */
  onShareToProfile?: () => void;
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
  onShareToProfile,
  onScheduleAgain,
  priorWorkouts = [],
  streakDays = 0,
  themeMode = "dark",
}: WorkoutCelebrationScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets.bottom);
  const stickerCaptureRef = useRef<View>(null);
  const [isSharing, setIsSharing] = useState(false);
  const instagramShareAvailable = isInstagramStoriesShareAvailable();

  const stats: WorkoutShareStats = useMemo(
    () => buildWorkoutShareStats(workout, durationSec, liftSnapshots),
    [durationSec, liftSnapshots, workout],
  );

  const [selectedStatKey, setSelectedStatKey] = useState<StickerStatKey>(
    () => getDefaultStickerStatKey(stats),
  );
  const stickerStatOptions = useMemo(() => getStickerStatOptions(stats), [stats]);
  const selectedStickerStat = useMemo(
    () => getStickerStatDisplay(stats, selectedStatKey),
    [stats, selectedStatKey],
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

  const handleShare = async () => {
    if (isSharing || !instagramShareAvailable) {
      return;
    }

    setIsSharing(true);

    const backgroundImageUri = await pickStoryBackgroundPhoto();
    if (!backgroundImageUri) {
      setIsSharing(false);
      return;
    }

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

        {instagramShareAvailable ? (
          <View style={styles.statPickerCard}>
            <Text style={styles.statPickerHeading}>WHAT TO SHARE</Text>
            <View style={styles.statPickerGrid}>
              {stickerStatOptions.map((opt) => (
                <Pressable
                  key={opt.key}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: opt.key === selectedStatKey, disabled: !opt.available }}
                  disabled={!opt.available}
                  onPress={() => setSelectedStatKey(opt.key)}
                  style={({ pressed }) => [
                    styles.statPickerCell,
                    opt.key === selectedStatKey && styles.statPickerCellSelected,
                    !opt.available && styles.statPickerCellDisabled,
                    pressed && opt.available && styles.statPickerCellPressed,
                  ]}
                >
                  <Text style={[styles.statPickerValue, !opt.available && styles.statPickerValueMuted]}>
                    {opt.available ? opt.value : "–"}
                  </Text>
                  <Text style={[styles.statPickerLabel, !opt.available && styles.statPickerLabelMuted]}>
                    {opt.label}
                  </Text>
                  {opt.key === selectedStatKey ? (
                    <Ionicons
                      name="checkmark-circle"
                      size={16}
                      color={theme.colors.primary}
                      style={styles.statPickerCheck}
                    />
                  ) : null}
                </Pressable>
              ))}
              {/* Heart rate — coming soon */}
              <View style={[styles.statPickerCell, styles.statPickerCellDisabled]}>
                <Text style={styles.statPickerValueMuted}>– bpm</Text>
                <Text style={styles.statPickerLabelMuted}>avg heart rate</Text>
                <View style={styles.comingSoonBadge}>
                  <Text style={styles.comingSoonText}>COMING SOON</Text>
                </View>
              </View>
            </View>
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
            isSharing || !instagramShareAvailable
              ? styles.shareButtonDisabled
              : null,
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

        {onShareToProfile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share to your profile"
            onPress={() => {
              posthog.capture("workout_post_compose_opened", {
                workout_id: workout.id,
                streak_days: streakDays,
              });
              onShareToProfile();
            }}
            style={({ pressed }) => [
              styles.profileShareButton,
              pressed ? styles.profileShareButtonPressed : null,
            ]}
          >
            <Ionicons color={theme.colors.primary} name="create-outline" size={19} />
            <Text style={styles.profileShareButtonText}>Post to your profile</Text>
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

      <View pointerEvents="none" style={styles.offscreenSticker}>
        <WorkoutShareSticker
          ref={stickerCaptureRef}
          stats={stats}
          stickerStat={selectedStickerStat}
        />
      </View>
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
    profileShareButton: {
      width: "100%",
      maxWidth: 360,
      minHeight: 48,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 18,
    },
    profileShareButtonPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.99 }],
    },
    profileShareButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.primary,
      letterSpacing: 0.2,
    },
    statPickerCard: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 12,
    },
    statPickerHeading: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    statPickerGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    statPickerCell: {
      width: "47%",
      flexGrow: 1,
      minHeight: 64,
      borderRadius: 12,
      backgroundColor: theme.colors.background,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 10,
      paddingVertical: 10,
      gap: 2,
      justifyContent: "center",
    },
    statPickerCellSelected: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.mode === "dark"
        ? "rgba(255, 111, 34, 0.10)"
        : "rgba(255, 111, 34, 0.07)",
    },
    statPickerCellDisabled: {
      opacity: 0.45,
    },
    statPickerCellPressed: {
      opacity: 0.75,
    },
    statPickerValue: {
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
    statPickerValueMuted: {
      color: theme.colors.textMuted,
    },
    statPickerLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textSecondary,
    },
    statPickerLabelMuted: {
      color: theme.colors.textMuted,
    },
    statPickerCheck: {
      position: "absolute",
      top: 8,
      right: 8,
    },
    comingSoonBadge: {
      marginTop: 4,
      alignSelf: "flex-start",
      backgroundColor: theme.colors.surfaceStrong,
      borderRadius: 4,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    comingSoonText: {
      fontFamily: F.bold,
      fontSize: 8,
      letterSpacing: 0.8,
      color: theme.colors.textMuted,
    },
    offscreenSticker: {
      position: "absolute",
      left: -5000,
      top: 0,
    },
  });
