import {
  useEffect,
  useMemo,
  useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Body, {
  type ExtendedBodyPart,
  type Slug,
} from "react-native-body-highlighter";

import { CustomProgramBuilderModal } from "../components/CustomProgramBuilderModal";
import { ProBadge, ProLock } from "../components/ProLock";
import { PersonalizedRecoveryTipsSheet } from "../components/workout/PersonalizedRecoveryTipsSheet";
import { useEntitlements } from "../context/EntitlementsContext";
import { getProPitch } from "../lib/fitfoProContent";
import { buildPersonalizedRecoveryPlan } from "../lib/workoutRecoveryTips";
import {
  formatProgramScheduleLabel,
  getProgramSplitLabel,
  isStoredProgramFeedbackDue,
  readStoredCustomProgramRecord,
  storeCustomProgramRecord,
  type CustomProgramBuildResult,
  type CustomProgramConfig,
  type CustomProgramGenerationMode,
  type StoredCustomProgramRecord,
} from "../lib/customProgram";
import { formatScheduleDateLabel } from "../lib/scheduleTime";
import { useScreenTopInset } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  RECOVERY_MUSCLES,
  RECOVERY_MUSCLE_LABELS,
  RECOVERY_MUSCLE_TO_BODY_SLUGS,
  RECOVERY_STAGE_META,
  RECOVERY_STAGE_ORDER,
  representativeFatigueForStage,
  type MuscleRecoveryState,
  type RecoveryMuscle,
  type RecoveryStage,
  computeRecoveryMap,
} from "../lib/recovery";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, UserProfile } from "../types";

interface RecoveryMapScreenProps {
  completedWorkouts: ReadonlyArray<CompletedWorkoutRecord>;
  onBack?: () => void;
  onBuildCustomProgram?: (
    config: CustomProgramConfig,
    options?: {
      existingProgram?: StoredCustomProgramRecord | null;
      generationMode?: CustomProgramGenerationMode;
    },
  ) => Promise<CustomProgramBuildResult>;
  onOpenWorkouts?: () => void;
  onStartWorkout?: () => void;
  profile?: UserProfile | null;
  themeMode?: ThemeMode;
  /** Hub modal / full-screen overlay — applies status-bar inset for the close button. */
  variant?: "default" | "modal";
}

/** Recompute the continuous % climb roughly once a minute while mounted. */
const TICK_MS = 60_000;
// Smooth red→orange→yellow→green interpolation based on recovery %.
// 0% = fully fatigued (red), 100% = fully recovered (green).
function percentToRecoveryColor(pct: number): string {
  const stops: [number, number, number, number][] = [
    [0, 220, 38, 38],    // #DC2626
    [33, 249, 115, 22],  // #F97316
    [66, 250, 204, 21],  // #FACC15
    [100, 34, 197, 94],  // #22C55E
  ];
  const c = Math.max(0, Math.min(100, pct));
  for (let i = 0; i < stops.length - 1; i++) {
    const [ap, ar, ag, ab] = stops[i];
    const [bp, br, bg, bb] = stops[i + 1];
    if (c >= ap && c <= bp) {
      const t = (c - ap) / (bp - ap);
      return `rgb(${Math.round(ar + t * (br - ar))}, ${Math.round(ag + t * (bg - ag))}, ${Math.round(ab + t * (bb - ab))})`;
    }
  }
  return "#22C55E";
}

function isGoodToTrainStage(stage: RecoveryStage) {
  return stage === "ready" || stage === "trainable";
}

function recoveryColorForState(state: MuscleRecoveryState) {
  if (isGoodToTrainStage(state.stage)) {
    return RECOVERY_STAGE_META.ready.color;
  }
  return percentToRecoveryColor(state.percent);
}

const RECOVERY_GRADIENT_COLORS = ["#DC2626", "#F97316", "#FACC15", "#22C55E"] as const;

type RecoveryOverrideEvent = {
  muscle: RecoveryMuscle;
  stage: RecoveryStage;
  overriddenAt: string;
};

function getRecoveryOverrideStorageKey(profileId: string | null | undefined) {
  return `@fitfo:recovery-ready-overrides:v1:${profileId || "anonymous"}`;
}

export function RecoveryMapScreen({
  completedWorkouts,
  onBack,
  onBuildCustomProgram,
  onOpenWorkouts,
  onStartWorkout,
  profile = null,
  themeMode = "light",
  variant = "default",
}: RecoveryMapScreenProps) {
  const insets = useSafeAreaInsets();
  const tabBarScrollPad = useTabBarScrollPadding();
  const scrollBottomPad = onBack ? Math.max(insets.bottom, 24) : tabBarScrollPad;
  const modalTopInset = useScreenTopInset(8);
  const contentTopInset = onBack
    ? variant === "modal"
      ? modalTopInset
      : 8
    : 24;
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = theme.colors.primary;
  const { isPro, promptUpgrade } = useEntitlements();
  const proPitch = useMemo(() => getProPitch("recovery"), []);
  const recoveryTipsPitch = useMemo(() => getProPitch("recovery_tips"), []);
  const { width: screenWidth } = useWindowDimensions();
  const isDark = theme.mode === "dark";

  const [now, setNow] = useState(() => Date.now());
  const [isBuilderVisible, setIsBuilderVisible] = useState(false);
  const [builderGenerationMode, setBuilderGenerationMode] =
    useState<CustomProgramGenerationMode>("restart");
  const [storedProgram, setStoredProgram] =
    useState<StoredCustomProgramRecord | null>(null);
  const [isFeedbackVisible, setIsFeedbackVisible] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState<number | null>(null);
  const [feedbackWentWell, setFeedbackWentWell] = useState("");
  const [feedbackChangeNext, setFeedbackChangeNext] = useState("");
  const [recoveryOverrides, setRecoveryOverrides] = useState<RecoveryOverrideEvent[]>([]);
  const [statePickerMuscle, setStatePickerMuscle] = useState<RecoveryMuscle | null>(null);
  const [isDemandStatusModalOpen, setIsDemandStatusModalOpen] = useState(false);
  const [isPersonalizedRecoveryVisible, setIsPersonalizedRecoveryVisible] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    setNow(Date.now());
  }, [completedWorkouts]);

  useEffect(() => {
    const userId = profile?.id;
    if (!userId) {
      setStoredProgram(null);
      return;
    }
    let cancelled = false;
    void readStoredCustomProgramRecord(userId).then((record) => {
      if (!cancelled) {
        setStoredProgram(record);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  useEffect(() => {
    let cancelled = false;
    const key = getRecoveryOverrideStorageKey(profile?.id);
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (cancelled || !raw) {
          if (!cancelled) setRecoveryOverrides([]);
          return;
        }
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecoveryOverrides(
            parsed
              .filter(
                (event) =>
                  event &&
                  RECOVERY_MUSCLES.includes(event.muscle) &&
                  typeof event.overriddenAt === "string",
              )
              // Legacy overrides only stored "ready"; default missing stage.
              .map((event): RecoveryOverrideEvent => ({
                muscle: event.muscle,
                stage: RECOVERY_STAGE_ORDER.includes(event.stage)
                  ? event.stage
                  : "ready",
                overriddenAt: event.overriddenAt,
              })),
          );
        } else {
          setRecoveryOverrides([]);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecoveryOverrides([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  const recoveryMap = useMemo(() => {
    const base = computeRecoveryMap(completedWorkouts, now);
    const latestOverrideByMuscle = new Map<RecoveryMuscle, RecoveryOverrideEvent>();
    for (const event of recoveryOverrides) {
      const previous = latestOverrideByMuscle.get(event.muscle);
      if (
        !previous ||
        Date.parse(event.overriddenAt) > Date.parse(previous.overriddenAt)
      ) {
        latestOverrideByMuscle.set(event.muscle, event);
      }
    }
    const next = { ...base };
    for (const muscle of RECOVERY_MUSCLES) {
      const override = latestOverrideByMuscle.get(muscle);
      if (!override) {
        continue;
      }
      const overrideMs = Date.parse(override.overriddenAt);
      const lastHitMs = next[muscle].lastHitAt
        ? Date.parse(next[muscle].lastHitAt)
        : null;
      if (!Number.isFinite(overrideMs)) {
        continue;
      }
      if (lastHitMs != null && Number.isFinite(lastHitMs) && lastHitMs > overrideMs) {
        continue;
      }
      const overrideFatigue = representativeFatigueForStage(override.stage);
      next[muscle] = {
        ...next[muscle],
        stage: override.stage,
        percent: 100 - overrideFatigue,
        fatigueScore: overrideFatigue,
        overrideAt: override.overriddenAt,
      };
    }
    return next;
  }, [completedWorkouts, now, recoveryOverrides]);

  const personalizedRecoveryPlan = useMemo(
    () =>
      buildPersonalizedRecoveryPlan({
        profile,
        completedWorkouts,
        recoveryMap,
      }),
    [completedWorkouts, profile, recoveryMap],
  );

  // Each body part can take one color; if a muscle maps to multiple slugs
  // (e.g. back = upper-back + lower-back + trapezius), we paint all of them
  // the same recovery shade so the region reads as a single group.
  const bodyData = useMemo<ExtendedBodyPart[]>(() => {
    const parts: ExtendedBodyPart[] = [];
    const highlightStroke = isDark
      ? "rgba(0, 0, 0, 0.48)"
      : "rgba(255, 255, 255, 0.78)";
    for (const muscle of RECOVERY_MUSCLES) {
      const state = recoveryMap[muscle];
      const color = recoveryColorForState(state);
      for (const slug of RECOVERY_MUSCLE_TO_BODY_SLUGS[muscle]) {
        parts.push({
          slug: slug as Slug,
          color,
          styles: {
            fill: color,
            stroke: highlightStroke,
            strokeWidth: 0.75,
          },
        });
      }
    }
    return parts;
  }, [isDark, recoveryMap]);

  const recoveryStates = useMemo(
    () => RECOVERY_MUSCLES.map((muscle) => recoveryMap[muscle]),
    [recoveryMap],
  );
  const nonReadyStates = useMemo(
    () =>
      recoveryStates.filter(
        (state) =>
          state.stage === "recovering" || state.stage === "highlyFatigued",
      ),
    [recoveryStates],
  );
  const readyStates = useMemo(
    () => recoveryStates.filter((state) => isGoodToTrainStage(state.stage)),
    [recoveryStates],
  );
  const isAllReady = nonReadyStates.length === 0;

  // Two bodies must fit inside the horizontal padding of the card. The default
  // wrapper is 200px wide at scale 1; we leave a little gutter between them.
  const bodyScale = useMemo(() => {
    const horizontalPadding = 16 + 16; // screen padding both sides
    const gutter = 12;
    const available = Math.max(0, screenWidth - horizontalPadding - gutter);
    const perBody = available / 2;
    return Math.max(0.55, Math.min(0.95, perBody / 200));
  }, [screenWidth]);

  const defaultFill = isDark ? "#22201E" : "#E5ECF7";
  const defaultStroke = isDark ? "#3A3631" : "#C9D5E6";
  const isFeedbackDue = isStoredProgramFeedbackDue(
    storedProgram,
    new Date(now),
  );

  const openBuilder = (mode: CustomProgramGenerationMode) => {
    setBuilderGenerationMode(mode);
    setIsBuilderVisible(true);
  };

  const handleBuildPress = () => {
    if (!storedProgram) {
      openBuilder("restart");
      return;
    }
    Alert.alert(
      "Rebuild your program?",
      "Update keeps this training block going from your current week. Start over removes the remaining scheduled program workouts and begins again at Week 1.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Update current block",
          onPress: () => openBuilder("update"),
        },
        {
          text: "Start over",
          style: "destructive",
          onPress: () => openBuilder("restart"),
        },
      ],
    );
  };

  const handleGenerateProgram = async (config: CustomProgramConfig) => {
    if (!profile?.id || !onBuildCustomProgram) {
      throw new Error("Sign in before building a custom program.");
    }
    const result = await onBuildCustomProgram(config, {
      existingProgram: storedProgram,
      generationMode: builderGenerationMode,
    });
    const record: StoredCustomProgramRecord = {
      ...result,
      builtAt: new Date().toISOString(),
      feedback: null,
    };
    await storeCustomProgramRecord(profile.id, record);
    setStoredProgram(record);
    return result;
  };

  const openFeedback = () => {
    setFeedbackRating(null);
    setFeedbackWentWell("");
    setFeedbackChangeNext("");
    setIsFeedbackVisible(true);
  };

  const saveFeedback = () => {
    if (!profile?.id || !storedProgram) {
      setIsFeedbackVisible(false);
      return;
    }
    const nextRecord: StoredCustomProgramRecord = {
      ...storedProgram,
      feedback: {
        rating: feedbackRating,
        wentWell: feedbackWentWell.trim(),
        changeNext: feedbackChangeNext.trim(),
        submittedAt: new Date().toISOString(),
      },
    };
    setStoredProgram(nextRecord);
    setIsFeedbackVisible(false);
    void storeCustomProgramRecord(profile.id, nextRecord).catch(() => undefined);
  };

  const applyStageOverride = (muscle: RecoveryMuscle, stage: RecoveryStage) => {
    setStatePickerMuscle(null);
    const event: RecoveryOverrideEvent = {
      muscle,
      stage,
      overriddenAt: new Date().toISOString(),
    };
    setRecoveryOverrides((previous) => {
      const next = [...previous, event].slice(-200);
      void AsyncStorage.setItem(
        getRecoveryOverrideStorageKey(profile?.id),
        JSON.stringify(next),
      ).catch(() => undefined);
      return next;
    });
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: scrollBottomPad, paddingTop: contentTopInset },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {onBack ? (
        <View style={styles.headerRow}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onBack}
            style={({ pressed }) => [
              styles.headerSideSpacer,
              styles.headerCloseButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
          </Pressable>
          <View style={styles.titleBlock}>
            <Text style={styles.headerTitle}>Recovery</Text>
          </View>
          {isPro ? (
            <View style={styles.headerStatusSlot}>
              <View
                style={[
                  styles.statusChip,
                  {
                    borderColor: isAllReady ? "#22C55E55" : "#F9731655",
                    backgroundColor: isAllReady ? "#22C55E1F" : "#F973161F",
                  },
                ]}
              >
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: isAllReady ? "#22C55E" : "#F97316" },
                  ]}
                />
                <Text
                  style={[
                    styles.statusChipText,
                    { color: isAllReady ? "#22C55E" : "#F97316" },
                  ]}
                >
                  {isAllReady
                    ? `${readyStates.length} / ${RECOVERY_MUSCLES.length} ready`
                    : `${nonReadyStates.length} with fatigue`}
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.headerSideSpacer} />
          )}
        </View>
      ) : null}

      <ProLock
        locked={!isPro}
        minHeight={420}
        overlayPosition="top"
        onUnlock={() => promptUpgrade("recovery")}
        subtitle={proPitch.subtitle}
        themeMode={themeMode}
        title={proPitch.title}
      >
      {isAllReady ? (
        <AllFreshCard onStartWorkout={onStartWorkout} themeMode={themeMode} />
      ) : (
        <NeedsAttentionCard
          onOpenStatusModal={() => setIsDemandStatusModalOpen(true)}
          states={nonReadyStates}
          themeMode={themeMode}
        />
      )}

      <View style={styles.bodyCard}>
        <View style={styles.bodyRow}>
          <View style={styles.bodyColumn}>
            <Body
              data={bodyData}
              gender="male"
              side="front"
              scale={bodyScale}
              border={defaultStroke}
              defaultFill={defaultFill}
              defaultStroke={defaultStroke}
            />
            <Text style={styles.bodyCaption}>Front</Text>
          </View>
          <View style={styles.bodyColumn}>
            <Body
              data={bodyData}
              gender="male"
              side="back"
              scale={bodyScale}
              border={defaultStroke}
              defaultFill={defaultFill}
              defaultStroke={defaultStroke}
            />
            <Text style={styles.bodyCaption}>Back</Text>
          </View>
        </View>

        <View style={styles.gradientScaleWrap}>
          <LinearGradient
            colors={RECOVERY_GRADIENT_COLORS}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.gradientScaleBar}
          />
          <View style={styles.gradientScaleLabels}>
            {["Highly Fatigued", "Recovering", "Trainable", "Ready"].map((label) => (
              <Text key={label} style={styles.gradientScaleLabel}>{label}</Text>
            ))}
          </View>
        </View>
      </View>

      {readyStates.length > 0 ? (
        <ReadyToTrainCard
          onSelectMuscle={setStatePickerMuscle}
          states={readyStates}
          themeMode={themeMode}
        />
      ) : null}
      </ProLock>

      <View style={styles.tipsSection}>
        <View style={styles.tipsHeaderRow}>
          <View style={styles.tipsHeaderCopy}>
            <Text style={styles.tipsEyebrow}>RECOVERY TIPS</Text>
            <Text style={styles.tipsTitle}>{personalizedRecoveryPlan.headline}</Text>
          </View>
          {!isPro ? <ProBadge themeMode={themeMode} /> : null}
        </View>

        <ProLock
          locked={!isPro}
          minHeight={220}
          onUnlock={() => promptUpgrade("recovery_tips")}
          subtitle={recoveryTipsPitch.subtitle}
          themeMode={themeMode}
          title={recoveryTipsPitch.title}
        >
          <View style={styles.tipsPreviewCard}>
            <Text style={styles.tipsPreviewSummary}>{personalizedRecoveryPlan.summary}</Text>
            {personalizedRecoveryPlan.insights.slice(0, 2).map((insight) => (
              <View key={insight.id} style={styles.tipsPreviewRow}>
                <Ionicons color={accent} name="sparkles" size={15} />
                <View style={styles.tipsPreviewCopy}>
                  <Text style={styles.tipsPreviewLabel}>{insight.title}</Text>
                  <Text style={styles.tipsPreviewBody}>{insight.body}</Text>
                </View>
              </View>
            ))}
            {personalizedRecoveryPlan.tips.slice(0, 2).map((tip) => (
              <View key={tip.id} style={styles.tipsPreviewRow}>
                <Ionicons color={accent} name="checkmark-circle-outline" size={15} />
                <View style={styles.tipsPreviewCopy}>
                  <Text style={styles.tipsPreviewLabel}>{tip.title}</Text>
                  <Text style={styles.tipsPreviewBody}>{tip.body}</Text>
                </View>
              </View>
            ))}
          </View>
        </ProLock>

        <Pressable
          accessibilityRole="button"
          onPress={() => setIsPersonalizedRecoveryVisible(true)}
          style={({ pressed }) => [
            styles.tipsOpenButton,
            pressed ? styles.pressed : null,
          ]}
        >
          <Text style={styles.tipsOpenButtonText}>See all recovery tips</Text>
          <Ionicons color={accent} name="chevron-forward" size={16} />
        </Pressable>
      </View>

      <PersonalizedRecoveryTipsSheet
        isPro={isPro}
        onClose={() => setIsPersonalizedRecoveryVisible(false)}
        onPromptUpgrade={() => promptUpgrade("recovery_tips")}
        plan={personalizedRecoveryPlan}
        themeMode={themeMode}
        visible={isPersonalizedRecoveryVisible}
      />

      {profile ? (
        <CustomProgramBuilderModal
          initialConfig={storedProgram?.config ?? null}
          initialProgram={storedProgram}
          generationMode={builderGenerationMode}
          onClose={() => setIsBuilderVisible(false)}
          onGenerate={handleGenerateProgram}
          onOpenWorkouts={() => {
            setIsBuilderVisible(false);
            onOpenWorkouts?.();
          }}
          profile={profile}
          themeMode={themeMode}
          visible={isBuilderVisible}
        />
      ) : null}

      <ProgramFeedbackModal
        changeNext={feedbackChangeNext}
        onChangeNext={setFeedbackChangeNext}
        onClose={() => setIsFeedbackVisible(false)}
        onRebuild={() => {
          setIsFeedbackVisible(false);
          setIsBuilderVisible(true);
        }}
        onSave={saveFeedback}
        onSetRating={setFeedbackRating}
        onWentWell={setFeedbackWentWell}
        rating={feedbackRating}
        themeMode={themeMode}
        visible={isFeedbackVisible}
        wentWell={feedbackWentWell}
      />

      <RecoveryDemandStatusModal
        onClose={() => setIsDemandStatusModalOpen(false)}
        onSelect={(muscle, stage) => applyStageOverride(muscle, stage)}
        states={nonReadyStates}
        themeMode={themeMode}
        visible={isDemandStatusModalOpen}
      />

      <RecoveryStatePickerModal
        currentStage={
          statePickerMuscle ? recoveryMap[statePickerMuscle].stage : null
        }
        muscle={statePickerMuscle}
        onClose={() => setStatePickerMuscle(null)}
        onSelect={(stage) => {
          if (statePickerMuscle) {
            applyStageOverride(statePickerMuscle, stage);
          }
        }}
        themeMode={themeMode}
      />
    </ScrollView>
  );
}

function ProgramBuilderCard({
  isFeedbackDue,
  onBuild,
  onFeedback,
  record,
  themeMode,
}: {
  isFeedbackDue: boolean;
  onBuild: () => void;
  onFeedback: () => void;
  record: StoredCustomProgramRecord | null;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createProgramCardStyles(theme);
  const summary = record
    ? `${record.config.frequency} days/week • ${getProgramSplitLabel(
        record.config.frequency,
      )}`
    : "Multi-month program, built from your goals.";

  return (
    <View style={styles.card}>
      <View style={styles.iconBubble}>
        <MaterialCommunityIcons
          color={theme.colors.surface}
          name="target"
          size={22}
        />
      </View>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>Custom Program</Text>
        <Text style={styles.title}>Build Custom Program Based on My Goals</Text>
        <Text style={styles.body}>{summary}</Text>
        {record ? (
          <Text style={styles.meta}>
            {formatScheduleDateLabel(record.startDateIso)} to{" "}
            {formatScheduleDateLabel(record.endDateIso)} •{" "}
            {formatProgramScheduleLabel(record.config)}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {isFeedbackDue ? (
          <Pressable onPress={onFeedback} style={styles.secondaryButton}>
            <Ionicons
              color={theme.colors.primary}
              name="chatbubble-ellipses-outline"
              size={16}
            />
            <Text style={styles.secondaryButtonText}>Feedback</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onBuild} style={styles.primaryButton}>
          <Ionicons color={theme.colors.surface} name="calendar" size={16} />
          <Text style={styles.primaryButtonText}>
            {record ? "Rebuild" : "Build"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ProgramFeedbackModal({
  changeNext,
  onChangeNext,
  onClose,
  onRebuild,
  onSave,
  onSetRating,
  onWentWell,
  rating,
  themeMode,
  visible,
  wentWell,
}: {
  changeNext: string;
  onChangeNext: (value: string) => void;
  onClose: () => void;
  onRebuild: () => void;
  onSave: () => void;
  onSetRating: (value: number) => void;
  onWentWell: (value: string) => void;
  rating: number | null;
  themeMode: ThemeMode;
  visible: boolean;
  wentWell: string;
}) {
  const theme = getTheme(themeMode);
  const styles = createFeedbackStyles(theme);

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Pressable onPress={onClose} style={styles.closeButton} hitSlop={8}>
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>
          <Text style={styles.eyebrow}>Training Block</Text>
          <Text style={styles.title}>How did this training block go?</Text>
          <View style={styles.ratingRow}>
            {[1, 2, 3, 4, 5].map((value) => {
              const active = rating === value;
              return (
                <Pressable
                  key={value}
                  onPress={() => onSetRating(value)}
                  style={[
                    styles.ratingButton,
                    active ? styles.ratingButtonActive : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.ratingText,
                      active ? styles.ratingTextActive : null,
                    ]}
                  >
                    {value}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            multiline
            onChangeText={onWentWell}
            placeholder="What went well?"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.input}
            value={wentWell}
          />
          <TextInput
            multiline
            onChangeText={onChangeNext}
            placeholder="What would you change?"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.input}
            value={changeNext}
          />
          <View style={styles.actionRow}>
            <Pressable onPress={onRebuild} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Rebuild</Text>
            </Pressable>
            <Pressable onPress={onSave} style={styles.primaryButton}>
              <Text style={styles.primaryButtonText}>Save feedback</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// Stacks LinearGradients at 8 evenly-spaced angles. Each one fades
// transparent → color → transparent through the same center point, so the
// center receives every layer's contribution while the edges only catch a
// few — producing a smooth radial fall-off with no sharp rings.
// Must live OUTSIDE any overflow:hidden container so it isn't clipped.
const GLOW_ANGLE_COUNT = 8;
const GLOW_ANGLES = Array.from({ length: GLOW_ANGLE_COUNT }, (_, i) => {
  const rad = (i * Math.PI) / GLOW_ANGLE_COUNT;
  return {
    start: { x: 0.5 - 0.5 * Math.cos(rad), y: 0.5 - 0.5 * Math.sin(rad) },
    end:   { x: 0.5 + 0.5 * Math.cos(rad), y: 0.5 + 0.5 * Math.sin(rad) },
  };
});

function RadialGlow({ color }: { color: string }) {
  const glowColors = [`${color}00`, `${color}38`, `${color}00`] as const;
  return (
    <View pointerEvents="none" style={radialGlowStyles.container}>
      {GLOW_ANGLES.map((angle, i) => (
        <LinearGradient
          key={i}
          colors={glowColors}
          start={angle.start}
          end={angle.end}
          style={StyleSheet.absoluteFill}
        />
      ))}
    </View>
  );
}

const radialGlowStyles = StyleSheet.create({
  container: {
    position: "absolute",
    // Extend beyond the card bounds so the gradient covers the full card area.
    top: 0,
    left: -20,
    right: -20,
    bottom: 0,
    zIndex: 0,
  },
});

function AllFreshCard({
  onStartWorkout,
  themeMode,
}: {
  onStartWorkout?: () => void;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createRecoverySummaryStyles(theme);
  const FRESH_GREEN = "#22C55E";

  return (
    <View style={styles.allFreshCard}>
      <View style={styles.freshIconCircle}>
        <Ionicons color={FRESH_GREEN} name="checkmark" size={18} />
      </View>
      <View style={styles.allFreshCopy}>
        <Text style={styles.allFreshTitle}>All muscles ready</Text>
        <Text numberOfLines={2} style={styles.allFreshSubtitle}>
          Nothing left to recover.
        </Text>
      </View>
      {onStartWorkout ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start a workout"
          onPress={onStartWorkout}
          style={({ pressed }) => [
            styles.startWorkoutButton,
            pressed ? styles.startWorkoutButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.surface} name="add" size={15} />
          <Text style={styles.startWorkoutText}>Start</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function NeedsAttentionCard({
  onOpenStatusModal,
  states,
  themeMode,
}: {
  onOpenStatusModal: () => void;
  states: MuscleRecoveryState[];
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createRecoverySummaryStyles(theme);

  return (
    <View style={styles.needsCard}>
      <View style={styles.needsHeader}>
        <View style={styles.summaryCopy}>
          <Text style={styles.summaryTitle}>Recovery demand</Text>
          <Text style={styles.summarySubtitle}>
            From your logged training. Harder sessions need more recovery.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change recovery status for demand muscles"
          onPress={onOpenStatusModal}
          style={({ pressed }) => [
            styles.changeStatusHeaderButton,
            pressed ? styles.changeStatusHeaderButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.primary} name="options-outline" size={15} />
          <Text style={styles.changeStatusHeaderText}>Change status</Text>
        </Pressable>
      </View>
      <View style={styles.bars}>
        {states.map((state) => (
          <RecoveryBar
            key={state.muscle}
            state={state}
            themeMode={themeMode}
          />
        ))}
      </View>
    </View>
  );
}

const READY_UPPER_BODY_MUSCLES: readonly RecoveryMuscle[] = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "abs",
];

const READY_LOWER_BODY_MUSCLES: readonly RecoveryMuscle[] = [
  "quads",
  "adductors",
  "hamstrings",
  "glutes",
  "calves",
];

function readyBadgeLabel(state: MuscleRecoveryState): string {
  if (state.stage === "trainable") {
    return "Trainable";
  }
  if (state.overrideAt) {
    return "Ready";
  }
  return "Ready";
}

function MuscleReadyList({
  onSelectMuscle,
  states,
  styles,
  themeMode,
}: {
  onSelectMuscle: (muscle: RecoveryMuscle) => void;
  states: MuscleRecoveryState[];
  styles: ReturnType<typeof createRecoverySummaryStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);

  return (
    <View>
      {states.map((state, index) => {
        const stageColor = RECOVERY_STAGE_META[state.stage].color;
        return (
          <View key={state.muscle}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Change recovery status for ${RECOVERY_MUSCLE_LABELS[state.muscle]}`}
              onPress={() => onSelectMuscle(state.muscle)}
              style={({ pressed }) => [
                styles.readyListRow,
                pressed ? styles.readyListRowPressed : null,
              ]}
            >
              <Text style={styles.readyListMuscle}>
                {RECOVERY_MUSCLE_LABELS[state.muscle]}
              </Text>
              <View
                style={[
                  styles.readyListBadge,
                  {
                    backgroundColor:
                      theme.mode === "dark"
                        ? `${stageColor}20`
                        : `${stageColor}16`,
                  },
                ]}
              >
                <Text style={[styles.readyListBadgeText, { color: stageColor }]}>
                  {readyBadgeLabel(state)}
                </Text>
              </View>
            </Pressable>
            {index < states.length - 1 ? (
              <View style={styles.readyListDivider} />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function ReadyToTrainCard({
  onSelectMuscle,
  states,
  themeMode,
}: {
  onSelectMuscle: (muscle: RecoveryMuscle) => void;
  states: MuscleRecoveryState[];
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createRecoverySummaryStyles(theme);

  const stateByMuscle = useMemo(
    () => new Map(states.map((state) => [state.muscle, state])),
    [states],
  );

  const upperStates = READY_UPPER_BODY_MUSCLES.flatMap((muscle) => {
    const state = stateByMuscle.get(muscle);
    return state ? [state] : [];
  });
  const lowerStates = READY_LOWER_BODY_MUSCLES.flatMap((muscle) => {
    const state = stateByMuscle.get(muscle);
    return state ? [state] : [];
  });

  return (
    <View style={styles.readyCard}>
      <View style={styles.readyHeader}>
        <View style={styles.readyTitleRow}>
          <View style={styles.readyDot} />
          <Text style={styles.readyTitle}>Ready to train</Text>
        </View>
      </View>

      <View style={styles.readySections}>
        {upperStates.length > 0 ? (
          <View style={styles.readySection}>
            <Text style={styles.readySectionLabel}>Upper body</Text>
            <MuscleReadyList
              onSelectMuscle={onSelectMuscle}
              states={upperStates}
              styles={styles}
              themeMode={themeMode}
            />
          </View>
        ) : null}

        {lowerStates.length > 0 ? (
          <View style={styles.readySection}>
            <Text style={styles.readySectionLabel}>Lower body</Text>
            <MuscleReadyList
              onSelectMuscle={onSelectMuscle}
              states={lowerStates}
              styles={styles}
              themeMode={themeMode}
            />
          </View>
        ) : null}
      </View>

      <Text style={styles.readyConfidenceHint}>
        Tap a group to set its status.
      </Text>
    </View>
  );
}

function RecoveryBar({
  state,
  themeMode,
}: {
  state: MuscleRecoveryState;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createBarStyles(theme);
  const meta = RECOVERY_STAGE_META[state.stage];
  const label = RECOVERY_MUSCLE_LABELS[state.muscle];
  const percent = Math.round(state.percent);
  const barColor = recoveryColorForState(state);

  return (
    <View style={styles.row}>
      <View style={styles.rowHeader}>
        <Text style={styles.muscle}>{label}</Text>
        <View style={styles.stagePill}>
          <View style={[styles.stageDot, { backgroundColor: barColor }]} />
          <Text style={[styles.stageLabel, { color: barColor }]}>
            {meta.label}
          </Text>
        </View>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${percent}%`, backgroundColor: barColor }]} />
      </View>
    </View>
  );
}

function RecoveryDemandStatusModal({
  onClose,
  onSelect,
  states,
  themeMode,
  visible,
}: {
  onClose: () => void;
  onSelect: (muscle: RecoveryMuscle, stage: RecoveryStage) => void;
  states: MuscleRecoveryState[];
  themeMode: ThemeMode;
  visible: boolean;
}) {
  const theme = getTheme(themeMode);
  const styles = createDemandStatusModalStyles(theme);
  const [expandedMuscle, setExpandedMuscle] = useState<RecoveryMuscle | null>(null);

  useEffect(() => {
    if (!visible) {
      setExpandedMuscle(null);
    }
  }, [visible]);

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.card} onPress={() => undefined}>
          <Pressable onPress={onClose} style={styles.closeButton} hitSlop={8}>
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>
          <Text style={styles.eyebrow}>Recovery demand</Text>
          <Text style={styles.title}>Change muscle status</Text>
          <Text style={styles.subtitle}>
            Tap a muscle group below to update how recovered it feels.
          </Text>
          <ScrollView
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            style={styles.list}
          >
            {states.map((state) => {
              const label = RECOVERY_MUSCLE_LABELS[state.muscle];
              const meta = RECOVERY_STAGE_META[state.stage];
              const barColor = percentToRecoveryColor(Math.round(state.percent));
              const expanded = expandedMuscle === state.muscle;

              return (
                <View key={state.muscle} style={styles.muscleBlock}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    onPress={() =>
                      setExpandedMuscle((current) =>
                        current === state.muscle ? null : state.muscle,
                      )
                    }
                    style={({ pressed }) => [
                      styles.muscleRow,
                      expanded ? styles.muscleRowExpanded : null,
                      pressed ? styles.muscleRowPressed : null,
                    ]}
                  >
                    <View style={styles.muscleRowCopy}>
                      <Text style={styles.muscleRowLabel}>{label}</Text>
                      <View style={styles.stagePill}>
                        <View
                          style={[styles.stageDot, { backgroundColor: barColor }]}
                        />
                        <Text style={[styles.stageLabel, { color: barColor }]}>
                          {meta.label}
                        </Text>
                      </View>
                    </View>
                    <Ionicons
                      color={theme.colors.textMuted}
                      name={expanded ? "chevron-up" : "chevron-down"}
                      size={18}
                    />
                  </Pressable>
                  {expanded ? (
                    <View style={styles.stageOptions}>
                      {RECOVERY_STAGE_ORDER.map((stage) => {
                        const stageMeta = RECOVERY_STAGE_META[stage];
                        const active = stage === state.stage;
                        return (
                          <Pressable
                            key={stage}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            onPress={() => {
                              onSelect(state.muscle, stage);
                              setExpandedMuscle(null);
                            }}
                            style={[
                              styles.stageOption,
                              active ? styles.stageOptionActive : null,
                            ]}
                          >
                            <View
                              style={[
                                styles.stageOptionDot,
                                { backgroundColor: stageMeta.color },
                              ]}
                            />
                            <View style={styles.stageOptionCopy}>
                              <Text style={styles.stageOptionLabel}>
                                {stageMeta.label}
                              </Text>
                              <Text style={styles.stageOptionBody}>
                                {stageMeta.body}
                              </Text>
                            </View>
                            {active ? (
                              <Ionicons
                                color={theme.colors.primary}
                                name="checkmark-circle"
                                size={20}
                              />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function RecoveryStatePickerModal({
  currentStage,
  muscle,
  onClose,
  onSelect,
  themeMode,
}: {
  currentStage: RecoveryStage | null;
  muscle: RecoveryMuscle | null;
  onClose: () => void;
  onSelect: (stage: RecoveryStage) => void;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStatePickerStyles(theme);

  return (
    <Modal
      animationType="slide"
      transparent
      visible={muscle != null}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close recovery status"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>
              {muscle ? RECOVERY_MUSCLE_LABELS[muscle] : ""}
            </Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={20} />
            </Pressable>
          </View>
          <View style={styles.options}>
            {RECOVERY_STAGE_ORDER.map((stage, index) => {
              const meta = RECOVERY_STAGE_META[stage];
              const active = stage === currentStage;
              return (
                <Pressable
                  key={stage}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelect(stage)}
                  style={[
                    styles.option,
                    index > 0 ? styles.optionDivider : null,
                    active ? styles.optionActive : null,
                  ]}
                >
                  <View
                    style={[styles.optionDot, { backgroundColor: meta.color }]}
                  />
                  <Text style={styles.optionLabel}>{meta.label}</Text>
                  {active ? (
                    <Ionicons
                      color={theme.colors.primary}
                      name="checkmark"
                      size={18}
                    />
                  ) : (
                    <View style={styles.optionCheckPlaceholder} />
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      gap: 8,
    },
    tipsSection: {
      marginTop: 8,
      gap: 10,
    },
    tipsHeaderRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 2,
    },
    tipsHeaderCopy: {
      flex: 1,
      gap: 4,
    },
    tipsEyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
    },
    tipsTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.3,
    },
    tipsPreviewCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 10,
    },
    tipsPreviewSummary: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    tipsPreviewRow: {
      flexDirection: "row",
      gap: 10,
    },
    tipsPreviewCopy: {
      flex: 1,
      gap: 2,
    },
    tipsPreviewLabel: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    tipsPreviewBody: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    tipsOpenButton: {
      minHeight: 48,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      ...theme.shadows.card,
    },
    tipsOpenButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 2,
      marginBottom: 8,
    },
    headerSideSpacer: {
      width: 40,
    },
    headerStatusSlot: {
      alignItems: "flex-end",
      justifyContent: "center",
      minWidth: 40,
    },
    headerCloseButton: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    titleBlock: {
      flex: 1,
      alignItems: "center",
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    statusChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: 999,
      borderWidth: 1,
    },
    statusDot: {
      width: 5,
      height: 5,
      borderRadius: 999,
    },
    statusChipText: {
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    eyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.4,
    },
    pressed: {
      opacity: 0.75,
    },
    bodyCardWrapper: {
      position: "relative",
    },
    bodyCard: {
      borderRadius: 26,
      backgroundColor: theme.mode === "dark" ? "#141414" : theme.colors.surface,
      paddingTop: 20,
      paddingBottom: 18,
      paddingHorizontal: 16,
      gap: 16,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.card,
    },
    bodyRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "center",
      gap: 12,
    },
    bodyColumn: {
      alignItems: "center",
      gap: 6,
    },
    bodyCaption: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    gradientScaleWrap: {
      gap: 8,
    },
    gradientScaleBar: {
      height: 7,
      borderRadius: 999,
    },
    gradientScaleLabels: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    gradientScaleLabel: {
      fontSize: 10.5,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      color: theme.colors.textMuted,
      letterSpacing: 0.2,
    },
  });

const createRecoverySummaryStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    allFreshCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 20,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    freshIconCircle: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(34, 197, 94, 0.14)" : "rgba(34, 197, 94, 0.1)",
      flexShrink: 0,
    },
    allFreshCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
      paddingRight: 4,
    },
    allFreshTitle: {
      fontSize: 16,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      letterSpacing: -0.3,
    },
    allFreshSubtitle: {
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textSecondary,
    },
    startWorkoutButton: {
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    startWorkoutButtonPressed: {
      opacity: 0.82,
      transform: [{ scale: 0.98 }],
    },
    startWorkoutText: {
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.surface,
      letterSpacing: -0.1,
    },
    needsCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingVertical: 20,
      paddingHorizontal: 18,
      gap: 16,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    readyCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 16,
      gap: 18,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    summaryCopy: {
      flex: 1,
      gap: 3,
    },
    summaryTitle: {
      fontSize: 18,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
    },
    summarySubtitle: {
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textSecondary,
    },
    needsHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    bars: {
      gap: 12,
    },
    changeStatusHeaderButton: {
      minHeight: 36,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexShrink: 0,
    },
    changeStatusHeaderButtonPressed: {
      opacity: 0.7,
    },
    changeStatusHeaderText: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    readyHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    readyTitleRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    readyDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      backgroundColor: theme.colors.success,
    },
    readyTitle: {
      fontSize: 16,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
    },
    readyConfidenceHint: {
      marginTop: 2,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textMuted,
    },
    readySections: {
      gap: 22,
    },
    readySection: {
      gap: 10,
    },
    readySectionLabel: {
      fontSize: 10,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    readyListRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      paddingVertical: 14,
      minHeight: 48,
    },
    readyListRowPressed: {
      opacity: 0.65,
    },
    readyListMuscle: {
      flex: 1,
      fontSize: 16,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      letterSpacing: -0.3,
    },
    readyListBadge: {
      flexShrink: 0,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
    },
    readyListBadgeText: {
      fontSize: 10,
      lineHeight: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    readyListDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
    },
  });

const createBarStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      gap: 12,
      paddingVertical: 16,
      paddingHorizontal: 16,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? theme.colors.surfaceMuted
          : theme.colors.background,
    },
    rowHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    muscle: {
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      color: theme.colors.textPrimary,
    },
    stagePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    stageDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    stageLabel: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    track: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      overflow: "hidden",
    },
    fill: {
      height: "100%",
      borderRadius: 999,
    },
  });

const createDemandStatusModalStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.overlay,
      padding: 22,
    },
    card: {
      width: "100%",
      maxWidth: 390,
      maxHeight: "86%",
      borderRadius: 26,
      backgroundColor: theme.colors.surface,
      padding: 20,
      gap: 10,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      right: 14,
      top: 14,
      zIndex: 2,
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.3,
      textTransform: "uppercase",
      paddingRight: 34,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 29,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      paddingRight: 28,
    },
    subtitle: {
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textSecondary,
      marginBottom: 4,
    },
    list: {
      flexGrow: 0,
    },
    listContent: {
      gap: 10,
      paddingBottom: 4,
    },
    muscleBlock: {
      gap: 8,
    },
    muscleRow: {
      minHeight: 54,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    muscleRowExpanded: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surface : theme.colors.background,
    },
    muscleRowPressed: {
      opacity: 0.7,
    },
    muscleRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 6,
    },
    muscleRowLabel: {
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
    },
    stagePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    stageDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    stageLabel: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    stageOptions: {
      gap: 8,
      paddingLeft: 4,
    },
    stageOption: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 58,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    stageOptionActive: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surface : theme.colors.background,
    },
    stageOptionDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
    },
    stageOptionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    stageOptionLabel: {
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
    },
    stageOptionBody: {
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textSecondary,
    },
  });

const createStatePickerStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    sheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingBottom: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.border,
      marginTop: 10,
      marginBottom: 6,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 12,
      gap: 12,
    },
    closeButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    options: {
      marginHorizontal: 20,
      borderRadius: 16,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 50,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    optionDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    optionActive: {
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surface : theme.colors.background,
    },
    optionDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },
    optionLabel: {
      flex: 1,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      color: theme.colors.textPrimary,
      letterSpacing: -0.2,
    },
    optionCheckPlaceholder: {
      width: 18,
    },
  });

const createProgramCardStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      borderRadius: 24,
      backgroundColor: theme.colors.primary,
      padding: 18,
      gap: 14,
      ...theme.shadows.primary,
    },
    iconBubble: {
      width: 42,
      height: 42,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
    },
    copy: {
      gap: 5,
    },
    eyebrow: {
      color: theme.colors.surface,
      opacity: 0.78,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.surface,
      fontSize: 22,
      lineHeight: 27,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    body: {
      color: theme.colors.surface,
      opacity: 0.88,
      fontSize: 14,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    meta: {
      color: theme.colors.surface,
      opacity: 0.72,
      fontSize: 12,
      lineHeight: 17,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      flexWrap: "wrap",
    },
    primaryButton: {
      minHeight: 44,
      borderRadius: 16,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.25)",
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    secondaryButton: {
      minHeight: 44,
      borderRadius: 16,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
      backgroundColor: theme.colors.surface,
    },
    secondaryButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });

const createFeedbackStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.overlay,
      padding: 22,
    },
    card: {
      width: "100%",
      maxWidth: 390,
      borderRadius: 26,
      backgroundColor: theme.colors.surface,
      padding: 20,
      gap: 13,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      right: 14,
      top: 14,
      zIndex: 2,
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.3,
      textTransform: "uppercase",
      paddingRight: 34,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 29,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      paddingRight: 28,
    },
    ratingRow: {
      flexDirection: "row",
      gap: 8,
    },
    ratingButton: {
      width: 42,
      height: 42,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    ratingButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    ratingText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    ratingTextActive: {
      color: theme.colors.surface,
    },
    input: {
      minHeight: 86,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 19,
      textAlignVertical: "top",
    },
    actionRow: {
      flexDirection: "row",
      gap: 10,
    },
    primaryButton: {
      flex: 1,
      minHeight: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    secondaryButton: {
      minHeight: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    secondaryButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
