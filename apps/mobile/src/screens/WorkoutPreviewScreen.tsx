import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MutableRefObject,
} from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ScrollViewProps,
} from "react-native";
import {
  NestableDraggableFlatList,
  NestableScrollContainer,
  type RenderItemParams,
} from "react-native-draggable-flatlist";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../components/LocalizedText";
import { useScreenTopInset } from "../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import Body, {
  type ExtendedBodyPart,
  type Slug,
} from "react-native-body-highlighter";

import { ExerciseThumb } from "../components/workout/ExerciseThumb";
import { ExerciseFormGuide } from "../components/workout/ExerciseFormGuide";
import { ExercisePickerSheet } from "../components/ExercisePickerSheet";
import { WorkoutPreviewExerciseMenu } from "../components/workout/WorkoutPreviewExerciseMenu";
import { useNestableScrollContainerContext } from "../lib/nestableScrollContext";
import { titleCase } from "../lib/fitfo";
import {
  MUSCLE_GROUP_LABELS,
  getMuscleGroupsForPlan,
} from "../lib/muscleGroups";
import {
  RECOVERY_MUSCLE_LABELS,
  RECOVERY_MUSCLE_TO_BODY_SLUGS,
  inferRecoveryMuscleHitsFromWorkout,
  type RecoveryMuscleHit,
} from "../lib/recovery";
import { coachingRoutinePreviewSubtitle } from "../lib/coachingProgramPlan";
import { useEntitlements } from "../context/EntitlementsContext";
import { canAddWorkoutExercise } from "../lib/freemium";
import { countWorkoutPlanSets, estimateWorkoutMinutes } from "../lib/workoutDuration";
import { getTheme, type ThemeMode } from "../theme";
import type {
  SavedRoutinePreview,
  WorkoutExercise,
  WorkoutPlan,
} from "../types";

const DIRECT_MUSCLE_COLOR = "#EF4444";
const SECONDARY_MUSCLE_COLOR = "#F97316";

interface WorkoutPreviewScreenProps {
  onBack: () => void;
  onBegin: (routine: SavedRoutinePreview) => void;
  onBeginMeasured?: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null) => void;
  routine: SavedRoutinePreview;
  /** When set, coach-assigned workouts show attribution instead of program name. */
  coachName?: string | null;
  themeMode?: ThemeMode;
  accessToken?: string | null;
  userId?: string | null;
}

function createDefaultWorkoutPlan(title: string): WorkoutPlan {
  return {
    title,
    workout_type: "custom",
    muscle_groups: [],
    equipment: [],
    blocks: [{ name: null, exercises: [] }],
    notes: null,
  };
}

function ensurePlanHasBlock(plan: WorkoutPlan): WorkoutPlan {
  if (plan.blocks.length > 0) {
    return plan;
  }

  return {
    ...plan,
    blocks: [{ name: null, exercises: [] }],
  };
}

function appendExerciseToPlan(
  plan: WorkoutPlan,
  exercise: WorkoutExercise,
): WorkoutPlan {
  const nextPlan = ensurePlanHasBlock(plan);
  const blockIndex = Math.max(0, nextPlan.blocks.length - 1);
  const block = nextPlan.blocks[blockIndex];

  return {
    ...nextPlan,
    blocks: nextPlan.blocks.map((entry, index) =>
      index === blockIndex
        ? {
            ...block,
            exercises: [...(block.exercises || []), exercise],
          }
        : entry,
    ),
  };
}

function listExercisesFromPlan(plan: WorkoutPlan | null | undefined): WorkoutExercise[] {
  if (!plan) {
    return [];
  }
  return (plan.blocks || []).flatMap((block) => block.exercises || []);
}

function applyExerciseListToPlan(
  plan: WorkoutPlan,
  exercises: WorkoutExercise[],
): WorkoutPlan {
  const next = ensurePlanHasBlock(plan);
  const blockName = next.blocks[0]?.name ?? null;
  return {
    ...next,
    blocks: [{ name: blockName, exercises }],
  };
}

function replaceExerciseAtIndex(
  plan: WorkoutPlan,
  index: number,
  nextExercise: WorkoutExercise,
): WorkoutPlan {
  const exercises = listExercisesFromPlan(plan);
  if (index < 0 || index >= exercises.length) {
    return plan;
  }
  const updated = exercises.map((exercise, idx) =>
    idx === index ? nextExercise : exercise,
  );
  return applyExerciseListToPlan(plan, updated);
}

function removeExerciseAtIndex(plan: WorkoutPlan, index: number): WorkoutPlan {
  const exercises = listExercisesFromPlan(plan);
  if (index < 0 || index >= exercises.length) {
    return plan;
  }
  return applyExerciseListToPlan(
    plan,
    exercises.filter((_, idx) => idx !== index),
  );
}

function NestableOuterScrollRecovery({
  recoverRef,
}: {
  recoverRef: MutableRefObject<(() => void) | null>;
}) {
  const context = useNestableScrollContainerContext();
  useEffect(() => {
    recoverRef.current = () => {
      context?.setOuterScrollEnabled(true);
    };
    return () => {
      recoverRef.current = null;
    };
  }, [context, recoverRef]);
  return null;
}

function PreviewNestableScroll({
  children,
  contentContainerStyle,
  ...props
}: ScrollViewProps) {
  const recoverOuterScrollRef = useRef<(() => void) | null>(null);
  const recoverOuterScroll = useCallback(() => {
    recoverOuterScrollRef.current?.();
  }, []);

  return (
    <NestableScrollContainer
      {...props}
      contentContainerStyle={contentContainerStyle}
      onScrollEndDrag={(event) => {
        recoverOuterScroll();
        props.onScrollEndDrag?.(event);
      }}
      onMomentumScrollEnd={(event) => {
        recoverOuterScroll();
        props.onMomentumScrollEnd?.(event);
      }}
      onTouchEnd={recoverOuterScroll}
    >
      <NestableOuterScrollRecovery recoverRef={recoverOuterScrollRef} />
      {children}
    </NestableScrollContainer>
  );
}

function PreviewDraggableExerciseList({
  onDragBegin,
  onDragEnd,
  ...props
}: ComponentProps<typeof NestableDraggableFlatList<WorkoutExercise>>) {
  const context = useNestableScrollContainerContext();

  return (
    <NestableDraggableFlatList
      {...props}
      scrollEnabled={false}
      simultaneousHandlers={context?.scrollableRef}
      onDragBegin={(index) => {
        context?.setOuterScrollEnabled(false);
        onDragBegin?.(index);
      }}
      onDragEnd={(params) => {
        context?.setOuterScrollEnabled(true);
        onDragEnd?.(params);
      }}
    />
  );
}

function formatDurationSeconds(totalSeconds: number): string {
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (seconds === 0) {
    return `${minutes}m`;
  }
  return `${minutes}m ${seconds}s`;
}

function formatExerciseMeta(exercise: WorkoutExercise): string {
  if (exercise.duration_sec != null) {
    return formatDurationSeconds(exercise.duration_sec);
  }

  const parts: string[] = [];
  if (exercise.sets != null) {
    parts.push(`${exercise.sets} sets`);
  }
  if (exercise.reps != null) {
    parts.push(`${exercise.reps} reps`);
  }
  return parts.join(" · ") || "Follow coach notes";
}

function shouldShowDescription(description: string): boolean {
  const trimmed = description.trim();
  if (!trimmed) {
    return false;
  }
  if (/imported from the .+ demo reel during onboarding/i.test(trimmed)) {
    return false;
  }
  if (/practice session restarted from your log/i.test(trimmed)) {
    return false;
  }
  if (/^add exercises/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function WorkoutPreviewScreen({
  onBack,
  onBegin,
  onBeginMeasured,
  routine: initialRoutine,
  coachName = null,
  themeMode = "light",
  accessToken = null,
  userId = null,
}: WorkoutPreviewScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(0);
  const safeBottom = Math.max(insets.bottom, 8);
  const footerBottomInset = safeBottom + 16;
  const accent = theme.colors.primary;
  const beginMeasureRef = useRef<View | null>(null);
  const { isPro, promptUpgrade } = useEntitlements();
  const { width: screenWidth } = useWindowDimensions();
  const [routine, setRoutine] = useState(initialRoutine);
  const [isExercisePickerVisible, setIsExercisePickerVisible] = useState(false);
  const [substituteExerciseIndex, setSubstituteExerciseIndex] = useState<number | null>(
    null,
  );
  const [menuExerciseIndex, setMenuExerciseIndex] = useState<number | null>(null);
  const [formGuideExercise, setFormGuideExercise] = useState<string | null>(null);

  useEffect(() => {
    setRoutine(initialRoutine);
  }, [initialRoutine.id]);

  const plan = routine.workoutPlan;
  const lockedUntilLabel = (() => {
    const raw = routine.startLockedUntil;
    if (!raw) return null;
    const when = new Date(`${String(raw).slice(0, 10)}T12:00:00`);
    if (Number.isNaN(when.getTime())) return null;
    return when.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  })();
  const isStartLocked = Boolean(lockedUntilLabel);
  const muscleGroups = getMuscleGroupsForPlan(plan);
  const muscleLineLabel = muscleGroups
    .map((group) => MUSCLE_GROUP_LABELS[group])
    .join(" · ");
  const showMuscleLine =
    muscleGroups.length > 0 &&
    muscleLineLabel.trim().toLowerCase() !== routine.title.trim().toLowerCase();
  const muscleHits = useMemo(
    () => inferRecoveryMuscleHitsFromWorkout(plan),
    [plan],
  );
  const targetedMuscles = useMemo(
    () => muscleHits.map((hit) => hit.muscle),
    [muscleHits],
  );
  const equipment = (plan?.equipment || []).filter(
    (item): item is string => Boolean(item && item.trim()),
  );
  const estimatedMinutes = estimateWorkoutMinutes(routine.workoutPlan);

  const exercises = useMemo(
    () => listExercisesFromPlan(plan),
    [plan],
  );

  const menuExercise =
    menuExerciseIndex != null ? exercises[menuExerciseIndex] ?? null : null;
  const substituteExercise =
    substituteExerciseIndex != null
      ? exercises[substituteExerciseIndex] ?? null
      : null;

  const totalSets = countWorkoutPlanSets(plan);
  const defaultBodyFill = theme.mode === "dark" ? "#211F1C" : "#E7EDF7";
  const defaultBodyStroke = theme.mode === "dark" ? "#3A3631" : "#C9D5E6";
  const muscleBodyScale = useMemo(() => {
    const screenPadding = 40;
    const cardPadding = 28;
    const bodyGap = 14;
    const available = Math.max(0, screenWidth - screenPadding - cardPadding - bodyGap);
    return Math.max(0.48, Math.min(0.66, available / 2 / 200));
  }, [screenWidth]);
  const muscleBodyData = useMemo<ExtendedBodyPart[]>(() => {
    const highlightStroke =
      theme.mode === "dark"
        ? "rgba(0, 0, 0, 0.52)"
        : "rgba(255, 255, 255, 0.84)";
    const bySlug = new Map<string, ExtendedBodyPart>();
    for (const hit of muscleHits) {
      const color =
        hit.role === "direct" ? DIRECT_MUSCLE_COLOR : SECONDARY_MUSCLE_COLOR;
      const existingPriority = hit.role === "direct" ? 2 : 1;
      for (const slug of RECOVERY_MUSCLE_TO_BODY_SLUGS[hit.muscle]) {
        const existing = bySlug.get(slug);
        const previousPriority =
          existing?.color === DIRECT_MUSCLE_COLOR ? 2 : existing ? 1 : 0;
        if (previousPriority > existingPriority) {
          continue;
        }
        bySlug.set(slug, {
          slug: slug as Slug,
          color,
          styles: {
            fill: color,
            stroke: highlightStroke,
            strokeWidth: 0.8,
          },
        });
      }
    }
    return Array.from(bySlug.values());
  }, [muscleHits, theme.mode]);

  const statPills = [
    estimatedMinutes != null && Number.isFinite(estimatedMinutes)
      ? `~${estimatedMinutes} min`
      : null,
    exercises.length > 0 ? `${exercises.length} exercises` : null,
    totalSets > 0 ? `${totalSets} sets` : null,
  ].filter((value): value is string => Boolean(value));

  const previewSubtitle = coachingRoutinePreviewSubtitle(routine, coachName);
  const showDescription = shouldShowDescription(previewSubtitle ?? "");
  const coachNote = plan?.coach_note?.trim() || "";

  const existingExerciseNames = useMemo(
    () => exercises.map((exercise) => exercise.name),
    [exercises],
  );
  const substituteExcludeNames = useMemo(() => {
    if (!substituteExercise) {
      return existingExerciseNames;
    }
    return existingExerciseNames.filter((name) => name !== substituteExercise.name);
  }, [existingExerciseNames, substituteExercise]);
  const canAddExercise = canAddWorkoutExercise(exercises.length, isPro);

  const handleOpenExercisePicker = () => {
    if (!canAddExercise) {
      promptUpgrade("exercise_limit");
      return;
    }
    setIsExercisePickerVisible(true);
  };

  const handleExercisePicked = (exercise: WorkoutExercise) => {
    handleExercisesPicked([exercise]);
  };

  const handleExercisesPicked = (incoming: WorkoutExercise[]) => {
    if (!incoming.length) {
      return;
    }
    let count = exercises.length;
    let nextPlan = plan ?? createDefaultWorkoutPlan(routine.title);
    let added = 0;
    for (const exercise of incoming) {
      if (!canAddWorkoutExercise(count, isPro)) {
        break;
      }
      nextPlan = appendExerciseToPlan(nextPlan, exercise);
      count += 1;
      added += 1;
    }
    if (added === 0) {
      promptUpgrade("exercise_limit");
      return;
    }
    setRoutine((current) => ({
      ...current,
      workoutPlan: nextPlan,
    }));
    if (added < incoming.length) {
      promptUpgrade("exercise_limit");
    }
    setIsExercisePickerVisible(false);
  };

  const handleSubstitutePicked = (incoming: WorkoutExercise) => {
    if (substituteExerciseIndex == null || !plan) {
      return;
    }
    const previous = exercises[substituteExerciseIndex];
    const nextExercise: WorkoutExercise = {
      ...incoming,
      sets: incoming.sets ?? previous?.sets ?? 3,
      reps: incoming.reps ?? previous?.reps ?? null,
      duration_sec: incoming.duration_sec ?? previous?.duration_sec ?? null,
      rest_sec: incoming.rest_sec ?? previous?.rest_sec ?? null,
      notes: previous?.notes ?? incoming.notes ?? null,
    };
    setRoutine((current) => ({
      ...current,
      workoutPlan: replaceExerciseAtIndex(
        current.workoutPlan ?? createDefaultWorkoutPlan(current.title),
        substituteExerciseIndex,
        nextExercise,
      ),
    }));
    setSubstituteExerciseIndex(null);
  };

  const handleDeleteExercise = (index: number) => {
    const exercise = exercises[index];
    if (!exercise) {
      return;
    }
    Alert.alert(
      "Delete exercise?",
      `Remove ${titleCase(exercise.name) || exercise.name} from this workout?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setRoutine((current) => ({
              ...current,
              workoutPlan: removeExerciseAtIndex(
                current.workoutPlan ?? createDefaultWorkoutPlan(current.title),
                index,
              ),
            }));
          },
        },
      ],
    );
  };

  const handleReorderExercises = (nextExercises: WorkoutExercise[]) => {
    setRoutine((current) => ({
      ...current,
      workoutPlan: applyExerciseListToPlan(
        current.workoutPlan ?? createDefaultWorkoutPlan(current.title),
        nextExercises,
      ),
    }));
  };

  const reportBeginMeasure = () => {
    if (!onBeginMeasured) {
      return;
    }
    beginMeasureRef.current?.measureInWindow?.((x, y, width, height) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        onBeginMeasured(null);
        return;
      }
      onBeginMeasured({ x, y, width, height });
    });
  };

  return (
    <View style={[styles.screen, { paddingTop: topInset }]}>
      <PreviewNestableScroll
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 120 + safeBottom },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroBlock}>
          <Text style={styles.title}>{routine.title}</Text>

          {showMuscleLine ? (
            <Text style={styles.muscleLine}>{muscleLineLabel}</Text>
          ) : null}

          {statPills.length > 0 ? (
            <View style={styles.statRow}>
              {statPills.map((pill) => (
                <View key={pill} style={styles.statPill}>
                  <Text style={styles.statPillText}>{pill}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {showDescription ? (
            <Text style={styles.description}>{previewSubtitle}</Text>
          ) : null}
        </View>

        {coachNote ? (
          <View style={styles.coachNoteCard}>
            <Text style={styles.coachNoteLabel}>
              {coachName ? `${coachName.split(" ")[0]}'s note` : "Coach's note"}
            </Text>
            <Text style={styles.coachNoteText}>{coachNote}</Text>
          </View>
        ) : null}

        {targetedMuscles.length > 0 ? (
          <WorkoutMuscleFocusCard
            bodyData={muscleBodyData}
            bodyScale={muscleBodyScale}
            defaultFill={defaultBodyFill}
            defaultStroke={defaultBodyStroke}
            hits={muscleHits}
            styles={styles}
            theme={theme}
          />
        ) : null}

        {equipment.length > 0 ? (
          <View style={styles.equipmentCard}>
            <Text style={styles.equipmentLabel}>Equipment</Text>
            <Text style={styles.equipmentValue}>
              {equipment.map((item) => titleCase(item)).join(", ")}
            </Text>
          </View>
        ) : null}

        <View style={styles.exerciseSection}>
          <View style={styles.exerciseSectionHeader}>
            <Text style={[styles.sectionEyebrow, { color: accent }]}>
              Exercises
            </Text>
            {exercises.length > 1 ? (
              <Text style={styles.reorderHint}>Hold ≡ to reorder</Text>
            ) : null}
          </View>

          <View style={styles.exerciseList}>
            <PreviewDraggableExerciseList
              data={exercises}
              keyExtractor={(item, index) => `${item.name}-${index}`}
              onDragEnd={({ data, from, to }) => {
                if (from !== to) {
                  handleReorderExercises(data);
                }
              }}
              renderItem={({
                item: exercise,
                drag,
                getIndex,
                isActive,
              }: RenderItemParams<WorkoutExercise>) => {
                const index = getIndex() ?? 0;
                return (
                  <View
                    style={[
                      styles.exerciseRow,
                      index < exercises.length - 1 && styles.exerciseRowBorder,
                      isActive && styles.exerciseRowDragging,
                    ]}
                  >
                    <ExerciseThumb
                      exerciseName={exercise.name}
                      index={index}
                      size="compact"
                      themeMode={theme.mode}
                      accentColor={accent}
                    />
                    <View style={styles.exerciseCopy}>
                      <Text numberOfLines={2} style={styles.exerciseName}>
                        {exercise.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.exerciseMeta}>
                        {formatExerciseMeta(exercise)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setFormGuideExercise(exercise.name)}
                      hitSlop={8}
                      style={styles.formGuideIcon}
                      accessibilityLabel={`View form guide for ${exercise.name}`}
                    >
                      <Ionicons
                        name="information-circle-outline"
                        size={20}
                        color={theme.colors.textMuted}
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Options for ${exercise.name}. Hold to reorder.`}
                      delayLongPress={200}
                      hitSlop={6}
                      onLongPress={drag}
                      onPress={() => setMenuExerciseIndex(index)}
                      style={({ pressed }) => [
                        styles.exerciseMenuButton,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.exerciseMenuLine} />
                      <View style={styles.exerciseMenuLine} />
                      <View style={styles.exerciseMenuLine} />
                    </Pressable>
                  </View>
                );
              }}
            />

            {canAddExercise ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add exercise"
              onPress={handleOpenExercisePicker}
              style={({ pressed }) => [
                styles.addExerciseRow,
                exercises.length > 0 ? styles.addExerciseRowBorder : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <View style={[styles.addExerciseIcon, { borderColor: accent }]}>
                <Ionicons color={accent} name="add" size={18} />
              </View>
              <View style={styles.exerciseCopy}>
                <Text style={styles.addExerciseTitle}>Add exercise</Text>
                <Text style={styles.addExerciseHint}>Browse catalog</Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
            </Pressable>
            ) : null}
          </View>
        </View>
      </PreviewNestableScroll>

      <ExercisePickerSheet
        excludeNames={existingExerciseNames}
        onClose={() => setIsExercisePickerVisible(false)}
        onSelect={handleExercisePicked}
        onSelectMany={handleExercisesPicked}
        themeMode={themeMode}
        visible={isExercisePickerVisible}
        userId={userId}
        accessToken={accessToken}
      />

      <ExercisePickerSheet
        excludeNames={substituteExcludeNames}
        onClose={() => setSubstituteExerciseIndex(null)}
        onSelect={handleSubstitutePicked}
        themeMode={themeMode}
        visible={substituteExerciseIndex != null}
        userId={userId}
        accessToken={accessToken}
      />

      <WorkoutPreviewExerciseMenu
        exerciseName={menuExercise?.name ?? null}
        visible={menuExerciseIndex != null}
        themeMode={themeMode}
        onClose={() => setMenuExerciseIndex(null)}
        onSubstitute={() => {
          if (menuExerciseIndex == null) {
            return;
          }
          setSubstituteExerciseIndex(menuExerciseIndex);
        }}
        onDelete={() => {
          if (menuExerciseIndex == null) {
            return;
          }
          handleDeleteExercise(menuExerciseIndex);
        }}
      />

      {/* exerciseId omitted: workout exercise ids are local keys, not DB catalog ids; name-resolve is correct */}
      <ExerciseFormGuide
        exerciseName={formGuideExercise ?? ""}
        visible={formGuideExercise !== null}
        onClose={() => setFormGuideExercise(null)}
        themeMode={themeMode}
      />

      <View style={[styles.footer, { paddingBottom: footerBottomInset }]}>
        <View style={styles.footerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={6}
            onPress={onBack}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
          </Pressable>

          <View
            collapsable={false}
            onLayout={reportBeginMeasure}
            ref={(node) => {
              beginMeasureRef.current = node;
            }}
            style={styles.beginButtonWrap}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isStartLocked
                  ? `Can't start until ${lockedUntilLabel}`
                  : "Begin workout"
              }
              accessibilityState={{ disabled: isStartLocked }}
              disabled={isStartLocked}
              onPress={() => {
                if (isStartLocked) return;
                onBegin(routine);
              }}
              style={({ pressed }) => [
                styles.beginButton,
                {
                  backgroundColor: isStartLocked
                    ? theme.colors.surfaceMuted
                    : accent,
                },
                pressed && !isStartLocked ? styles.pressed : null,
              ]}
            >
              <Text
                style={[
                  styles.beginButtonText,
                  isStartLocked ? { color: theme.colors.textMuted } : null,
                ]}
              >
                {isStartLocked ? `Available ${lockedUntilLabel}` : "Begin"}
              </Text>
              {isStartLocked ? null : (
                <Ionicons color="#FFFFFF" name="play" size={16} />
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

function WorkoutMuscleFocusCard({
  bodyData,
  bodyScale,
  defaultFill,
  defaultStroke,
  hits,
  styles,
  theme,
}: {
  bodyData: ExtendedBodyPart[];
  bodyScale: number;
  defaultFill: string;
  defaultStroke: string;
  hits: RecoveryMuscleHit[];
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  return (
    <View style={styles.muscleMapCard}>
      <View style={styles.muscleMapHeader}>
        <View style={styles.muscleMapHeaderCopy}>
          <Text style={[styles.sectionEyebrow, { color: theme.colors.primary }]}>
            Muscle focus
          </Text>
          <Text style={styles.muscleMapSubtitle}>Direct and assisting muscles</Text>
        </View>
      </View>

      <View style={styles.muscleLegendRow}>
        <View style={styles.muscleLegendItem}>
          <View style={[styles.muscleLegendDot, { backgroundColor: DIRECT_MUSCLE_COLOR }]} />
          <Text style={styles.muscleLegendText}>Direct</Text>
        </View>
        <View style={styles.muscleLegendItem}>
          <View style={[styles.muscleLegendDot, { backgroundColor: SECONDARY_MUSCLE_COLOR }]} />
          <Text style={styles.muscleLegendText}>Assists</Text>
        </View>
      </View>

      <View style={styles.muscleBodyRow}>
        <View style={styles.muscleBodyColumn}>
          <Body
            border={defaultStroke}
            data={bodyData}
            defaultFill={defaultFill}
            defaultStroke={defaultStroke}
            gender="male"
            scale={bodyScale}
            side="front"
          />
          <Text style={styles.muscleBodyCaption}>Front</Text>
        </View>
        <View style={styles.muscleBodyColumn}>
          <Body
            border={defaultStroke}
            data={bodyData}
            defaultFill={defaultFill}
            defaultStroke={defaultStroke}
            gender="male"
            scale={bodyScale}
            side="back"
          />
          <Text style={styles.muscleBodyCaption}>Back</Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.targetMuscleScroll}
        contentContainerStyle={styles.targetMuscleRow}
      >
        {hits.map((hit) => (
          <View
            key={hit.muscle}
            style={[
              styles.targetMuscleChip,
              hit.role === "direct"
                ? styles.targetMuscleChipDirect
                : styles.targetMuscleChipSecondary,
            ]}
          >
            <View
              style={[
                styles.targetMuscleDot,
                {
                  backgroundColor:
                    hit.role === "direct"
                      ? DIRECT_MUSCLE_COLOR
                      : SECONDARY_MUSCLE_COLOR,
                },
              ]}
            />
            <Text style={styles.targetMuscleText}>
              {RECOVERY_MUSCLE_LABELS[hit.muscle]}
            </Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 24,
      paddingBottom: 120,
    },
    heroBlock: {
      gap: 12,
      marginBottom: 24,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      lineHeight: 36,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.1,
    },
    muscleLine: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    statRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 2,
    },
    statPill: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
    },
    statPillText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    description: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 4,
    },
    equipmentCard: {
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 6,
      marginBottom: 28,
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    equipmentLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    equipmentValue: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    coachNoteCard: {
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 6,
      marginBottom: 28,
      backgroundColor: theme.colors.coachAccentSoft,
      borderWidth: 1,
      borderColor: theme.colors.coachAccent,
      ...theme.shadows.softCard,
    },
    coachNoteLabel: {
      color: theme.colors.coachAccent,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    coachNoteText: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 23,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    muscleMapCard: {
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 14,
      marginBottom: 24,
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    muscleMapHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    muscleMapHeaderCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    muscleMapSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    muscleLegendRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 10,
      marginTop: -4,
    },
    muscleLegendItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    muscleLegendDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    muscleLegendText: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    muscleBodyRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 14,
    },
    muscleBodyColumn: {
      flex: 1,
      alignItems: "center",
      gap: 8,
      minWidth: 0,
    },
    muscleBodyCaption: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    targetMuscleScroll: {
      marginTop: 10,
    },
    targetMuscleRow: {
      flexDirection: "row",
      gap: 8,
      paddingRight: 4,
    },
    targetMuscleChip: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderWidth: 1,
      flexShrink: 0,
    },
    targetMuscleChipDirect: {
      backgroundColor: "rgba(239, 68, 68, 0.12)",
      borderColor: "rgba(239, 68, 68, 0.34)",
    },
    targetMuscleChipSecondary: {
      backgroundColor: "rgba(249, 115, 22, 0.12)",
      borderColor: "rgba(249, 115, 22, 0.34)",
    },
    targetMuscleDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    targetMuscleText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exerciseSection: {
      gap: 12,
    },
    exerciseSectionHeader: {
      paddingHorizontal: 2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    reorderHint: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    sectionEyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    exerciseList: {
      borderRadius: 20,
      overflow: "hidden",
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    exerciseRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    exerciseRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    exerciseRowDragging: {
      backgroundColor: theme.colors.surfaceMuted,
      opacity: 0.96,
    },
    exerciseCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    exerciseMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    formGuideIcon: {
      paddingLeft: 4,
      justifyContent: "center",
    },
    exerciseMenuButton: {
      width: 32,
      height: 40,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    exerciseMenuLine: {
      width: 14,
      height: 2,
      borderRadius: 999,
      backgroundColor: theme.colors.textMuted,
    },
    addExerciseRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    addExerciseRowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    addExerciseIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(255, 111, 34, 0.05)",
    },
    addExerciseTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    addExerciseHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    backButton: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      flexShrink: 0,
    },
    beginButtonWrap: {
      flex: 1,
      minWidth: 0,
    },
    beginButton: {
      minHeight: 52,
      borderRadius: 999,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      ...theme.shadows.primary,
    },
    beginButtonText: {
      color: "#FFFFFF",
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    pressed: {
      opacity: 0.9,
      transform: [{ scale: 0.99 }],
    },
  });
