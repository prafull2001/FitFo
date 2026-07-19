import { useEffect, useMemo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { Ionicons } from "@expo/vector-icons";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useExerciseFormGuide } from "../../hooks/useExerciseFormGuide";
import {
  extractCoachingSegments,
  getExerciseFormGuideSteps,
} from "../../lib/exerciseFormCues";
import {
  trackFormGuideOpened,
  trackFormGuideOpenedDuringWorkout,
  trackFormVideoPlayed,
} from "../../lib/formGuideAnalytics";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const VIDEO_HEIGHT = Math.round(SCREEN_WIDTH * (9 / 16));

interface ExerciseFormGuideProps {
  /** Always available from workout data; shown as heading while data loads. */
  exerciseName: string;
  /** When provided, skips the name→id resolver and fetches directly. */
  exerciseId?: string;
  visible: boolean;
  onClose: () => void;
  themeMode?: ThemeMode;
  /** Pass the active workout id to fire form_guide_opened_during_workout. */
  workoutId?: string;
  /** Coach/program notes for this movement — used when catalog copy is sparse. */
  exerciseNotes?: string | null;
}

export function ExerciseFormGuide({
  exerciseName,
  exerciseId,
  visible,
  onClose,
  themeMode = "dark",
  workoutId,
  exerciseNotes = null,
}: ExerciseFormGuideProps) {
  const theme = getTheme(themeMode);
  const C = theme.colors;
  const insets = useScreenInsets();
  const { data, isLoading } = useExerciseFormGuide(exerciseName, exerciseId, visible);
  const noteSteps = useMemo(
    () =>
      extractCoachingSegments(exerciseNotes).map((text, index) => ({
        step: index + 1,
        text,
      })),
    [exerciseNotes],
  );
  const localSteps = useMemo(
    () => getExerciseFormGuideSteps(exerciseName),
    [exerciseName],
  );
  const stepInstructions = useMemo(() => {
    const apiSteps = data?.step_instructions ?? [];
    if (apiSteps.length > 0) {
      return apiSteps;
    }
    if (noteSteps.length > 0) {
      return noteSteps;
    }
    if (!isLoading && localSteps.length > 0) {
      return localSteps;
    }
    return [];
  }, [data?.step_instructions, isLoading, localSteps, noteSteps]);
  const hasWrittenGuide =
    (data?.benefits ?? []).length > 0 ||
    stepInstructions.length > 0 ||
    (data?.common_mistakes ?? []).length > 0 ||
    Boolean(data?.about?.trim());

  const player = useVideoPlayer(null, (p) => {
    p.loop = true;
    p.muted = true;
  });

  // Start / stop video based on visibility and data readiness
  useEffect(() => {
    let cancelled = false;

    const syncVideo = async () => {
      if (!visible) {
        try {
          player.pause();
          await player.replaceAsync(null);
        } catch {
          // Player may already be released while the modal unmounts.
        }
        return;
      }
      if (!data?.animation_url) {
        return;
      }
      try {
        await player.replaceAsync(data.animation_url);
        if (cancelled) {
          return;
        }
        player.play();
        trackFormVideoPlayed(exerciseName);
      } catch {
        // Ignore replace races when switching exercises quickly.
      }
    };

    void syncVideo();

    return () => {
      cancelled = true;
    };
  }, [visible, data?.animation_url, exerciseName, player]);

  // Fire analytics when the sheet opens
  useEffect(() => {
    if (!visible || !exerciseName.trim()) return;
    const source = workoutId ? "active_workout" : "preview";
    trackFormGuideOpened(exerciseName, source);
    if (workoutId) {
      trackFormGuideOpenedDuringWorkout(exerciseName, workoutId);
    }
  }, [visible, exerciseName, workoutId]);

  const styles = useMemo(() => createStyles(C), [C]);
  const bottomPad = Math.max(insets.bottom, 16);
  const sheetTopInset = insets.top + 20;
  const hasMedia = !isLoading && !!data?.animation_url;
  const hasPoster = !isLoading && !!data?.poster_url;
  const hasNoMedia = !isLoading && !data?.animation_url && !data?.poster_url;
  const stepSectionTitle =
    (data?.step_instructions ?? []).length > 0
      ? "How To Do It"
      : noteSteps.length > 0
        ? "Coach Notes"
        : stepInstructions.length > 1
          ? "How To Do It"
          : "Quick Form Cue";
  const showSimilarMovementNote =
    !isLoading &&
    data?.media_match_quality === "similar_movement" &&
    Boolean(data?.media_canonical_name?.trim());

  return (
    <FitFoModal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, { paddingTop: sheetTopInset }]}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />

        <View style={styles.sheet}>
          <View style={styles.mediaHeader}>
            <View style={styles.handle} />

            {/* Media area with close button overlaid */}
            <View style={styles.mediaWrapper}>
              {hasMedia ? (
                <VideoView
                  key={`${exerciseName}:${data!.animation_url}`}
                  player={player}
                  style={styles.mediaBox}
                  contentFit="contain"
                  nativeControls={false}
                />
              ) : null}
              {!hasMedia && hasPoster ? (
                <Image
                  key={`${exerciseName}:poster`}
                  source={{ uri: data!.poster_url! }}
                  style={styles.mediaBox}
                  contentFit="contain"
                />
              ) : null}
              {!hasMedia && !hasPoster ? (
                <View style={[styles.mediaBox, styles.mediaPlaceholder]} />
              ) : null}
              <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={8}>
                <View style={styles.closeBtnBg}>
                  <Ionicons name="close" size={18} color="#fff" />
                </View>
              </Pressable>
            </View>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: bottomPad },
            ]}
            showsVerticalScrollIndicator={false}
          >
            {/* Exercise name */}
            <Text style={styles.exerciseName}>{exerciseName}</Text>

            {showSimilarMovementNote ? (
              <Text style={styles.mediaMatchNote}>
                Demo shows {data!.media_canonical_name} — same movement pattern.
              </Text>
            ) : null}

            {isLoading ? (
              <View style={styles.loadingBlock}>
                <ActivityIndicator color={C.primary} size="small" />
                <Text style={styles.loadingText}>Loading form guide…</Text>
              </View>
            ) : null}

            {/* No media coming soon */}
            {hasNoMedia && !hasWrittenGuide ? (
              <View style={styles.comingSoon}>
                <Ionicons
                  name="videocam-off-outline"
                  size={28}
                  color={C.textMuted}
                />
                <Text style={styles.comingSoonText}>
                  Form guide coming soon
                </Text>
              </View>
            ) : null}

            {/* Benefits */}
            {(data?.benefits ?? []).length > 0 ? (
              <FormSection title="What You'll Gain" styles={styles}>
                <View style={styles.sectionCard}>
                  {data!.benefits.map((b, i) => (
                    <BulletRow
                      key={i}
                      isLast={i === data!.benefits.length - 1}
                      styles={styles}
                      text={b}
                    />
                  ))}
                </View>
              </FormSection>
            ) : null}

            {/* Step instructions */}
            {stepInstructions.length > 0 ? (
              <FormSection title={stepSectionTitle} styles={styles}>
                <View style={styles.sectionCard}>
                  {stepInstructions.map(({ step, text }, i) => (
                    <StepRow
                      key={step}
                      isLast={i === stepInstructions.length - 1}
                      step={step}
                      styles={styles}
                      text={text}
                    />
                  ))}
                </View>
              </FormSection>
            ) : null}

            {/* Common mistakes */}
            {(data?.common_mistakes ?? []).length > 0 ? (
              <FormSection title="What to Avoid" styles={styles}>
                <View style={styles.sectionCard}>
                  {data!.common_mistakes.map((m, i) => (
                    <BulletRow
                      key={i}
                      isLast={i === data!.common_mistakes.length - 1}
                      styles={styles}
                      text={m}
                      tone="warning"
                    />
                  ))}
                </View>
              </FormSection>
            ) : null}

            {/* About */}
            {data?.about ? (
              <FormSection title="About" styles={styles}>
                <View style={styles.sectionCard}>
                  <Text style={styles.aboutText}>{data.about}</Text>
                </View>
              </FormSection>
            ) : null}

            {!isLoading && !hasWrittenGuide && !hasNoMedia ? (
              <View style={styles.comingSoon}>
                <Ionicons
                  name="information-circle-outline"
                  size={28}
                  color={C.textMuted}
                />
                <Text style={styles.comingSoonText}>
                  Detailed form tips for this movement are on the way.
                </Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

function FormSection({
  title,
  children,
  styles,
}: {
  title: string;
  children: ReactNode;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function BulletRow({
  text,
  styles,
  isLast,
  tone = "default",
}: {
  text: string;
  styles: ReturnType<typeof createStyles>;
  isLast: boolean;
  tone?: "default" | "warning";
}) {
  return (
    <View style={[styles.bulletRow, !isLast && styles.rowDivider]}>
      <View
        style={[
          styles.bulletDot,
          tone === "warning" && styles.bulletDotWarning,
        ]}
      />
      <Text style={styles.bulletText}>{text}</Text>
    </View>
  );
}

function StepRow({
  step,
  text,
  styles,
  isLast,
}: {
  step: number;
  text: string;
  styles: ReturnType<typeof createStyles>;
  isLast: boolean;
}) {
  return (
    <View style={[styles.stepRow, !isLast && styles.rowDivider]}>
      <View style={styles.stepBadge}>
        <Text style={styles.stepBadgeText}>{step}</Text>
      </View>
      <Text style={styles.stepText}>{text}</Text>
    </View>
  );
}

function createStyles(C: ReturnType<typeof getTheme>["colors"]) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: C.overlay,
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: C.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: C.borderSoft,
      maxHeight: "88%",
      flex: 1,
      overflow: "hidden",
    },
    mediaHeader: {
      backgroundColor: "#FFFFFF",
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: "rgba(0,0,0,0.12)",
      marginTop: 8,
      marginBottom: 4,
    },
    mediaWrapper: {
      position: "relative",
      backgroundColor: "#FFFFFF",
    },
    closeBtn: {
      position: "absolute",
      top: 10,
      right: 10,
      zIndex: 10,
    },
    closeBtnBg: {
      backgroundColor: "rgba(0,0,0,0.45)",
      borderRadius: 16,
      padding: 5,
    },
    mediaBox: {
      width: SCREEN_WIDTH,
      height: VIDEO_HEIGHT,
      backgroundColor: "#FFFFFF",
    },
    mediaPlaceholder: {
      backgroundColor: "#FFFFFF",
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 20,
    },
    exerciseName: {
      color: C.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: F.bold,
      letterSpacing: -0.4,
      marginBottom: 20,
    },
    mediaMatchNote: {
      color: C.textSecondary,
      fontSize: 13,
      fontFamily: F.medium,
      lineHeight: 18,
      marginTop: -12,
      marginBottom: 16,
    },
    loadingBlock: {
      alignItems: "center",
      gap: 10,
      paddingBottom: 18,
    },
    loadingText: {
      color: C.textMuted,
      fontSize: 14,
      fontFamily: F.medium,
    },
    comingSoon: {
      alignItems: "center",
      paddingVertical: 32,
      gap: 10,
    },
    comingSoonText: {
      color: C.textMuted,
      fontSize: 15,
      fontFamily: F.regular,
    },
    section: {
      marginBottom: 22,
    },
    sectionTitle: {
      color: C.textMuted,
      fontSize: 11,
      fontFamily: F.semiBold,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      marginBottom: 10,
    },
    sectionCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: C.borderSoft,
      backgroundColor: C.surfaceMuted,
      overflow: "hidden",
    },
    rowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: C.borderSoft,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    bulletDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: C.primary,
      marginTop: 7,
      flexShrink: 0,
    },
    bulletDotWarning: {
      backgroundColor: C.warning,
    },
    bulletText: {
      flex: 1,
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
    },
    stepRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    stepBadge: {
      width: 28,
      height: 28,
      borderRadius: 10,
      backgroundColor: C.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    stepBadgeText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: C.primary,
    },
    stepText: {
      flex: 1,
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      paddingTop: 3,
    },
    aboutText: {
      color: C.textSecondary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
  });
}
