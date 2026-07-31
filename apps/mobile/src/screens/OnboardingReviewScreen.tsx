import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../components/LocalizedText";
import { ReviewPromptCard } from "../components/ReviewPromptCard";
import { F } from "../lib/fonts";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import type { OnboardingGoal } from "../types";

interface OnboardingReviewScreenProps {
  daysPerWeek?: number | null;
  firstName?: string | null;
  goal?: OnboardingGoal | null;
  onContinue: () => void;
  themeMode?: ThemeMode;
}

type ReviewPhase = "reviews" | "personalizing" | "ready";

const REVIEW_CARD_WIDTH = 274;
const REVIEW_CARD_GAP = 10;

const COMMUNITY_STORIES = [
  {
    avatar: require("../../assets/onboarding/reviews/review-marcus.png"),
    name: "Marcus P.",
    quote: "I spend less time deciding and more time actually training.",
  },
  {
    avatar: require("../../assets/onboarding/reviews/review-aria.png"),
    name: "Aria M.",
    quote: "The minimum-win mindset makes a busy week feel recoverable.",
  },
  {
    avatar: require("../../assets/onboarding/reviews/review-kenji.png"),
    name: "Kenji T.",
    quote: "Seeing the next session clearly is the nudge I needed.",
  },
] as const;

const PERSONALIZATION_STAGES = [
  { progress: 18, task: "Locking your main goal" },
  { progress: 47, task: "Balancing training and recovery" },
  { progress: 63, task: "Matching your weekly rhythm" },
  { progress: 86, task: "Protecting your minimum win" },
  { progress: 100, task: "Preparing your custom offer" },
] as const;

function goalLabel(goal: OnboardingGoal | null | undefined) {
  switch (goal) {
    case "build_muscle":
      return "muscle growth";
    case "lose_fat":
      return "fat loss";
    case "get_stronger":
      return "strength";
    case "improve_cardio":
      return "cardio";
    case "stay_active":
      return "consistency";
    case "athletic_performance":
      return "athletic performance";
    default:
      return "your goal";
  }
}

function ReviewMarquee({
  reverse = false,
  styles,
}: {
  reverse?: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const rowWidth =
    COMMUNITY_STORIES.length * (REVIEW_CARD_WIDTH + REVIEW_CARD_GAP);

  useEffect(() => {
    offset.setValue(reverse ? -rowWidth : 0);
    const animation = Animated.loop(
      Animated.timing(offset, {
        duration: 18_000,
        easing: Easing.linear,
        toValue: reverse ? 0 : -rowWidth,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [offset, reverse, rowWidth]);

  return (
    <View style={styles.marqueeViewport}>
      <Animated.View
        style={[
          styles.marqueeRow,
          {
            transform: [{ translateX: offset }],
          },
        ]}
      >
        {[...COMMUNITY_STORIES, ...COMMUNITY_STORIES].map((story, index) => (
          <View key={`${story.name}-${index}`} style={styles.storyCard}>
            <View style={styles.storyHeader}>
              <Image
                accessibilityIgnoresInvertColors
                source={story.avatar}
                style={styles.storyAvatar}
              />
              <View style={styles.storyIdentity}>
                <Text style={styles.storyName}>{story.name}</Text>
                <Text style={styles.storyDisclosure}>ILLUSTRATIVE STORY</Text>
              </View>
              <View style={styles.storyStars}>
                {[0, 1, 2, 3, 4].map((star) => (
                  <Ionicons
                    color={styles.palette.accent}
                    key={star}
                    name="star"
                    size={11}
                  />
                ))}
              </View>
            </View>
            <Text numberOfLines={2} style={styles.storyQuote}>
              “{story.quote}”
            </Text>
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

function ConfettiBurst({
  active,
  styles,
}: {
  active: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const colors = [
    styles.palette.accent,
    "#FFCC33",
    "#FF4F32",
    "#FFFFFF",
    "#6EE7B7",
  ];

  useEffect(() => {
    if (!active) {
      progress.setValue(0);
      return;
    }
    Animated.timing(progress, {
      duration: 1_350,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true,
    }).start();
  }, [active, progress]);

  if (!active) {
    return null;
  }

  return (
    <View pointerEvents="none" style={styles.confettiLayer}>
      {Array.from({ length: 28 }, (_, index) => {
        const translateX = progress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, ((index % 5) - 2) * 24],
        });
        const translateY = progress.interpolate({
          inputRange: [0, 1],
          outputRange: [
            -30 - (index % 4) * 12,
            240 + (index % 6) * 30,
          ],
        });
        const opacity = progress.interpolate({
          inputRange: [0, 0.72, 1],
          outputRange: [1, 1, 0],
        });
        const rotate = progress.interpolate({
          inputRange: [0, 1],
          outputRange: ["0deg", `${180 + index * 17}deg`],
        });
        return (
          <Animated.View
            key={index}
            style={[
              styles.confettiPiece,
              {
                backgroundColor: colors[index % colors.length],
                left: `${5 + ((index * 29) % 90)}%`,
                opacity,
                top: `${3 + ((index * 17) % 30)}%`,
                transform: [{ translateX }, { translateY }, { rotate }],
              },
            ]}
          />
        );
      })}
    </View>
  );
}

function PersonalizationScreen({
  daysPerWeek,
  firstName,
  goal,
  onContinue,
  onReady,
  phase,
  styles,
}: {
  daysPerWeek: number;
  firstName?: string | null;
  goal?: OnboardingGoal | null;
  onContinue: () => void;
  onReady: () => void;
  phase: ReviewPhase;
  styles: ReturnType<typeof createStyles>;
}) {
  const [stageIndex, setStageIndex] = useState(0);
  const stage = PERSONALIZATION_STAGES[stageIndex];
  const isReady = phase === "ready";

  useEffect(() => {
    if (phase !== "personalizing") {
      return;
    }
    setStageIndex(0);
    const timers = [
      setTimeout(() => setStageIndex(1), 1_050),
      setTimeout(() => setStageIndex(2), 2_850),
      setTimeout(() => setStageIndex(3), 3_550),
      setTimeout(() => setStageIndex(4), 6_100),
      setTimeout(() => {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
        onReady();
      }, 7_300),
    ];
    return () => timers.forEach(clearTimeout);
  }, [onReady, phase]);

  return (
    <View style={styles.personalizationRoot}>
      <LinearGradient
        colors={[
          "rgba(255,111,34,0.24)",
          "rgba(0,0,0,0)",
          "rgba(255,79,50,0.14)",
        ]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={StyleSheet.absoluteFillObject}
      />
      <ConfettiBurst active={isReady} styles={styles} />
      <View style={styles.personalizationContent}>
        <View
          style={[
            styles.offerIcon,
            isReady ? styles.offerIconReady : null,
          ]}
        >
          <Ionicons
            color={isReady ? styles.palette.buttonText : styles.palette.accent}
            name={isReady ? "checkmark" : "sparkles"}
            size={28}
          />
        </View>
        <Text style={styles.offerEyebrow}>
          {isReady ? "PROFILE COMPLETE" : "FINALIZING YOUR FITFO SETUP"}
        </Text>
        <Text style={styles.offerTitle}>
          {isReady
            ? `${firstName ? `${firstName}, your` : "Your"} custom offer is ready.`
            : `${stage.progress}% personalized`}
        </Text>
        <Text style={styles.offerSubtitle}>
          {isReady
            ? `Built around ${daysPerWeek} training days and ${goalLabel(goal)}.`
            : stage.task}
        </Text>

        <View style={styles.offerProgressTrack}>
          <View
            style={[
              styles.offerProgressFill,
              { width: `${isReady ? 100 : stage.progress}%` },
            ]}
          />
        </View>

        <View style={styles.personalizationTasks}>
          {PERSONALIZATION_STAGES.slice(0, 4).map((item, index) => {
            const complete = isReady || index <= stageIndex;
            return (
              <View key={item.task} style={styles.personalizationTask}>
                <View
                  style={[
                    styles.personalizationCheck,
                    complete ? styles.personalizationCheckComplete : null,
                  ]}
                >
                  {complete ? (
                    <Ionicons
                      color={styles.palette.buttonText}
                      name="checkmark"
                      size={11}
                    />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.personalizationTaskText,
                    complete ? styles.personalizationTaskTextComplete : null,
                  ]}
                >
                  {item.task}
                </Text>
              </View>
            );
          })}
        </View>

        {isReady ? (
          <View style={styles.offerSummary}>
            <View style={styles.offerSummaryChip}>
              <Ionicons color={styles.palette.accent} name="calendar-outline" size={15} />
              <Text style={styles.offerSummaryText}>{daysPerWeek} days per week</Text>
            </View>
            <View style={styles.offerSummaryChip}>
              <Ionicons color={styles.palette.accent} name="flag-outline" size={15} />
              <Text style={styles.offerSummaryText}>{goalLabel(goal)}</Text>
            </View>
          </View>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={!isReady}
        onPress={onContinue}
        style={({ pressed }) => [
          styles.offerButton,
          !isReady ? styles.offerButtonDisabled : null,
          pressed && isReady ? styles.pressed : null,
        ]}
      >
        <Text style={styles.offerButtonText}>
          {isReady ? "See my custom offer" : "Building your offer"}
        </Text>
        {isReady ? (
          <Ionicons
            color={styles.palette.buttonText}
            name="arrow-forward"
            size={18}
          />
        ) : null}
      </Pressable>
    </View>
  );
}

export function OnboardingReviewScreen({
  daysPerWeek = 4,
  firstName,
  goal,
  onContinue,
  themeMode = "dark",
}: OnboardingReviewScreenProps) {
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(12);
  const [phase, setPhase] = useState<ReviewPhase>("reviews");
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const handlePersonalizationReady = useMemo(
    () => () => setPhase("ready"),
    [],
  );

  if (phase !== "reviews") {
    return (
      <View
        style={[
          styles.root,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <PersonalizationScreen
          daysPerWeek={daysPerWeek ?? 4}
          firstName={firstName}
          goal={goal}
          onContinue={onContinue}
          onReady={handlePersonalizationReady}
          phase={phase}
          styles={styles}
        />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[
          styles.reviewScrollContent,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.reviewHeader}>
          <Text style={styles.reviewTitle}>Momentum looks different for everyone.</Text>
          <Text style={styles.reviewSubtitle}>
            A few illustrative stories from the kind of athletes FitFo is built to help.
          </Text>
        </View>

        <View style={styles.marqueeStack}>
          <ReviewMarquee styles={styles} />
          <ReviewMarquee reverse styles={styles} />
        </View>

        <ReviewPromptCard
          analyticsContext="onboarding"
          body={null}
          onContinue={() => setPhase("personalizing")}
          themeMode={themeMode}
          title="FitFo was made for people like you."
        />
      </ScrollView>
    </View>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const palette = {
    accent: theme.colors.primary,
    background: isDark ? "#000000" : theme.colors.background,
    border: isDark ? "rgba(255,255,255,0.10)" : theme.colors.borderSoft,
    buttonText: isDark ? "#0A0A0A" : "#FFFFFF",
    surface: isDark ? "#121214" : theme.colors.surface,
    surfaceMuted: isDark ? "#1B1B1E" : theme.colors.surfaceMuted,
    text: theme.colors.textPrimary,
    textMuted: theme.colors.textMuted,
    textSecondary: theme.colors.textSecondary,
  };

  return Object.assign(
    StyleSheet.create({
      root: {
        backgroundColor: palette.background,
        flex: 1,
      },
      reviewScrollContent: {
        alignItems: "center",
        gap: 18,
        paddingHorizontal: 0,
      },
      reviewHeader: {
        alignItems: "center",
        gap: 7,
        paddingHorizontal: 24,
      },
      reviewTitle: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 30,
        letterSpacing: -0.8,
        lineHeight: 35,
        textAlign: "center",
      },
      reviewSubtitle: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 13,
        lineHeight: 19,
        maxWidth: 340,
        textAlign: "center",
      },
      marqueeStack: {
        alignSelf: "stretch",
        gap: 10,
      },
      marqueeViewport: {
        alignSelf: "stretch",
        overflow: "hidden",
      },
      marqueeRow: {
        flexDirection: "row",
        gap: REVIEW_CARD_GAP,
        paddingLeft: 10,
      },
      storyCard: {
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 16,
        borderWidth: 1,
        gap: 9,
        padding: 12,
        width: REVIEW_CARD_WIDTH,
      },
      storyHeader: {
        alignItems: "center",
        flexDirection: "row",
        gap: 9,
      },
      storyAvatar: {
        borderRadius: 20,
        height: 40,
        width: 40,
      },
      storyIdentity: {
        flex: 1,
        gap: 1,
        minWidth: 0,
      },
      storyName: {
        color: palette.text,
        fontFamily: F.bold,
        fontSize: 13,
      },
      storyDisclosure: {
        color: palette.textMuted,
        fontFamily: Platform.select({
          ios: "Menlo",
          android: "monospace",
          default: "monospace",
        }),
        fontSize: 7,
        letterSpacing: 0.7,
      },
      storyStars: {
        flexDirection: "row",
        gap: 1,
      },
      storyQuote: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 12,
        lineHeight: 17,
      },
      personalizationRoot: {
        flex: 1,
        gap: 20,
        justifyContent: "center",
        overflow: "hidden",
        paddingHorizontal: 24,
      },
      personalizationContent: {
        alignItems: "center",
        gap: 8,
      },
      offerIcon: {
        alignItems: "center",
        backgroundColor: isDark ? "rgba(255,111,34,0.14)" : theme.colors.primaryLight,
        borderColor: isDark ? "rgba(255,111,34,0.28)" : palette.border,
        borderRadius: 999,
        borderWidth: 1,
        height: 64,
        justifyContent: "center",
        marginBottom: 8,
        width: 64,
      },
      offerIconReady: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      offerEyebrow: {
        color: palette.accent,
        fontFamily: Platform.select({
          ios: "Menlo",
          android: "monospace",
          default: "monospace",
        }),
        fontSize: 10,
        letterSpacing: 1.3,
        textAlign: "center",
      },
      offerTitle: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 34,
        letterSpacing: -1,
        lineHeight: 40,
        maxWidth: 350,
        textAlign: "center",
      },
      offerSubtitle: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 15,
        lineHeight: 21,
        maxWidth: 320,
        textAlign: "center",
      },
      offerProgressTrack: {
        backgroundColor: palette.surfaceMuted,
        borderRadius: 999,
        height: 7,
        marginTop: 18,
        overflow: "hidden",
        width: "90%",
      },
      offerProgressFill: {
        backgroundColor: palette.accent,
        borderRadius: 999,
        height: "100%",
      },
      personalizationTasks: {
        alignSelf: "stretch",
        gap: 10,
        marginTop: 14,
        paddingHorizontal: 24,
      },
      personalizationTask: {
        alignItems: "center",
        flexDirection: "row",
        gap: 10,
      },
      personalizationCheck: {
        alignItems: "center",
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 1,
        height: 22,
        justifyContent: "center",
        width: 22,
      },
      personalizationCheckComplete: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      personalizationTaskText: {
        color: palette.textMuted,
        fontFamily: F.medium,
        fontSize: 13,
      },
      personalizationTaskTextComplete: {
        color: palette.text,
      },
      offerSummary: {
        flexDirection: "row",
        gap: 8,
        marginTop: 12,
      },
      offerSummaryChip: {
        alignItems: "center",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 1,
        flexDirection: "row",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
      },
      offerSummaryText: {
        color: palette.textSecondary,
        fontFamily: F.bold,
        fontSize: 11,
        textTransform: "capitalize",
      },
      offerButton: {
        alignItems: "center",
        backgroundColor: palette.accent,
        borderRadius: 4,
        flexDirection: "row",
        gap: 10,
        justifyContent: "center",
        minHeight: 56,
      },
      offerButtonDisabled: {
        opacity: 0.38,
      },
      offerButtonText: {
        color: palette.buttonText,
        fontFamily: F.black,
        fontSize: 16,
      },
      pressed: {
        opacity: 0.86,
        transform: [{ scale: 0.98 }],
      },
      confettiLayer: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 10,
      },
      confettiPiece: {
        borderRadius: 2,
        height: 10,
        position: "absolute",
        width: 6,
      },
    }),
    { palette },
  );
}
