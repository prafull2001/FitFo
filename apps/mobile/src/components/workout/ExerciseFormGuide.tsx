import { useEffect, useMemo, type ReactNode } from "react";
import {
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useExerciseFormGuide } from "../../hooks/useExerciseFormGuide";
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
}

export function ExerciseFormGuide({
  exerciseName,
  exerciseId,
  visible,
  onClose,
  themeMode = "dark",
  workoutId,
}: ExerciseFormGuideProps) {
  const theme = getTheme(themeMode);
  const C = theme.colors;
  const insets = useSafeAreaInsets();
  const { data, isLoading } = useExerciseFormGuide(exerciseName, exerciseId);

  const player = useVideoPlayer(null, (p) => {
    p.loop = true;
    p.muted = true;
  });

  // Start / stop video based on visibility and data readiness
  useEffect(() => {
    if (visible && data?.animation_url) {
      player.replace(data.animation_url);
      player.play();
      trackFormVideoPlayed(exerciseName);
    } else if (!visible) {
      player.pause();
    }
  }, [visible, data?.animation_url, player]);

  // Fire analytics when the sheet opens
  useEffect(() => {
    if (!visible) return;
    const source = workoutId ? "active_workout" : "preview";
    trackFormGuideOpened(exerciseName, source);
    if (workoutId) {
      trackFormGuideOpenedDuringWorkout(exerciseName, workoutId);
    }
  }, [visible, exerciseName, workoutId]);

  const styles = useMemo(() => createStyles(C), [C]);
  const bottomPad = Math.max(insets.bottom, 16);
  const isExactOrMissing =
    !data ||
    data.media_match_quality === "exact" ||
    data.media_match_quality === null;
  const hasMedia = !isLoading && !!data?.animation_url;
  const hasPoster = !isLoading && !!data?.poster_url;
  const hasNoMedia = !isLoading && !data?.animation_url && !data?.poster_url;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />

        <View style={styles.sheet}>
          <View style={styles.handle} />

          {/* Media area with close button overlaid */}
          <View style={styles.mediaWrapper}>
            {hasMedia && (
              <VideoView
                player={player}
                style={styles.mediaBox}
                contentFit="cover"
                nativeControls={false}
              />
            )}
            {!hasMedia && hasPoster && (
              <Image
                source={{ uri: data!.poster_url! }}
                style={styles.mediaBox}
                contentFit="cover"
              />
            )}
            {!hasMedia && !hasPoster && (
              <View style={[styles.mediaBox, styles.mediaPlaceholder]} />
            )}
            <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={8}>
              <View style={styles.closeBtnBg}>
                <Ionicons name="close" size={18} color="#fff" />
              </View>
            </Pressable>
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

            {/* Match quality badge */}
            {!isExactOrMissing && (
              <View style={styles.matchBadge}>
                <View style={styles.matchBadgeRow}>
                  <Ionicons
                    name="swap-horizontal-outline"
                    size={13}
                    color={C.warning}
                  />
                  <Text style={styles.matchBadgeText}>
                    Demo shown: {data!.media_canonical_name}
                  </Text>
                </View>
                <Text style={styles.matchBadgeSubtext}>
                  Closest available demo
                </Text>
              </View>
            )}

            {/* No media coming soon */}
            {hasNoMedia && (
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
            )}

            {/* Benefits */}
            {(data?.benefits ?? []).length > 0 && (
              <FormSection title="What You'll Gain" styles={styles}>
                {data!.benefits.map((b, i) => (
                  <Text key={i} style={styles.bulletItem}>
                    • {b}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* Step instructions */}
            {(data?.step_instructions ?? []).length > 0 && (
              <FormSection title="How To Do It" styles={styles}>
                {data!.step_instructions.map(({ step, text }) => (
                  <Text key={step} style={styles.stepItem}>
                    <Text style={styles.stepNumber}>{step}. </Text>
                    {text}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* Common mistakes */}
            {(data?.common_mistakes ?? []).length > 0 && (
              <FormSection title="What to Avoid" styles={styles}>
                {data!.common_mistakes.map((m, i) => (
                  <Text key={i} style={styles.bulletItem}>
                    • {m}
                  </Text>
                ))}
              </FormSection>
            )}

            {/* About */}
            {!!data?.about && (
              <FormSection title="About" styles={styles}>
                <Text style={styles.aboutText}>{data.about}</Text>
              </FormSection>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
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
      maxHeight: "96%",
      flex: 1,
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: C.border,
      marginTop: 8,
      marginBottom: 4,
      opacity: 0.7,
    },
    mediaWrapper: {
      position: "relative",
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
      backgroundColor: C.surfaceMuted,
    },
    mediaPlaceholder: {
      // shown during loading — just the dark background
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 16,
    },
    exerciseName: {
      color: C.textPrimary,
      fontSize: 22,
      fontFamily: F.bold,
      marginBottom: 10,
    },
    matchBadge: {
      backgroundColor: C.warningSoft,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 16,
      gap: 4,
    },
    matchBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    matchBadgeText: {
      color: C.warning,
      fontSize: 13,
      fontFamily: F.semiBold,
    },
    matchBadgeSubtext: {
      color: C.warning,
      fontSize: 12,
      fontFamily: F.regular,
      opacity: 0.75,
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
      marginBottom: 24,
    },
    sectionTitle: {
      color: C.textSecondary,
      fontSize: 11,
      fontFamily: F.semiBold,
      letterSpacing: 0.9,
      textTransform: "uppercase",
      marginBottom: 10,
    },
    bulletItem: {
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      marginBottom: 6,
    },
    stepItem: {
      color: C.textPrimary,
      fontSize: 15,
      fontFamily: F.regular,
      lineHeight: 22,
      marginBottom: 8,
    },
    stepNumber: {
      fontFamily: F.semiBold,
      color: C.primary,
    },
    aboutText: {
      color: C.textSecondary,
      fontSize: 14,
      fontFamily: F.regular,
      lineHeight: 21,
    },
  });
}
