import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polygon } from "react-native-svg";

import { Text } from "../components/LocalizedText";
import { OnboardingAmbientGradient } from "../components/OnboardingAmbientGradient";
import { F } from "../lib/fonts";
import {
  TRAINING_PROFILE_AXES,
  type OnboardingMinimumCommitment,
  type OnboardingPersonalityAnswers,
  type TrainingProfile,
} from "../lib/onboardingTrainingProfile";
import { getTheme, type ThemeMode } from "../theme";

const EDGE_PAD = 24;
const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

export interface PersonalityQuizQuestion {
  code: string;
  key: keyof OnboardingPersonalityAnswers;
  options: Array<{
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    sub?: string;
    value: string;
  }>;
  subtitle: string;
  title: string;
}

export const PERSONALITY_QUIZ_QUESTIONS: PersonalityQuizQuestion[] = [
  {
    code: "ENERGY",
    key: "energyWindow",
    title: "Best energy?",
    subtitle: "Hard sessions go here.",
    options: [
      {
        icon: "sunny-outline",
        label: "Morning",
        value: "morning",
      },
      {
        icon: "partly-sunny-outline",
        label: "Midday",
        value: "midday",
      },
      {
        icon: "moon-outline",
        label: "Evening",
        value: "evening",
      },
      {
        icon: "shuffle-outline",
        label: "It varies",
        value: "varies",
      },
    ],
  },
  {
    code: "FRICTION",
    key: "friction",
    title: "What breaks your rhythm?",
    subtitle: "Pick the obstacle that costs you the most workouts.",
    options: [
      {
        icon: "calendar-outline",
        label: "A busy schedule",
        sub: "Training gets crowded out.",
        value: "schedule",
      },
      {
        icon: "battery-dead-outline",
        label: "Low energy",
        sub: "I want to train, but feel drained.",
        value: "energy",
      },
      {
        icon: "map-outline",
        label: "No clear plan",
        sub: "I waste time deciding what to do.",
        value: "plan",
      },
      {
        icon: "bed-outline",
        label: "Poor recovery",
        sub: "Soreness and sleep throw me off.",
        value: "recovery",
      },
    ],
  },
  {
    code: "DRIVE",
    key: "motivation",
    title: "What gets you moving?",
    subtitle: "Your plan should use the kind of motivation that already works for you.",
    options: [
      {
        icon: "trending-up-outline",
        label: "Visible progress",
        sub: "Numbers and personal records.",
        value: "progress",
      },
      {
        icon: "trophy-outline",
        label: "Competition",
        sub: "A challenge brings out my best.",
        value: "competition",
      },
      {
        icon: "people-outline",
        label: "Accountability",
        sub: "I show up when someone expects me.",
        value: "accountability",
      },
      {
        icon: "happy-outline",
        label: "Feeling better",
        sub: "Energy and confidence keep me going.",
        value: "feeling",
      },
    ],
  },
  {
    code: "RESET",
    key: "setback",
    title: "What happens after a miss?",
    subtitle: "There is no wrong answer. This shapes how FitFo helps you reset.",
    options: [
      {
        icon: "refresh-outline",
        label: "I restart tomorrow",
        sub: "One miss does not become two.",
        value: "reset",
      },
      {
        icon: "flash-outline",
        label: "I try to make it up",
        sub: "I push harder on the next session.",
        value: "double",
      },
      {
        icon: "ellipsis-horizontal-outline",
        label: "I lose momentum",
        sub: "A short break can become a long one.",
        value: "drift",
      },
      {
        icon: "notifications-outline",
        label: "I need a nudge",
        sub: "A reminder gets me back on track.",
        value: "nudge",
      },
    ],
  },
  {
    code: "COMMIT",
    key: "minimumCommitment",
    title: "Set your minimum win.",
    subtitle: "On the busiest week, what can you still promise yourself?",
    options: [
      {
        icon: "timer-outline",
        label: "10 focused minutes",
        sub: "Keep the chain alive.",
        value: "ten",
      },
      {
        icon: "hourglass-outline",
        label: "20 useful minutes",
        sub: "Short, focused, and complete.",
        value: "twenty",
      },
      {
        icon: "barbell-outline",
        label: "One full session",
        sub: "Protect one non-negotiable workout.",
        value: "full",
      },
      {
        icon: "sparkles-outline",
        label: "Let FitFo decide",
        sub: "Give me the smallest useful next step.",
        value: "decide",
      },
    ],
  },
];

function getEdgeStyle(insets: { top: number; bottom: number }) {
  return {
    paddingTop: EDGE_PAD + insets.top,
    paddingBottom: EDGE_PAD + insets.bottom,
  };
}

function OnboardingProgress({
  code,
  current,
  styles,
  total,
}: {
  code: string;
  current: number;
  styles: ReturnType<typeof createStyles>;
  total: number;
}) {
  return (
    <View style={styles.progressShell}>
      <View style={styles.progressRow}>
        <Text translate={false} style={styles.progressCode}>
          {String(current).padStart(2, "0")} // {code}
        </Text>
        <Text translate={false} style={styles.progressCount}>
          {current} / {total}
        </Text>
      </View>
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: `${Math.min(100, (current / total) * 100)}%` },
          ]}
        />
      </View>
    </View>
  );
}

function Footer({
  back,
  canContinue = true,
  continueLabel = "Continue",
  next,
  styles,
}: {
  back: () => void;
  canContinue?: boolean;
  continueLabel?: string;
  next: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.footer}>
      <Pressable
        accessibilityLabel="Go back"
        accessibilityRole="button"
        hitSlop={8}
        onPress={back}
        style={({ pressed }) => [
          styles.backButton,
          pressed ? styles.pressed : null,
        ]}
      >
        <Ionicons color={styles.palette.textSecondary} name="chevron-back" size={22} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={!canContinue}
        onPress={next}
        style={({ pressed }) => [
          styles.primaryButton,
          !canContinue ? styles.primaryButtonDisabled : null,
          pressed && canContinue ? styles.pressed : null,
        ]}
      >
        <Text style={styles.primaryButtonText}>{continueLabel}</Text>
        <Ionicons color={styles.palette.buttonText} name="arrow-forward" size={18} />
      </Pressable>
    </View>
  );
}

function SlideScaffold({
  back,
  children,
  code,
  continueLabel,
  current,
  next,
  subtitle,
  themeMode,
  title,
  total,
  width,
}: {
  back: () => void;
  children: ReactNode;
  code: string;
  continueLabel?: string;
  current: number;
  next: () => void;
  subtitle: string;
  themeMode: ThemeMode;
  title: string;
  total: number;
  width: number;
}) {
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress code={code} current={current} styles={styles} total={total} />
        <View style={styles.header}>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            numberOfLines={1}
            style={styles.title}
          >
            {title}
          </Text>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            numberOfLines={1}
            style={styles.subtitle}
          >
            {subtitle}
          </Text>
        </View>
        <ScrollView
          contentContainerStyle={styles.bodyContent}
          showsVerticalScrollIndicator={false}
          style={styles.bodyScroll}
        >
          {children}
        </ScrollView>
        <Footer
          back={back}
          continueLabel={continueLabel}
          next={next}
          styles={styles}
        />
      </View>
    </View>
  );
}

export function PersonalityQuizSlide({
  back,
  currentStep,
  next,
  onSelect,
  question,
  selectedValue,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  currentStep: number;
  next: () => void;
  onSelect: (value: string) => void;
  question: PersonalityQuizQuestion;
  selectedValue: string | null;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress
          code={question.code}
          current={currentStep}
          styles={styles}
          total={totalSteps}
        />
        <View style={styles.header}>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            numberOfLines={1}
            style={styles.title}
          >
            {question.title}
          </Text>
          {question.subtitle.trim() ? (
            <Text
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              numberOfLines={1}
              style={styles.subtitle}
            >
              {question.subtitle}
            </Text>
          ) : null}
        </View>
        <ScrollView
          contentContainerStyle={styles.quizOptions}
          showsVerticalScrollIndicator={false}
          style={styles.bodyScroll}
        >
          {question.options.map((option) => {
            const active = option.value === selectedValue;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                onPress={() => onSelect(option.value)}
                style={({ pressed }) => [
                  styles.quizOption,
                  active ? styles.quizOptionActive : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.quizIcon}>
                  <Ionicons
                    color={active ? styles.palette.accent : styles.palette.textMuted}
                    name={option.icon}
                    size={18}
                  />
                </View>
                <View style={styles.quizCopy}>
                  <Text
                    style={[
                      styles.quizLabel,
                      active ? styles.quizLabelActive : null,
                    ]}
                  >
                    {option.label}
                  </Text>
                  {option.sub?.trim() ? (
                    <Text style={styles.quizSub}>{option.sub}</Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.radio,
                    active ? styles.radioActive : null,
                  ]}
                >
                  {active ? (
                    <Ionicons
                      color={styles.palette.buttonText}
                      name="checkmark"
                      size={11}
                    />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
        <Footer
          back={back}
          canContinue={Boolean(selectedValue)}
          next={next}
          styles={styles}
        />
      </View>
    </View>
  );
}

const BUILDING_LINES = [
  "Reading your training rhythm",
  "Mapping your motivation",
  "Building your profile",
] as const;

export function ProfileBuildingSlide({
  back,
  currentStep,
  isActive,
  next,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  currentStep: number;
  isActive: boolean;
  next: () => void;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const [displayPercent, setDisplayPercent] = useState(0);
  const [stage, setStage] = useState(-1);
  const [ready, setReady] = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const lineAnims = useRef(
    BUILDING_LINES.map(() => ({
      opacity: new Animated.Value(0),
      rise: new Animated.Value(14),
      underline: new Animated.Value(0),
    })),
  ).current;
  const barWidth = progressAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ["0%", "100%"],
  });

  useEffect(() => {
    if (!isActive) {
      progressAnim.setValue(0);
      fadeAnim.setValue(0);
      lineAnims.forEach(({ opacity, rise, underline }) => {
        opacity.setValue(0);
        rise.setValue(14);
        underline.setValue(0);
      });
      setDisplayPercent(0);
      setStage(-1);
      setReady(false);
      return;
    }

    const listenerId = progressAnim.addListener(({ value }) => {
      setDisplayPercent(Math.round(value));
    });

    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();

    const run = Animated.sequence([
      Animated.timing(progressAnim, {
        toValue: 34,
        duration: 700,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(progressAnim, {
        toValue: 68,
        duration: 800,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(progressAnim, {
        toValue: 100,
        duration: 900,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]);

    const revealLine = (index: number) => {
      const anim = lineAnims[index];
      if (!anim) return;
      Animated.parallel([
        Animated.timing(anim.opacity, {
          toValue: 1,
          duration: 480,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(anim.rise, {
          toValue: 0,
          duration: 520,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(anim.underline, {
          toValue: 1,
          duration: 560,
          delay: 120,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
      ]).start();
    };

    const stageTimers = [
      setTimeout(() => {
        setStage(0);
        revealLine(0);
      }, 180),
      setTimeout(() => {
        setStage(1);
        revealLine(1);
      }, 900),
      setTimeout(() => {
        setStage(2);
        revealLine(2);
      }, 1700),
      setTimeout(() => setReady(true), 2500),
    ];

    run.start();

    return () => {
      progressAnim.removeListener(listenerId);
      run.stop();
      stageTimers.forEach(clearTimeout);
    };
  }, [fadeAnim, isActive, lineAnims, progressAnim]);

  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress
          code="PROFILE"
          current={currentStep}
          styles={styles}
          total={totalSteps}
        />
        <Animated.View style={[styles.buildingBody, { opacity: fadeAnim }]}>
          <Text style={styles.buildingPercent}>{displayPercent}%</Text>
          <Text style={styles.buildingTitle}>Building your FitFo profile</Text>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            numberOfLines={1}
            style={styles.buildingSubtitle}
          >
            Your answers are becoming a practical training strategy.
          </Text>
          <View style={styles.buildingTrack}>
            <Animated.View style={[styles.buildingFill, { width: barWidth }]} />
          </View>

          <View style={styles.verseList}>
            {BUILDING_LINES.map((line, index) => {
              const anim = lineAnims[index]!;
              const underlineWidth = anim.underline.interpolate({
                inputRange: [0, 1],
                outputRange: ["0%", "100%"],
              });
              const live = index === stage && !ready;
              return (
                <Animated.View
                  key={line}
                  style={[
                    styles.verseRow,
                    {
                      opacity: anim.opacity,
                      transform: [{ translateY: anim.rise }],
                    },
                  ]}
                >
                  <Text translate={false} style={styles.verseGhost}>
                    {index + 1}
                  </Text>
                  <View style={styles.verseCopy}>
                    <Text
                      style={[
                        styles.verseText,
                        live ? styles.verseTextLive : null,
                        index <= stage ? styles.verseTextOn : null,
                      ]}
                    >
                      {line}
                    </Text>
                    <View style={styles.verseRuleTrack}>
                      <Animated.View
                        style={[
                          styles.verseRule,
                          live ? styles.verseRuleLive : null,
                          { width: underlineWidth },
                        ]}
                      />
                    </View>
                  </View>
                </Animated.View>
              );
            })}
          </View>
        </Animated.View>
        <Footer
          back={back}
          canContinue={ready}
          continueLabel="Reveal my profile"
          next={next}
          styles={styles}
        />
      </View>
    </View>
  );
}

function polygonPoints(values: number[], radius: number, center: number) {
  return values
    .map((value, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / values.length;
      const scaledRadius = radius * value;
      return `${center + Math.cos(angle) * scaledRadius},${
        center + Math.sin(angle) * scaledRadius
      }`;
    })
    .join(" ");
}

function RadarChart({
  profile,
  styles,
}: {
  profile: TrainingProfile;
  styles: ReturnType<typeof createStyles>;
}) {
  const chartSize = 210;
  const center = chartSize / 2;
  const radius = 78;
  const labelBand = 34;
  const wrapSize = chartSize + labelBand * 2;
  const wrapCenter = wrapSize / 2;
  const labelRadius = radius + 22;
  const labelBox = 84;
  const outerValues = TRAINING_PROFILE_AXES.map(() => 1);
  const scoreValues = TRAINING_PROFILE_AXES.map(
    (axis) => profile.scores[axis.key] / 100,
  );

  return (
    <View style={[styles.radarWrap, { height: wrapSize, width: wrapSize }]}>
      <View
        style={[
          styles.radarChart,
          {
            height: chartSize,
            left: labelBand,
            top: labelBand,
            width: chartSize,
          },
        ]}
      >
        <Svg height={chartSize} width={chartSize}>
          {[0.33, 0.66, 1].map((ring) => (
            <Polygon
              key={ring}
              fill="transparent"
              points={polygonPoints(
                outerValues.map(() => ring),
                radius,
                center,
              )}
              stroke={styles.palette.radarGrid}
              strokeWidth={1}
            />
          ))}
          {TRAINING_PROFILE_AXES.map((axis, index) => {
            const angle =
              -Math.PI / 2 +
              (index * Math.PI * 2) / TRAINING_PROFILE_AXES.length;
            return (
              <Line
                key={axis.key}
                stroke={styles.palette.radarGrid}
                strokeWidth={1}
                x1={center}
                x2={center + Math.cos(angle) * radius}
                y1={center}
                y2={center + Math.sin(angle) * radius}
              />
            );
          })}
          <Polygon
            fill={styles.palette.radarFill}
            points={polygonPoints(scoreValues, radius, center)}
            stroke={styles.palette.accent}
            strokeLinejoin="round"
            strokeWidth={3}
          />
          {scoreValues.map((value, index) => {
            const angle =
              -Math.PI / 2 + (index * Math.PI * 2) / scoreValues.length;
            return (
              <Circle
                key={TRAINING_PROFILE_AXES[index]!.key}
                cx={center + Math.cos(angle) * radius * value}
                cy={center + Math.sin(angle) * radius * value}
                fill={styles.palette.accent}
                r={4}
              />
            );
          })}
        </Svg>
      </View>
      {TRAINING_PROFILE_AXES.map((axis, index) => {
        const angle =
          -Math.PI / 2 + (index * Math.PI * 2) / TRAINING_PROFILE_AXES.length;
        const x = wrapCenter + Math.cos(angle) * labelRadius;
        const y = wrapCenter + Math.sin(angle) * labelRadius;
        return (
          <View
            key={axis.key}
            pointerEvents="none"
            style={[
              styles.radarAxisLabelWrap,
              {
                left: x - labelBox / 2,
                top: y - 8,
                width: labelBox,
              },
            ]}
          >
            <Text style={styles.radarAxisLabel}>{axis.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function TrainingProfileRevealSlide({
  back,
  currentStep,
  isActive,
  next,
  profile,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  currentStep: number;
  isActive: boolean;
  next: () => void;
  profile: TrainingProfile;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.94)).current;

  useEffect(() => {
    if (!isActive) {
      opacity.setValue(0);
      scale.setValue(0.94);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        duration: 450,
        easing: Easing.out(Easing.cubic),
        toValue: 1,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        friction: 7,
        tension: 70,
        toValue: 1,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isActive, opacity, scale]);

  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress
          code="REVEAL"
          current={currentStep}
          styles={styles}
          total={totalSteps}
        />
        <ScrollView
          contentContainerStyle={styles.revealContent}
          showsVerticalScrollIndicator={false}
          style={styles.bodyScroll}
        >
          <View style={styles.revealHeader}>
            <Text style={styles.revealEyebrow}>YOUR TRAINING PERSONALITY</Text>
            <Text style={styles.revealTitle}>{profile.archetype}</Text>
            <Text style={styles.revealSubtitle}>Based on the answers you gave us.</Text>
          </View>
          <Animated.View style={{ opacity, transform: [{ scale }] }}>
            <RadarChart profile={profile} styles={styles} />
          </Animated.View>
          <View style={styles.profileInsights}>
            <View style={styles.profileInsight}>
              <Ionicons color={styles.palette.accent} name="flash-outline" size={18} />
              <View style={styles.profileInsightCopy}>
                <Text style={styles.profileInsightLabel}>YOUR EDGE</Text>
                <Text style={styles.profileInsightText}>{profile.edge}</Text>
              </View>
            </View>
            <View style={styles.profileInsight}>
              <Ionicons color={styles.palette.accent} name="compass-outline" size={18} />
              <View style={styles.profileInsightCopy}>
                <Text style={styles.profileInsightLabel}>YOUR FIRST MOVE</Text>
                <Text style={styles.profileInsightText}>{profile.focus}</Text>
              </View>
            </View>
          </View>
        </ScrollView>
        <Footer
          back={back}
          continueLabel="Show me the shift"
          next={next}
          styles={styles}
        />
      </View>
    </View>
  );
}

export function BeforeAfterSlide({
  back,
  currentStep,
  next,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  currentStep: number;
  next: () => void;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const rows = [
    ["Guessing the workout", "Clear next session"],
    ["All-or-nothing weeks", "A realistic minimum"],
    ["Progress in your head", "Sets, reps, and wins logged"],
    ["Missing alone", "Prompts that help you reset"],
  ];

  return (
    <SlideScaffold
      back={back}
      code="SHIFT"
      continueLabel="Build this for me"
      current={currentStep}
      next={next}
      subtitle="What can change when your plan fits your life."
      themeMode={themeMode}
      title="From friction to momentum."
      total={totalSteps}
      width={width}
    >
      <View style={styles.beforeAfterLabels}>
        <Text style={styles.beforeLabel}>BEFORE FITFO</Text>
        <Text style={styles.afterLabel}>WITH YOUR PLAN</Text>
      </View>
      <View style={styles.beforeAfterCard}>
        {rows.map(([before, after], index) => (
          <View
            key={before}
            style={[
              styles.beforeAfterRow,
              index > 0 ? styles.beforeAfterRowBorder : null,
            ]}
          >
            <View style={styles.beforeAfterCell}>
              <Ionicons color={styles.palette.error} name="close-circle-outline" size={17} />
              <Text style={styles.beforeText}>{before}</Text>
            </View>
            <View style={styles.beforeAfterDivider} />
            <View style={styles.beforeAfterCell}>
              <Ionicons color={styles.palette.accent} name="checkmark-circle" size={17} />
              <Text style={styles.afterText}>{after}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={styles.directionCard}>
        <Text style={styles.directionEyebrow}>A REALISTIC 4-WEEK DIRECTION</Text>
        <View style={styles.directionChart}>
          <View style={styles.directionLineMuted} />
          <View style={styles.directionAccentTrack}>
            <View style={styles.directionLineAccent} />
            <View style={styles.directionDot} />
          </View>
        </View>
        <Text style={styles.directionCopy}>
          Less deciding. More useful sessions completed.
        </Text>
        <Text style={styles.disclaimer}>Illustrative direction, not a guarantee.</Text>
      </View>
    </SlideScaffold>
  );
}

export function TrainingMethodSlide({
  back,
  currentStep,
  next,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  currentStep: number;
  next: () => void;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const principles: Array<{
    body: string;
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
  }> = [
    {
      icon: "trending-up-outline",
      title: "Progression",
      body: "Load builds gradually.",
    },
    {
      icon: "bed-outline",
      title: "Recovery",
      body: "Rest is part of the plan.",
    },
    {
      icon: "repeat-outline",
      title: "Feedback",
      body: "Logs keep it honest.",
    },
    {
      icon: "calendar-outline",
      title: "Consistency",
      body: "Repeatable over perfect.",
    },
  ];

  return (
    <SlideScaffold
      back={back}
      code="METHOD"
      continueLabel="See my blueprint"
      current={currentStep}
      next={next}
      subtitle="Proven principles, made practical."
      themeMode={themeMode}
      title="How FitFo trains."
      total={totalSteps}
      width={width}
    >
      <View style={styles.methodGrid}>
        {principles.map((principle) => (
          <View key={principle.title} style={styles.methodCard}>
            <View style={styles.methodIcon}>
              <Ionicons
                color={styles.palette.accent}
                name={principle.icon}
                size={20}
              />
            </View>
            <Text style={styles.methodTitle}>{principle.title}</Text>
            <Text style={styles.methodBody}>{principle.body}</Text>
          </View>
        ))}
      </View>
      <View style={styles.methodNote}>
        <Ionicons color={styles.palette.textMuted} name="information-circle-outline" size={17} />
        <Text style={styles.methodNoteText}>
          This profile is coaching guidance, not a medical diagnosis.
        </Text>
      </View>
    </SlideScaffold>
  );
}

function commitmentLabel(value: OnboardingMinimumCommitment | null) {
  switch (value) {
    case "ten":
      return "10 focused minutes";
    case "twenty":
      return "20 useful minutes";
    case "full":
      return "one full session";
    case "decide":
      return "the smallest useful next step";
    default:
      return "a realistic minimum";
  }
}

function trainingGoalPhrase(label: string) {
  const normalized = label.trim().toLowerCase();
  if (normalized.startsWith("gain ")) {
    return `gaining ${normalized.slice(5)}`;
  }
  if (normalized.startsWith("build ")) {
    return `building ${normalized.slice(6)}`;
  }
  if (normalized.startsWith("lose ")) {
    return `losing ${normalized.slice(5)}`;
  }
  if (normalized.startsWith("improve ")) {
    return `improving ${normalized.slice(8)}`;
  }
  if (normalized.startsWith("stay ")) {
    return `staying ${normalized.slice(5)}`;
  }
  if (normalized === "hybrid athlete") {
    return "hybrid athletic performance";
  }
  return normalized;
}

export function PlanBlueprintSlide({
  back,
  commitment,
  currentStep,
  daysPerWeek,
  goalLabel,
  next,
  profile,
  themeMode,
  totalSteps,
  width,
}: {
  back: () => void;
  commitment: OnboardingMinimumCommitment | null;
  currentStep: number;
  daysPerWeek: number;
  goalLabel: string;
  next: () => void;
  profile: TrainingProfile;
  themeMode: ThemeMode;
  totalSteps: number;
  width: number;
}) {
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const weeks = [
    ["Week 1", "Set your baseline"],
    ["Week 2", "Build a repeatable rhythm"],
    ["Week 3", "Progress the work"],
    ["Week 4", "Review and adjust"],
  ];

  return (
    <SlideScaffold
      back={back}
      code="PLAN"
      continueLabel="Claim my plan"
      current={currentStep}
      next={next}
      subtitle={`A ${daysPerWeek}-day starting point for ${trainingGoalPhrase(goalLabel)}.`}
      themeMode={themeMode}
      title="Your FitFo blueprint is ready."
      total={totalSteps}
      width={width}
    >
      <View style={styles.planStack}>
        <View style={styles.planHero}>
          <Text style={styles.planEyebrow}>BUILT FOR</Text>
          <Text style={styles.planArchetype}>{profile.archetype}</Text>
          <View style={styles.commitmentPill}>
            <Ionicons color={styles.palette.accent} name="lock-closed" size={13} />
            <Text style={styles.commitmentText}>
              Minimum win: {commitmentLabel(commitment)}
            </Text>
          </View>
        </View>
        <View style={styles.timeline}>
          {weeks.map(([week, label], index) => (
            <View key={week} style={styles.timelineRow}>
              <View style={styles.timelineRail}>
                <View
                  style={[
                    styles.timelineDot,
                    index === 0 ? styles.timelineDotActive : null,
                  ]}
                />
                {index < weeks.length - 1 ? (
                  <View style={styles.timelineLine} />
                ) : null}
              </View>
              <View style={styles.timelineCopy}>
                <Text style={styles.timelineWeek}>{week}</Text>
                <Text style={styles.timelineLabel}>{label}</Text>
              </View>
            </View>
          ))}
        </View>
        <View style={styles.planFeatures}>
          {[
            "Workouts matched to your level",
            "Progress and streak tracking",
            "Creator and community accountability",
          ].map((feature) => (
            <View key={feature} style={styles.planFeatureRow}>
              <Ionicons
                color={styles.palette.accent}
                name="checkmark-circle"
                size={16}
              />
              <Text style={styles.planFeatureText}>{feature}</Text>
            </View>
          ))}
        </View>
      </View>
    </SlideScaffold>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const palette = {
    accent: theme.colors.primary,
    background: isDark ? "#000000" : theme.colors.background,
    border: isDark ? "rgba(255,255,255,0.11)" : theme.colors.borderSoft,
    buttonText: isDark ? "#0A0A0A" : "#FFFFFF",
    error: theme.colors.error,
    radarFill: isDark ? "rgba(255,111,34,0.24)" : "rgba(71,88,240,0.18)",
    radarGrid: isDark ? "rgba(255,255,255,0.16)" : "rgba(22,40,103,0.16)",
    surface: isDark ? "#121214" : theme.colors.surface,
    surfaceMuted: isDark ? "#1A1A1D" : theme.colors.surfaceMuted,
    text: theme.colors.textPrimary,
    textMuted: theme.colors.textMuted,
    textSecondary: theme.colors.textSecondary,
  };

  return Object.assign(
    StyleSheet.create({
      slide: {
        backgroundColor: palette.background,
        flex: 1,
      },
      slideInner: {
        flex: 1,
        gap: 12,
        paddingHorizontal: 22,
      },
      progressShell: {
        gap: 6,
      },
      progressRow: {
        alignItems: "center",
        flexDirection: "row",
        justifyContent: "space-between",
      },
      progressCode: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 11,
        letterSpacing: 1.2,
        lineHeight: 16,
      },
      progressCount: {
        color: palette.textMuted,
        fontFamily: MONO,
        fontSize: 11,
        letterSpacing: 1,
        lineHeight: 16,
      },
      progressTrack: {
        backgroundColor: palette.border,
        height: 2,
        overflow: "hidden",
      },
      progressFill: {
        backgroundColor: palette.accent,
        height: "100%",
      },
      header: {
        gap: 4,
      },
      title: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 29,
        letterSpacing: -0.8,
        lineHeight: 36,
      },
      subtitle: {
        color: palette.textMuted,
        fontFamily: F.regular,
        fontSize: 14,
        lineHeight: 20,
      },
      bodyScroll: {
        flex: 1,
        minHeight: 0,
      },
      bodyContent: {
        flexGrow: 1,
        gap: 14,
        justifyContent: "center",
        paddingBottom: 8,
        paddingTop: 6,
      },
      quizOptions: {
        flexGrow: 1,
        gap: 10,
        justifyContent: "center",
        paddingBottom: 8,
        paddingTop: 4,
      },
      quizOption: {
        alignItems: "center",
        backgroundColor: isDark ? "rgba(255,255,255,0.07)" : theme.colors.surface,
        borderColor: isDark ? "rgba(255,255,255,0.18)" : palette.border,
        borderRadius: 12,
        borderWidth: 1.5,
        flexDirection: "row",
        gap: 12,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 14,
        ...theme.shadows.softCard,
      },
      quizOptionActive: {
        backgroundColor: isDark
          ? "rgba(255, 111, 34, 0.14)"
          : theme.colors.primaryLight,
        borderColor: palette.accent,
      },
      quizIcon: {
        alignItems: "center",
        backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
        borderRadius: 8,
        height: 34,
        justifyContent: "center",
        width: 34,
      },
      quizCopy: {
        flex: 1,
        gap: 2,
        minWidth: 0,
      },
      quizLabel: {
        color: palette.textSecondary,
        fontFamily: F.semiBold,
        fontSize: 16,
        lineHeight: 21,
      },
      quizLabelActive: {
        color: palette.text,
      },
      quizSub: {
        color: palette.textMuted,
        fontFamily: F.regular,
        fontSize: 12,
        lineHeight: 16,
      },
      radio: {
        alignItems: "center",
        borderColor: isDark ? "rgba(255,255,255,0.35)" : palette.border,
        borderRadius: 999,
        borderWidth: 1.5,
        height: 22,
        justifyContent: "center",
        width: 22,
      },
      radioActive: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      footer: {
        flexDirection: "row",
        gap: 10,
      },
      backButton: {
        alignItems: "center",
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        height: 52,
        justifyContent: "center",
        width: 52,
      },
      primaryButton: {
        alignItems: "center",
        backgroundColor: palette.accent,
        borderRadius: 4,
        flex: 1,
        flexDirection: "row",
        gap: 10,
        justifyContent: "center",
        minHeight: 52,
        paddingHorizontal: 18,
      },
      primaryButtonDisabled: {
        opacity: 0.38,
      },
      primaryButtonText: {
        color: palette.buttonText,
        fontFamily: F.black,
        fontSize: 16,
      },
      pressed: {
        opacity: 0.86,
        transform: [{ scale: 0.98 }],
      },
      buildingBody: {
        alignItems: "center",
        flex: 1,
        justifyContent: "center",
        paddingBottom: 18,
      },
      buildingPercent: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 64,
        letterSpacing: -2.4,
        lineHeight: 70,
      },
      buildingTitle: {
        color: palette.text,
        fontFamily: F.medium,
        fontSize: 24,
        letterSpacing: -0.5,
        lineHeight: 30,
        marginTop: 6,
        textAlign: "center",
      },
      buildingSubtitle: {
        alignSelf: "stretch",
        color: palette.textMuted,
        fontFamily: F.regular,
        fontSize: 13,
        lineHeight: 18,
        marginTop: 6,
        textAlign: "center",
      },
      buildingTrack: {
        backgroundColor: isDark ? "rgba(255,255,255,0.08)" : palette.surfaceMuted,
        borderRadius: 999,
        height: 3,
        marginTop: 28,
        overflow: "hidden",
        width: "78%",
      },
      buildingFill: {
        backgroundColor: palette.accent,
        borderRadius: 999,
        height: "100%",
      },
      verseList: {
        alignSelf: "stretch",
        gap: 18,
        marginTop: 34,
        paddingHorizontal: 4,
      },
      verseRow: {
        alignItems: "flex-start",
        flexDirection: "row",
        gap: 14,
        minHeight: 36,
      },
      verseGhost: {
        color: isDark ? "rgba(255,255,255,0.10)" : "rgba(22,40,103,0.12)",
        fontFamily: F.display,
        fontSize: 34,
        letterSpacing: -1.2,
        lineHeight: 34,
        marginTop: -2,
        width: 28,
      },
      verseCopy: {
        flex: 1,
        gap: 8,
        minWidth: 0,
        paddingTop: 6,
      },
      verseText: {
        color: palette.textMuted,
        fontFamily: F.regular,
        fontSize: 16,
        letterSpacing: -0.2,
        lineHeight: 22,
      },
      verseTextOn: {
        color: palette.textSecondary,
      },
      verseTextLive: {
        color: palette.text,
        fontFamily: F.medium,
      },
      verseRuleTrack: {
        backgroundColor: isDark ? "rgba(255,255,255,0.06)" : palette.border,
        borderRadius: 999,
        height: 1.5,
        overflow: "hidden",
        width: "100%",
      },
      verseRule: {
        backgroundColor: isDark ? "rgba(255,255,255,0.28)" : palette.textSecondary,
        borderRadius: 999,
        height: "100%",
      },
      verseRuleLive: {
        backgroundColor: palette.accent,
      },
      revealContent: {
        flexGrow: 1,
        gap: 8,
        justifyContent: "center",
        paddingBottom: 8,
      },
      revealHeader: {
        alignItems: "center",
        gap: 4,
      },
      revealEyebrow: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 10,
        letterSpacing: 1.4,
      },
      revealTitle: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 30,
        letterSpacing: -0.9,
        lineHeight: 35,
        textAlign: "center",
      },
      revealSubtitle: {
        color: palette.textMuted,
        fontFamily: F.medium,
        fontSize: 12,
        lineHeight: 17,
        textAlign: "center",
      },
      radarWrap: {
        alignSelf: "center",
        marginVertical: 4,
        position: "relative",
      },
      radarChart: {
        position: "absolute",
      },
      radarAxisLabelWrap: {
        alignItems: "center",
        justifyContent: "center",
        position: "absolute",
      },
      radarAxisLabel: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 10,
        lineHeight: 13,
        textAlign: "center",
      },
      profileInsights: {
        alignSelf: "stretch",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        paddingHorizontal: 14,
      },
      profileInsight: {
        alignItems: "flex-start",
        borderBottomColor: palette.border,
        borderBottomWidth: StyleSheet.hairlineWidth,
        flexDirection: "row",
        gap: 10,
        paddingVertical: 11,
      },
      profileInsightCopy: {
        flex: 1,
        gap: 2,
      },
      profileInsightLabel: {
        color: palette.textMuted,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1.2,
      },
      profileInsightText: {
        color: palette.text,
        fontFamily: F.medium,
        fontSize: 13,
        lineHeight: 18,
      },
      beforeAfterLabels: {
        flexDirection: "row",
        justifyContent: "space-between",
        paddingHorizontal: 4,
      },
      beforeLabel: {
        color: palette.textMuted,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1,
        width: "46%",
      },
      afterLabel: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1,
        textAlign: "right",
        width: "46%",
      },
      beforeAfterCard: {
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        overflow: "hidden",
      },
      beforeAfterRow: {
        flexDirection: "row",
        minHeight: 66,
      },
      beforeAfterRowBorder: {
        borderTopColor: palette.border,
        borderTopWidth: StyleSheet.hairlineWidth,
      },
      beforeAfterCell: {
        alignItems: "center",
        flex: 1,
        flexDirection: "row",
        gap: 7,
        paddingHorizontal: 9,
        paddingVertical: 10,
      },
      beforeAfterDivider: {
        backgroundColor: palette.border,
        width: StyleSheet.hairlineWidth,
      },
      beforeText: {
        color: palette.textMuted,
        flex: 1,
        fontFamily: F.medium,
        fontSize: 12,
        lineHeight: 16,
      },
      afterText: {
        color: palette.text,
        flex: 1,
        fontFamily: F.bold,
        fontSize: 12,
        lineHeight: 16,
      },
      directionCard: {
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        gap: 8,
        padding: 14,
      },
      directionEyebrow: {
        color: palette.textMuted,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1,
      },
      directionChart: {
        height: 62,
        position: "relative",
      },
      directionLineMuted: {
        backgroundColor: palette.textMuted,
        height: 2,
        left: 0,
        opacity: 0.35,
        position: "absolute",
        right: 0,
        top: 42,
        transform: [{ rotate: "-3deg" }],
      },
      directionAccentTrack: {
        alignItems: "center",
        flexDirection: "row",
        left: 0,
        position: "absolute",
        right: 0,
        top: 26,
        transform: [{ rotate: "-9deg" }],
      },
      directionLineAccent: {
        backgroundColor: palette.accent,
        borderRadius: 2,
        flex: 1,
        height: 4,
      },
      directionDot: {
        backgroundColor: palette.accent,
        borderRadius: 999,
        height: 12,
        marginLeft: -2,
        width: 12,
      },
      directionCopy: {
        color: palette.text,
        fontFamily: F.bold,
        fontSize: 14,
        lineHeight: 19,
      },
      disclaimer: {
        color: palette.textMuted,
        fontFamily: F.medium,
        fontSize: 10,
        lineHeight: 14,
      },
      methodGrid: {
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 10,
      },
      methodCard: {
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        gap: 6,
        padding: 12,
        width: "48%",
      },
      methodIcon: {
        alignItems: "center",
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        height: 34,
        justifyContent: "center",
        width: 34,
      },
      methodTitle: {
        color: palette.text,
        fontFamily: F.medium,
        fontSize: 13,
        lineHeight: 17,
      },
      methodBody: {
        color: palette.textMuted,
        fontFamily: F.regular,
        fontSize: 11,
        lineHeight: 15,
      },
      methodNote: {
        alignItems: "center",
        flexDirection: "row",
        gap: 8,
        paddingHorizontal: 4,
      },
      methodNoteText: {
        color: palette.textMuted,
        flex: 1,
        fontFamily: F.medium,
        fontSize: 11,
        lineHeight: 15,
      },
      planStack: {
        flexGrow: 1,
        gap: 18,
        justifyContent: "space-between",
        paddingVertical: 4,
        width: "100%",
      },
      planHero: {
        alignItems: "center",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        gap: 6,
        paddingHorizontal: 16,
        paddingVertical: 14,
      },
      planEyebrow: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1.3,
      },
      planArchetype: {
        color: palette.text,
        fontFamily: F.medium,
        fontSize: 20,
        letterSpacing: -0.3,
        lineHeight: 25,
        textAlign: "center",
      },
      commitmentPill: {
        alignItems: "center",
        backgroundColor: palette.surfaceMuted,
        borderRadius: 999,
        flexDirection: "row",
        gap: 6,
        marginTop: 2,
        paddingHorizontal: 11,
        paddingVertical: 6,
      },
      commitmentText: {
        color: palette.textSecondary,
        fontFamily: F.regular,
        fontSize: 11,
      },
      timeline: {
        flexGrow: 1,
        minHeight: 180,
        paddingHorizontal: 4,
        paddingTop: 10,
      },
      timelineRow: {
        alignItems: "flex-start",
        flex: 1,
        flexDirection: "row",
        gap: 12,
      },
      timelineRail: {
        alignItems: "center",
        alignSelf: "stretch",
        width: 16,
      },
      timelineDot: {
        backgroundColor: palette.surfaceMuted,
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 1.5,
        height: 12,
        marginTop: 3,
        width: 12,
      },
      timelineDotActive: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      timelineLine: {
        backgroundColor: palette.border,
        flex: 1,
        marginTop: 4,
        marginBottom: 2,
        width: 1.5,
      },
      timelineCopy: {
        flex: 1,
        gap: 2,
      },
      timelineWeek: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1,
      },
      timelineLabel: {
        color: palette.textSecondary,
        fontFamily: F.regular,
        fontSize: 13,
        lineHeight: 18,
      },
      planFeatures: {
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 14,
      },
      planFeatureRow: {
        alignItems: "center",
        flexDirection: "row",
        gap: 8,
      },
      planFeatureText: {
        color: palette.textSecondary,
        flex: 1,
        fontFamily: F.regular,
        fontSize: 12,
        lineHeight: 17,
      },
    }),
    { palette },
  );
}
