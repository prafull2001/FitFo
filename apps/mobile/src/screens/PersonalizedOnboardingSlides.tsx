import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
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
    sub: string;
    value: string;
  }>;
  subtitle: string;
  title: string;
}

export const PERSONALITY_QUIZ_QUESTIONS: PersonalityQuizQuestion[] = [
  {
    code: "ENERGY",
    key: "energyWindow",
    title: "When do you feel strongest?",
    subtitle: "We will place demanding sessions where your energy is most reliable.",
    options: [
      {
        icon: "sunny-outline",
        label: "Morning",
        sub: "I like to win the day early.",
        value: "morning",
      },
      {
        icon: "partly-sunny-outline",
        label: "Midday",
        sub: "I build momentum after I get moving.",
        value: "midday",
      },
      {
        icon: "moon-outline",
        label: "Evening",
        sub: "I come alive later in the day.",
        value: "evening",
      },
      {
        icon: "shuffle-outline",
        label: "It changes",
        sub: "My schedule is different every week.",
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
    paddingTop: EDGE_PAD + (Platform.OS === "android" ? insets.top : 0),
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
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress code={code} current={current} styles={styles} total={total} />
        <View style={styles.header}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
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
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress
          code={question.code}
          current={currentStep}
          styles={styles}
          total={totalSteps}
        />
        <View style={styles.header}>
          <Text style={styles.title}>{question.title}</Text>
          <Text style={styles.subtitle}>{question.subtitle}</Text>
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
                <View
                  style={[
                    styles.quizIcon,
                    active ? styles.quizIconActive : null,
                  ]}
                >
                  <Ionicons
                    color={active ? styles.palette.buttonText : styles.palette.accent}
                    name={option.icon}
                    size={20}
                  />
                </View>
                <View style={styles.quizCopy}>
                  <Text style={styles.quizLabel}>{option.label}</Text>
                  <Text style={styles.quizSub}>{option.sub}</Text>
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
                      size={13}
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
  const [stage, setStage] = useState(0);
  const progress = [20, 55, 100][stage];

  useEffect(() => {
    if (!isActive) {
      setStage(0);
      return;
    }
    const timers = [
      setTimeout(() => setStage(1), 650),
      setTimeout(() => setStage(2), 1550),
    ];
    return () => timers.forEach(clearTimeout);
  }, [isActive]);

  const tasks = [
    "Reading your training rhythm",
    "Mapping your motivation",
    "Building your profile",
  ];

  return (
    <View style={[styles.slide, { width }]}>
      <LinearGradient
        colors={["rgba(255,111,34,0.20)", "rgba(0,0,0,0)", "rgba(255,111,34,0.08)"]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={[styles.slideInner, getEdgeStyle(insets)]}>
        <OnboardingProgress
          code="PROFILE"
          current={currentStep}
          styles={styles}
          total={totalSteps}
        />
        <View style={styles.buildingBody}>
          <View style={styles.brandMark}>
            <Ionicons color={styles.palette.accent} name="analytics" size={24} />
          </View>
          <Text style={styles.buildingPercent}>{progress}%</Text>
          <Text style={styles.buildingTitle}>Building your FitFo profile</Text>
          <Text style={styles.buildingSubtitle}>
            Your answers are becoming a practical training strategy.
          </Text>
          <View style={styles.buildingTrack}>
            <View style={[styles.buildingFill, { width: `${progress}%` }]} />
          </View>
          <View style={styles.taskList}>
            {tasks.map((task, taskIndex) => {
              const complete = taskIndex <= stage;
              return (
                <View key={task} style={styles.taskRow}>
                  <View
                    style={[
                      styles.taskCheck,
                      complete ? styles.taskCheckComplete : null,
                    ]}
                  >
                    {complete ? (
                      <Ionicons
                        color={styles.palette.buttonText}
                        name="checkmark"
                        size={12}
                      />
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.taskText,
                      complete ? styles.taskTextComplete : null,
                    ]}
                  >
                    {task}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
        <Footer
          back={back}
          canContinue={stage === 2}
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
  const size = 230;
  const center = size / 2;
  const radius = 84;
  const outerValues = TRAINING_PROFILE_AXES.map(() => 1);
  const scoreValues = TRAINING_PROFILE_AXES.map(
    (axis) => profile.scores[axis.key] / 100,
  );

  return (
    <View style={styles.radarWrap}>
      <Svg height={size} width={size}>
        {[0.33, 0.66, 1].map((ring) => (
          <Polygon
            key={ring}
            fill="transparent"
            points={polygonPoints(outerValues.map(() => ring), radius, center)}
            stroke={styles.palette.radarGrid}
            strokeWidth={1}
          />
        ))}
        {TRAINING_PROFILE_AXES.map((axis, index) => {
          const angle =
            -Math.PI / 2 + (index * Math.PI * 2) / TRAINING_PROFILE_AXES.length;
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
              key={TRAINING_PROFILE_AXES[index].key}
              cx={center + Math.cos(angle) * radius * value}
              cy={center + Math.sin(angle) * radius * value}
              fill={styles.palette.accent}
              r={4}
            />
          );
        })}
      </Svg>
      <View style={styles.radarAxisTop}>
        <Text style={styles.radarAxisLabel}>Consistency</Text>
      </View>
      <View style={styles.radarAxisRightTop}>
        <Text style={styles.radarAxisLabel}>Drive</Text>
      </View>
      <View style={styles.radarAxisRightBottom}>
        <Text style={styles.radarAxisLabel}>Structure</Text>
      </View>
      <View style={styles.radarAxisLeftBottom}>
        <Text style={styles.radarAxisLabel}>Recovery</Text>
      </View>
      <View style={styles.radarAxisLeftTop}>
        <Text style={styles.radarAxisLabel}>Support</Text>
      </View>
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
      <LinearGradient
        colors={["rgba(255,64,32,0.18)", "rgba(0,0,0,0)", "rgba(255,111,34,0.10)"]}
        style={StyleSheet.absoluteFillObject}
      />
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
      subtitle="A practical picture of what could change when your plan fits your life."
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
          <View style={styles.directionLineAccent} />
          <View style={styles.directionDot} />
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
      title: "Progressive challenge",
      body: "Build training stress gradually instead of guessing.",
    },
    {
      icon: "bed-outline",
      title: "Recovery-aware planning",
      body: "Rest and training volume work together.",
    },
    {
      icon: "repeat-outline",
      title: "Fast feedback loops",
      body: "Logs and check-ins keep the plan grounded in what happened.",
    },
    {
      icon: "calendar-outline",
      title: "Consistency by design",
      body: "A realistic schedule beats a perfect plan you cannot repeat.",
    },
  ];

  return (
    <SlideScaffold
      back={back}
      code="METHOD"
      continueLabel="See my blueprint"
      current={currentStep}
      next={next}
      subtitle="FitFo turns established training principles into a plan you can follow."
      themeMode={themeMode}
      title="Built on training fundamentals."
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
    ["Week 2", "Build your repeatable rhythm"],
    ["Week 3", "Progress the work"],
    ["Week 4", "Review, adjust, and keep moving"],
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
      <View style={styles.planHero}>
        <Text style={styles.planEyebrow}>BUILT FOR</Text>
        <Text style={styles.planArchetype}>{profile.archetype}</Text>
        <View style={styles.commitmentPill}>
          <Ionicons color={styles.palette.accent} name="lock-closed" size={14} />
          <Text style={styles.commitmentText}>
            Your minimum win: {commitmentLabel(commitment)}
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
              {index < weeks.length - 1 ? <View style={styles.timelineLine} /> : null}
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
            <Ionicons color={styles.palette.accent} name="checkmark-circle" size={17} />
            <Text style={styles.planFeatureText}>{feature}</Text>
          </View>
        ))}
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
      },
      progressCount: {
        color: palette.textMuted,
        fontFamily: MONO,
        fontSize: 11,
        letterSpacing: 1,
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
        gap: 6,
      },
      title: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 29,
        letterSpacing: -0.8,
        lineHeight: 33,
      },
      subtitle: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 15,
        lineHeight: 22,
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
        gap: 9,
        justifyContent: "center",
        paddingBottom: 8,
        paddingTop: 4,
      },
      quizOption: {
        alignItems: "center",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        flexDirection: "row",
        gap: 12,
        minHeight: 66,
        paddingHorizontal: 12,
        paddingVertical: 10,
      },
      quizOptionActive: {
        backgroundColor: isDark ? "rgba(255,111,34,0.12)" : theme.colors.primaryLight,
        borderColor: palette.accent,
      },
      quizIcon: {
        alignItems: "center",
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        height: 42,
        justifyContent: "center",
        width: 42,
      },
      quizIconActive: {
        backgroundColor: palette.accent,
      },
      quizCopy: {
        flex: 1,
        gap: 2,
        minWidth: 0,
      },
      quizLabel: {
        color: palette.text,
        fontFamily: F.black,
        fontSize: 16,
        lineHeight: 21,
      },
      quizSub: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 12,
        lineHeight: 17,
      },
      radio: {
        alignItems: "center",
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 2,
        height: 24,
        justifyContent: "center",
        width: 24,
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
      brandMark: {
        alignItems: "center",
        backgroundColor: isDark ? "rgba(255,111,34,0.14)" : theme.colors.primaryLight,
        borderColor: isDark ? "rgba(255,111,34,0.28)" : theme.colors.borderSoft,
        borderRadius: 999,
        borderWidth: 1,
        height: 56,
        justifyContent: "center",
        marginBottom: 20,
        width: 56,
      },
      buildingPercent: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 66,
        letterSpacing: -2.6,
        lineHeight: 72,
      },
      buildingTitle: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 26,
        letterSpacing: -0.7,
        lineHeight: 31,
        marginTop: 2,
        textAlign: "center",
      },
      buildingSubtitle: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 14,
        lineHeight: 20,
        marginTop: 8,
        maxWidth: 300,
        textAlign: "center",
      },
      buildingTrack: {
        backgroundColor: palette.surfaceMuted,
        borderRadius: 999,
        height: 7,
        marginTop: 26,
        overflow: "hidden",
        width: "88%",
      },
      buildingFill: {
        backgroundColor: palette.accent,
        borderRadius: 999,
        height: "100%",
      },
      taskList: {
        gap: 11,
        marginTop: 22,
        width: "78%",
      },
      taskRow: {
        alignItems: "center",
        flexDirection: "row",
        gap: 10,
      },
      taskCheck: {
        alignItems: "center",
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 1,
        height: 22,
        justifyContent: "center",
        width: 22,
      },
      taskCheckComplete: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      taskText: {
        color: palette.textMuted,
        fontFamily: F.medium,
        fontSize: 14,
      },
      taskTextComplete: {
        color: palette.text,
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
        height: 250,
        marginVertical: 2,
        position: "relative",
        width: 290,
      },
      radarAxisLabel: {
        color: palette.textSecondary,
        fontFamily: F.bold,
        fontSize: 10,
        lineHeight: 13,
      },
      radarAxisTop: {
        alignItems: "center",
        left: 80,
        position: "absolute",
        right: 80,
        top: 0,
      },
      radarAxisRightTop: {
        position: "absolute",
        right: 0,
        top: 66,
      },
      radarAxisRightBottom: {
        bottom: 40,
        position: "absolute",
        right: 7,
      },
      radarAxisLeftBottom: {
        bottom: 40,
        left: 0,
        position: "absolute",
      },
      radarAxisLeftTop: {
        left: 8,
        position: "absolute",
        top: 66,
      },
      profileInsights: {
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
      directionLineAccent: {
        backgroundColor: palette.accent,
        height: 4,
        left: 0,
        position: "absolute",
        right: 0,
        top: 28,
        transform: [{ rotate: "-9deg" }],
      },
      directionDot: {
        backgroundColor: palette.accent,
        borderRadius: 999,
        height: 12,
        position: "absolute",
        right: -1,
        top: 3,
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
        gap: 7,
        minHeight: 146,
        padding: 12,
        width: "48%",
      },
      methodIcon: {
        alignItems: "center",
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        height: 38,
        justifyContent: "center",
        width: 38,
      },
      methodTitle: {
        color: palette.text,
        fontFamily: F.black,
        fontSize: 14,
        lineHeight: 18,
      },
      methodBody: {
        color: palette.textSecondary,
        fontFamily: F.medium,
        fontSize: 11,
        lineHeight: 16,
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
      planHero: {
        alignItems: "center",
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: 4,
        borderWidth: 1,
        gap: 5,
        padding: 16,
      },
      planEyebrow: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1.3,
      },
      planArchetype: {
        color: palette.text,
        fontFamily: F.display,
        fontSize: 24,
        letterSpacing: -0.5,
        lineHeight: 29,
        textAlign: "center",
      },
      commitmentPill: {
        alignItems: "center",
        backgroundColor: palette.surfaceMuted,
        borderRadius: 999,
        flexDirection: "row",
        gap: 6,
        marginTop: 6,
        paddingHorizontal: 11,
        paddingVertical: 7,
      },
      commitmentText: {
        color: palette.textSecondary,
        fontFamily: F.bold,
        fontSize: 11,
      },
      timeline: {
        paddingHorizontal: 6,
      },
      timelineRow: {
        flexDirection: "row",
        gap: 11,
        minHeight: 55,
      },
      timelineRail: {
        alignItems: "center",
        width: 18,
      },
      timelineDot: {
        backgroundColor: palette.surfaceMuted,
        borderColor: palette.border,
        borderRadius: 999,
        borderWidth: 2,
        height: 16,
        width: 16,
      },
      timelineDotActive: {
        backgroundColor: palette.accent,
        borderColor: palette.accent,
      },
      timelineLine: {
        backgroundColor: palette.border,
        flex: 1,
        width: 2,
      },
      timelineCopy: {
        flex: 1,
        gap: 1,
        paddingBottom: 10,
      },
      timelineWeek: {
        color: palette.accent,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: 1,
      },
      timelineLabel: {
        color: palette.text,
        fontFamily: F.bold,
        fontSize: 13,
        lineHeight: 18,
      },
      planFeatures: {
        backgroundColor: palette.surfaceMuted,
        borderRadius: 4,
        gap: 9,
        padding: 13,
      },
      planFeatureRow: {
        alignItems: "center",
        flexDirection: "row",
        gap: 8,
      },
      planFeatureText: {
        color: palette.textSecondary,
        flex: 1,
        fontFamily: F.medium,
        fontSize: 12,
        lineHeight: 17,
      },
    }),
    { palette },
  );
}
