import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import WorkoutShareSticker from "../components/workout/WorkoutShareSticker";
import { shareStickerViewToInstagramStories } from "../lib/shareToInstagramStories";
import {
  buildWorkoutShareStats,
  type WorkoutShareStats,
} from "../lib/workoutShareStats";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, LiftLatestSetSnapshot } from "../types";

interface WorkoutCelebrationScreenProps {
  workout: CompletedWorkoutRecord;
  durationSec: number;
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  onDone: () => void;
  themeMode?: ThemeMode;
}

export function WorkoutCelebrationScreen({
  workout,
  durationSec,
  liftSnapshots = [],
  onDone,
  themeMode = "dark",
}: WorkoutCelebrationScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const stickerCaptureRef = useRef<View>(null);
  const [isSharing, setIsSharing] = useState(false);

  const stats: WorkoutShareStats = useMemo(
    () => buildWorkoutShareStats(workout, durationSec, liftSnapshots),
    [durationSec, liftSnapshots, workout],
  );

  useEffect(() => {
    posthog.capture("workout_celebration_viewed", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
    });
  }, [posthog, stats.hasPersonalRecord, stats.topLift, workout.id]);

  const handleShare = async () => {
    if (isSharing) {
      return;
    }

    setIsSharing(true);
    posthog.capture("workout_share_started", {
      workout_id: workout.id,
      has_top_lift: Boolean(stats.topLift),
      has_pr: stats.hasPersonalRecord,
    });

    const result = await shareStickerViewToInstagramStories(stickerCaptureRef);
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

        <View style={styles.statsGrid}>
          <CelebrationStat label="Time" value={stats.durationLabel} />
          {stats.volumeLabel ? (
            <CelebrationStat label="Volume" value={stats.volumeLabel} />
          ) : (
            <CelebrationStat label="Sets" value={stats.setsLabel} />
          )}
          <CelebrationStat
            label="Top lift"
            value={stats.topLift?.label ?? "—"}
            detail={stats.topLift?.exerciseName}
          />
        </View>

        {stats.hasPersonalRecord ? (
          <View style={styles.prBanner}>
            <Text style={styles.prBannerText}>New personal record this session</Text>
          </View>
        ) : null}

        <Text style={styles.shareHint}>
          Share a Strava-style stats sticker to Instagram Stories, then add your pump pic on top.
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share workout to Instagram Stories"
          disabled={isSharing}
          onPress={() => {
            void handleShare();
          }}
          style={({ pressed }) => [
            styles.shareButton,
            pressed ? styles.shareButtonPressed : null,
            isSharing ? styles.shareButtonDisabled : null,
          ]}
        >
          {isSharing ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Ionicons color="#fff" name="logo-instagram" size={20} />
              <Text style={styles.shareButtonText}>Share to Instagram</Text>
            </>
          )}
        </Pressable>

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
    </View>
  );
}

function CelebrationStat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <View style={celebrationStatStyles.cell}>
      <Text style={celebrationStatStyles.label}>{label}</Text>
      <Text style={celebrationStatStyles.value} numberOfLines={1}>
        {value}
      </Text>
      {detail ? (
        <Text style={celebrationStatStyles.detail} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const celebrationStatStyles = StyleSheet.create({
  cell: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  label: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.2,
    color: "#8A8078",
  },
  value: {
    fontFamily: F.black,
    fontSize: 18,
    letterSpacing: -0.4,
    color: "#FFF8F5",
  },
  detail: {
    fontFamily: F.medium,
    fontSize: 10,
    color: "#C4B8B2",
    maxWidth: 110,
    textAlign: "center",
  },
});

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
    statsGrid: {
      width: "100%",
      maxWidth: 360,
      flexDirection: "row",
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 16,
      paddingHorizontal: 10,
      marginTop: 4,
    },
    prBanner: {
      borderRadius: 12,
      backgroundColor: theme.colors.successSoft,
      borderWidth: 1,
      borderColor: "rgba(49, 196, 141, 0.35)",
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    prBannerText: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.success,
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
      position: "absolute",
      top: -2000,
      left: 0,
      opacity: 0,
    },
  });
