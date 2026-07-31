import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { OnboardingAmbientGradient } from "../components/OnboardingAmbientGradient";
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
  type ImageSourcePropType,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../components/LocalizedText";
import { ReviewPromptCard } from "../components/ReviewPromptCard";
import { fetchAppUsers } from "../lib/api";
import { F } from "../lib/fonts";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import type { OnboardingGoal } from "../types";

type ReviewPhase = "reviews" | "personalizing" | "ready";

type CommunityStory = {
  avatar: ImageSourcePropType;
  id: string;
  name: string;
  quote: string;
};

interface OnboardingReviewScreenProps {
  daysPerWeek?: number | null;
  firstName?: string | null;
  goal?: OnboardingGoal | null;
  /** Start on the offer-building phase (stories already shown in the carousel). */
  initialPhase?: ReviewPhase;
  onBack?: () => void;
  onContinue: () => void;
  /** Carousel embed: only the stories + review ask, then call onContinue. */
  storiesOnly?: boolean;
  themeMode?: ThemeMode;
  width?: number;
}

const REVIEW_CARD_WIDTH = 274;
const REVIEW_CARD_GAP = 10;

const REVIEW_QUOTES = [
  "I finally stopped guessing. Open FitFo, train, done.",
  "The plan flexes when life gets busy — I still get sessions in.",
  "Logging sets keeps me honest. Progress actually feels visible.",
  "Having a clear next workout beats scrolling for inspiration.",
  "Minimum wins on hard weeks kept me consistent for months.",
  "I show up more because the next session is already decided.",
  "Less deciding, more training. That was the whole unlock.",
  "FitFo made a messy week feel recoverable again.",
] as const;

/** Offline / empty-API fallback — real team faces until `/app/users` loads. */
const FALLBACK_STORIES: CommunityStory[] = [
  {
    id: "fallback-jacob",
    avatar: require("../../assets/team/jacob.jpg"),
    name: "Jacob",
    quote: REVIEW_QUOTES[0],
  },
  {
    id: "fallback-nuno",
    avatar: require("../../assets/team/nuno.png"),
    name: "Nuno",
    quote: REVIEW_QUOTES[1],
  },
  {
    id: "fallback-gabe",
    avatar: require("../../assets/team/gabe.jpg"),
    name: "Gabe",
    quote: REVIEW_QUOTES[2],
  },
  {
    id: "fallback-nirv",
    avatar: require("../../assets/team/nirv.png"),
    name: "Nirv",
    quote: REVIEW_QUOTES[3],
  },
  {
    id: "fallback-jesse",
    avatar: { uri: "https://www.fitfo.app/assets/team/jesse.jpg" },
    name: "Jesse",
    quote: REVIEW_QUOTES[4],
  },
];

function displayNameForUser(user: {
  full_name?: string | null;
  username?: string | null;
}): string {
  const full = user.full_name?.trim();
  if (full) {
    const parts = full.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0]!;
    const last = parts[parts.length - 1]!;
    return `${parts[0]} ${last.charAt(0).toUpperCase()}.`;
  }
  const username = user.username?.trim();
  if (username) return username.startsWith("@") ? username.slice(1) : username;
  return "FitFo athlete";
}

function quoteForUserId(userId: string, index: number): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return REVIEW_QUOTES[(hash + index) % REVIEW_QUOTES.length]!;
}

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
  stories,
  styles,
}: {
  reverse?: boolean;
  stories: CommunityStory[];
  styles: ReturnType<typeof createStyles>;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const rowWidth = Math.max(
    1,
    stories.length * (REVIEW_CARD_WIDTH + REVIEW_CARD_GAP),
  );

  useEffect(() => {
    offset.setValue(reverse ? -rowWidth : 0);
    const animation = Animated.loop(
      Animated.timing(offset, {
        duration: Math.max(14_000, stories.length * 3_600),
        easing: Easing.linear,
        toValue: reverse ? 0 : -rowWidth,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [offset, reverse, rowWidth, stories.length]);

  const loop = stories.length > 0 ? [...stories, ...stories] : stories;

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
        {loop.map((story, index) => (
          <View key={`${story.id}-${index}`} style={styles.storyCard}>
            <View style={styles.storyHeader}>
              <Image
                accessibilityIgnoresInvertColors
                source={story.avatar}
                style={styles.storyAvatar}
              />
              <View style={styles.storyIdentity}>
                <Text style={styles.storyName}>{story.name}</Text>
                <Text style={styles.storyDisclosure}>ON FITFO</Text>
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
  initialPhase = "reviews",
  onBack,
  onContinue,
  storiesOnly = false,
  themeMode = "dark",
  width,
}: OnboardingReviewScreenProps) {
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(12);
  const [phase, setPhase] = useState<ReviewPhase>(
    storiesOnly ? "reviews" : initialPhase,
  );
  const [stories, setStories] = useState<CommunityStory[]>(FALLBACK_STORIES);
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const handlePersonalizationReady = useMemo(
    () => () => setPhase("ready"),
    [],
  );
  const rootWidthStyle = width != null ? { width } : null;

  useEffect(() => {
    if (phase !== "reviews" && !storiesOnly) {
      return;
    }
    let cancelled = false;
    void fetchAppUsers(12)
      .then((response) => {
        if (cancelled) return;
        const mapped = (response.users ?? [])
          .filter((user) => Boolean(user.avatar_url?.trim()))
          .slice(0, 12)
          .map((user, index) => ({
            id: user.id,
            avatar: { uri: user.avatar_url.trim() },
            name: displayNameForUser(user),
            quote: quoteForUserId(user.id, index),
          }));
        if (mapped.length >= 3) {
          setStories(mapped);
        }
      })
      .catch(() => {
        // Keep fallback faces when offline / API unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [phase, storiesOnly]);

  if (phase !== "reviews") {
    return (
      <View
        style={[
          styles.root,
          rootWidthStyle,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <OnboardingAmbientGradient />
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
    <View style={[styles.root, rootWidthStyle]}>
      <OnboardingAmbientGradient />
      {onBack ? (
        <View style={[styles.storiesBackRow, { paddingTop: topInset }]}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [
              styles.storiesBackButton,
              pressed ? styles.storiesBackPressed : null,
            ]}
          >
            <Ionicons color={styles.palette.textSecondary} name="chevron-back" size={22} />
          </Pressable>
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={[
          styles.reviewScrollContent,
          {
            paddingTop: onBack ? 8 : topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.reviewHeader}>
          <Text style={styles.reviewTitle}>Momentum looks different for everyone.</Text>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            numberOfLines={1}
            style={styles.reviewSubtitle}
          >
            Stories from athletes FitFo is built to help.
          </Text>
        </View>

        <View style={styles.marqueeStack}>
          <ReviewMarquee stories={stories} styles={styles} />
          <ReviewMarquee reverse stories={stories} styles={styles} />
        </View>

        <ReviewPromptCard
          analyticsContext="onboarding"
          body={null}
          onContinue={() => {
            if (storiesOnly) {
              onContinue();
              return;
            }
            setPhase("personalizing");
          }}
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
      storiesBackRow: {
        paddingHorizontal: 16,
        paddingBottom: 4,
      },
      storiesBackButton: {
        alignItems: "center",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        height: 40,
        justifyContent: "center",
        width: 40,
      },
      storiesBackPressed: {
        opacity: 0.75,
      },
      reviewScrollContent: {
        alignItems: "stretch",
        flexGrow: 1,
        gap: 14,
        justifyContent: "center",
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
