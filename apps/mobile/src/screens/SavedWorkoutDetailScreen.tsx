import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MutableRefObject,
} from "react";
import {
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  View,
  type ScrollViewProps,
} from "react-native";
import {
  NestableDraggableFlatList,
  NestableScrollContainer,
  type RenderItemParams,
} from "react-native-draggable-flatlist";
import { useNestableScrollContainerContext } from "../lib/nestableScrollContext";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { InlineEditableText, dismissActiveInlineEditor } from "../components/InlineEditableText";
import { ExercisePickerSheet } from "../components/ExercisePickerSheet";
import {
  WorkoutDetailsEditModal,
  type WorkoutDetailsDraft,
} from "../components/WorkoutDetailsEditModal";
import { ExerciseThumb } from "../components/workout/ExerciseThumb";
import { CoachNotesCard } from "../components/workout/CoachNotesCard";
import { VoiceWorkoutButton } from "../components/VoiceWorkoutButton";
import { useEntitlements } from "../context/EntitlementsContext";
import { canAddWorkoutExercise } from "../lib/freemium";
import type { VoiceWorkoutDraft } from "../lib/voiceWorkout";
import {
  CUSTOM_DRAFT_WORKOUT_TITLE,
  DEFAULT_REST_BETWEEN_SETS_SEC,
  formatExerciseDurationSeconds,
  getCreatorDisplayLabel,
  getRoutineBadgeLabelForDisplay,
  getRoutineMetaLabelForDisplay,
  isDefaultCustomDraftTitle,
  titleCase,
} from "../lib/fitfo";
import {
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  getAddableMuscleGroups,
  getManualMuscleGroupsForPlan,
  getMuscleGroupsForPlan,
} from "../lib/muscleGroups";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import { estimateWorkoutMinutes } from "../lib/workoutDuration";
import {
  isInSuperset,
  isLinkedWithNext,
  linkExerciseWithNext,
  unlinkExercisePairFromSuperset,
} from "../lib/supersetPlan";
import type {
  MuscleGroup,
  SavedRoutinePreview,
  WorkoutBlock,
  WorkoutExercise,
  WorkoutPlan,
} from "../types";

/**
 * Partial inline-edit patch dispatched to the parent. The parent is
 * responsible for merging it into local state AND PATCH-ing the backend
 * (saved vs scheduled workout) — the screen stays dumb about persistence.
 */
export interface SavedRoutineUpdate {
  title?: string;
  description?: string;
  metaLeft?: string;
  metaRight?: string;
  badgeLabel?: string | null;
  workoutPlan?: WorkoutPlan;
}

/** Re-enable parent scroll if a drag gesture aborts without firing onDragEnd. */
function NestableOuterScrollRecovery({
  recoverRef,
}: {
  recoverRef: MutableRefObject<(() => void) | null>;
}) {
  const context = useNestableScrollContainerContext();

  useEffect(() => {
    if (!context) {
      recoverRef.current = null;
      return;
    }
    recoverRef.current = () => {
      context.setOuterScrollEnabled(true);
    };
    context.setOuterScrollEnabled(true);
    return () => {
      recoverRef.current = null;
    };
  }, [context, recoverRef]);

  return null;
}

function SavedWorkoutNestableScrollContainer({
  children,
  onScrollBeginDrag,
  onScrollEndDrag,
  onMomentumScrollEnd,
  ...props
}: ScrollViewProps) {
  const recoverOuterScrollRef = useRef<(() => void) | null>(null);

  const recoverOuterScroll = () => {
    recoverOuterScrollRef.current?.();
  };

  return (
    <NestableScrollContainer
      {...props}
      onScrollBeginDrag={(event) => {
        recoverOuterScroll();
        dismissActiveInlineEditor();
        onScrollBeginDrag?.(event);
      }}
      onScrollEndDrag={(event) => {
        recoverOuterScroll();
        onScrollEndDrag?.(event);
      }}
      onMomentumScrollEnd={(event) => {
        recoverOuterScroll();
        onMomentumScrollEnd?.(event);
      }}
      onTouchEnd={recoverOuterScroll}
    >
      <NestableOuterScrollRecovery recoverRef={recoverOuterScrollRef} />
      {children}
    </NestableScrollContainer>
  );
}

function SavedWorkoutDraggableExerciseList({
  onDragBegin,
  onDragEnd,
  ...props
}: ComponentProps<typeof NestableDraggableFlatList<WorkoutExercise>>) {
  const context = useNestableScrollContainerContext();

  const recoverOuterScroll = () => {
    context?.setOuterScrollEnabled(true);
  };

  return (
    <NestableDraggableFlatList
      {...props}
      scrollEnabled={false}
      simultaneousHandlers={context?.scrollableRef}
      onDragBegin={(index) => {
        onDragBegin?.(index);
      }}
      onDragEnd={(params) => {
        recoverOuterScroll();
        onDragEnd?.(params);
      }}
    />
  );
}

interface SavedWorkoutDetailScreenProps {
  onBack: () => void;
  onRemove?: () => void;
  /** Open the schedule-picker for an unsaved-library routine. */
  onSchedule?: () => void;
  /** Open the reschedule modal for an already-scheduled workout. */
  onReschedule?: () => void;
  /** Window rect for hub tour coachmark around Start Session. */
  onStartSessionMeasured?: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null) => void;
  onStart: () => void;
  /** Read-only preview of another member's workout — hides start/schedule actions. */
  viewOnly?: boolean;
  /**
   * Fired whenever the user commits an inline edit (on blur / submit). The
   * parent should update its cached routine optimistically and fire the
   * corresponding PATCH. When omitted, every field renders as read-only.
   */
  onUpdate?: (updates: SavedRoutineUpdate) => void;
  removeLabel?: string;
  routine: SavedRoutinePreview;
  /** Auth token for the voice-to-workout endpoint. When omitted, the mic is hidden. */
  accessToken?: string | null;
  userId?: string | null;
  themeMode?: ThemeMode;
  /** Opens the exercise picker once when landing from Create manually. */
  openExercisePickerOnMount?: boolean;
  onExercisePickerOpened?: () => void;
}

type TargetMetric = "reps" | "time";

const DEFAULT_TARGET_REPS = 10;
const DEFAULT_TARGET_DURATION_SEC = 30;

function getSourcePlatform(
  sourceUrl: string | null | undefined,
): "tiktok" | "instagram" | "other" | null {
  if (!sourceUrl) {
    return null;
  }
  try {
    const host = new URL(sourceUrl).host.toLowerCase();
    if (host.includes("tiktok.com")) {
      return "tiktok";
    }
    if (host.includes("instagram.com")) {
      return "instagram";
    }
    return "other";
  } catch {
    return null;
  }
}

function getSourceIconName(
  platform: ReturnType<typeof getSourcePlatform>,
): keyof typeof Ionicons.glyphMap {
  if (platform === "tiktok") {
    return "logo-tiktok";
  }
  if (platform === "instagram") {
    return "logo-instagram";
  }
  return "link-outline";
}

function getSourceLabel(
  platform: ReturnType<typeof getSourcePlatform>,
): string {
  if (platform === "tiktok") {
    return "View on TikTok";
  }
  if (platform === "instagram") {
    return "View on Instagram";
  }
  return "Open source";
}

/**
 * Collapse the legacy multi-paragraph custom-program notes into the concise
 * one-liner. New programs already generate the short version; this keeps older
 * saved/scheduled workouts from showing a wall of text.
 */
function condenseProgramNotes(notes: string): string {
  if (!/warm-up sets at the start|muscle group that needs the most/i.test(notes)) {
    return notes;
  }
  const concise =
    "Warm up 1–2 sets per exercise. Ask the AI Coach for swaps or form cues anytime.";
  const goal = notes.match(/Program goal:.*$/m)?.[0];
  return goal ? `${concise}\n${goal}` : concise;
}

/**
 * Immutably replaces one exercise inside a plan. We build a new plan with
 * fresh block / exercise references so React sees the props as changed and
 * re-renders the relevant rows.
 */
function replaceExercise(
  plan: WorkoutPlan,
  blockIndex: number,
  exerciseIndex: number,
  next: WorkoutExercise,
): WorkoutPlan {
  const blocks = plan.blocks.map((block, bIdx) => {
    if (bIdx !== blockIndex) {
      return block;
    }
    const exercises = (block.exercises || []).map((exercise, eIdx) =>
      eIdx === exerciseIndex ? next : exercise,
    );
    return { ...block, exercises };
  });
  return { ...plan, blocks };
}

function replaceBlock(
  plan: WorkoutPlan,
  blockIndex: number,
  next: WorkoutBlock,
): WorkoutPlan {
  const blocks = plan.blocks.map((block, bIdx) =>
    bIdx === blockIndex ? next : block,
  );
  return { ...plan, blocks };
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

  return replaceBlock(nextPlan, blockIndex, {
    ...block,
    exercises: [...(block.exercises || []), exercise],
  });
}

function removeExerciseFromPlan(
  plan: WorkoutPlan,
  blockIndex: number,
  exerciseIndex: number,
): WorkoutPlan {
  const block = plan.blocks[blockIndex];
  if (!block) {
    return plan;
  }

  return replaceBlock(plan, blockIndex, {
    ...block,
    exercises: (block.exercises || []).filter((_, index) => index !== exerciseIndex),
  });
}

function reorderExercisesInBlock(
  plan: WorkoutPlan,
  blockIndex: number,
  exercises: WorkoutExercise[],
): WorkoutPlan {
  const block = plan.blocks[blockIndex];
  if (!block) {
    return plan;
  }

  return replaceBlock(plan, blockIndex, {
    ...block,
    exercises,
  });
}

/**
 * Parse a user-typed integer field. Empty input clears the value; non-numeric
 * or negative input is rejected by returning `undefined` so we preserve the
 * existing value.
 */
function parseIntegerInput(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(n) || n < 0) {
    return undefined;
  }
  return n;
}

export function SavedWorkoutDetailScreen({
  onBack,
  onRemove,
  onReschedule,
  onSchedule,
  onStart,
  onStartSessionMeasured,
  onUpdate,
  viewOnly = false,
  removeLabel = "Unsave",
  routine,
  accessToken = null,
  userId = null,
  themeMode = "light",
  openExercisePickerOnMount = false,
  onExercisePickerOpened,
}: SavedWorkoutDetailScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { isPro, promptUpgrade } = useEntitlements();
  const startSessionMeasureRef = useRef<View | null>(null);

  const plan = routine.workoutPlan;
  const creatorHandle = getCreatorDisplayLabel(routine.sourceUrl, routine.title);
  const sourceUrl = routine.sourceUrl || null;
  const isManualWorkout = !sourceUrl && !routine.jobId;
  const platform = getSourcePlatform(sourceUrl);
  const equipment = (plan?.equipment || []).filter(
    (item): item is string => Boolean(item && item.trim()),
  );
  const muscleGroups = useMemo(() => getMuscleGroupsForPlan(plan), [plan]);
  const manualMuscleGroups = useMemo(
    () => getManualMuscleGroupsForPlan(plan),
    [plan],
  );
  const addableMuscleGroups = useMemo(
    () => getAddableMuscleGroups(muscleGroups),
    [muscleGroups],
  );
  const planNotes = condenseProgramNotes(plan?.notes?.trim() || "");
  const totalExercises = (plan?.blocks || []).reduce(
    (sum, block) => sum + (block.exercises?.length || 0),
    0,
  );
  const canAddExercise = canAddWorkoutExercise(totalExercises, isPro);
  // App Store Guideline 1.2 / 5.2 — mark any workout that was produced by our
  // LLM pipeline so the user knows it's AI-generated and may contain errors.
  // Manual workouts (no source URL, no parsed plan) don't get the badge.
  const isAiGenerated = Boolean(sourceUrl && plan && totalExercises > 0);

  const canEdit = Boolean(onUpdate);
  const isDraftTitle = isDefaultCustomDraftTitle(routine.title);
  const showRenameHint = canEdit && isDraftTitle && totalExercises > 0;
  // Fresh "build for later" / manual draft: no exercises yet. Strip the screen
  // down to just naming + adding exercises so the flow is obvious. All the
  // optional scaffolding (summary/est-time, muscle groups, notes, Start
  // Session, schedule) reveals once the first exercise is added.
  const isEmptyEditableDraft = canEdit && totalExercises === 0;
  const [isExercisePickerVisible, setIsExercisePickerVisible] = useState(false);
  const [isMuscleGroupPickerOpen, setIsMuscleGroupPickerOpen] = useState(false);
  const [isNameModalVisible, setIsNameModalVisible] = useState(false);
  const prevExerciseCountRef = useRef<number | null>(null);
  const openedExercisePickerFromMountRef = useRef(false);

  useEffect(() => {
    openedExercisePickerFromMountRef.current = false;
  }, [routine.id]);

  useEffect(() => {
    if (
      !openExercisePickerOnMount ||
      !canEdit ||
      openedExercisePickerFromMountRef.current
    ) {
      return;
    }

    openedExercisePickerFromMountRef.current = true;
    const timer = setTimeout(() => {
      setIsExercisePickerVisible(true);
      onExercisePickerOpened?.();
    }, 280);

    return () => clearTimeout(timer);
  }, [canEdit, onExercisePickerOpened, openExercisePickerOnMount, routine.id]);

  useEffect(() => {
    const previousCount = prevExerciseCountRef.current;
    prevExerciseCountRef.current = totalExercises;

    if (previousCount == null) {
      return;
    }

    if (
      canEdit &&
      isDraftTitle &&
      previousCount === 0 &&
      totalExercises > 0
    ) {
      setIsNameModalVisible(true);
    }
  }, [canEdit, isDraftTitle, totalExercises]);

  const existingExerciseNames = useMemo(
    () =>
      (plan?.blocks ?? []).flatMap((block) =>
        (block.exercises ?? []).map((exercise) => exercise.name),
      ),
    [plan],
  );

  // Stable references to the commit handlers so InlineEditableText's `onSave`
  // doesn't churn on every render.
  const handleSaveDescription = useMemo(
    () => (next: string) => {
      if (next === routine.description) {
        return;
      }
      onUpdate?.({ description: next });
    },
    [onUpdate, routine.description],
  );

  const handleSavePlanNotes = useMemo(
    () => (next: string) => {
      if (!plan) {
        return;
      }
      const normalized = next.trim() ? next : "";
      if ((plan.notes || "") === normalized) {
        return;
      }
      onUpdate?.({ workoutPlan: { ...plan, notes: normalized || null } });
    },
    [onUpdate, plan],
  );

  const handleSaveDetails = (draft: WorkoutDetailsDraft) => {
    const resolvedTitle = draft.name.trim() || CUSTOM_DRAFT_WORKOUT_TITLE;
    const updates: SavedRoutineUpdate = {};
    if (resolvedTitle !== routine.title) {
      updates.title = resolvedTitle;
    }
    if (draft.description !== (routine.description || "")) {
      updates.description = draft.description;
    }
    if (Object.keys(updates).length > 0) {
      onUpdate?.(updates);
    }
    setIsNameModalVisible(false);
  };

  const handleAddExercise = () => {
    if (!canEdit) {
      return;
    }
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
    const wasEmpty = totalExercises === 0;
    let count = totalExercises;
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
    onUpdate?.({ workoutPlan: nextPlan });
    if (added < incoming.length) {
      promptUpgrade("exercise_limit");
    }
    if (wasEmpty && isDraftTitle) {
      setIsExercisePickerVisible(false);
    }
  };

  const handleAddMuscleGroup = (group: MuscleGroup) => {
    if (!canEdit || !plan || muscleGroups.includes(group)) {
      return;
    }

    const stored = (plan.muscle_groups ?? []).filter(
      (value): value is MuscleGroup => MUSCLE_GROUPS.includes(value as MuscleGroup),
    );
    onUpdate?.({
      workoutPlan: {
        ...plan,
        muscle_groups: MUSCLE_GROUPS.filter((item) =>
          [...stored, group].includes(item),
        ),
      },
    });
    setIsMuscleGroupPickerOpen(false);
  };

  const handleRemoveManualMuscleGroup = (group: MuscleGroup) => {
    if (!canEdit || !plan) {
      return;
    }

    const stored = (plan.muscle_groups ?? []).filter(
      (value): value is MuscleGroup =>
        MUSCLE_GROUPS.includes(value as MuscleGroup) && value !== group,
    );
    onUpdate?.({
      workoutPlan: {
        ...plan,
        muscle_groups: stored,
      },
    });
  };

  // Voice merge: the backend already merged the spoken request into the plan we
  // sent, so `draft.plan` is the full updated plan. Persist it through the same
  // path inline edits use, leaving the user free to keep editing afterward.
  const handleVoiceDraft = (draft: VoiceWorkoutDraft) => {
    onUpdate?.({ workoutPlan: draft.plan });
  };

  const handleReportWorkout = () => {
    const subject = encodeURIComponent(
      `Report AI-parsed workout: ${routine.title}`,
    );
    const bodyLines = [
      "Tell us what's wrong with this AI-parsed workout.",
      "",
      `Workout: ${routine.title}`,
      sourceUrl ? `Source: ${sourceUrl}` : "Source: (not provided)",
      `Routine ID: ${routine.id}`,
      "",
      "Describe the issue:",
      "",
    ];
    const body = encodeURIComponent(bodyLines.join("\n"));
    const mailto = `mailto:support@fitfo.app?subject=${subject}&body=${body}`;
    Linking.openURL(mailto).catch(() => {
      Alert.alert(
        "Email unavailable",
        "Send a note to support@fitfo.app with the workout title and a description of what's wrong and we'll fix it.",
      );
    });
  };

  const displayBadgeLabel = getRoutineBadgeLabelForDisplay(routine.badgeLabel, {
    isScheduled: Boolean(routine.scheduledWorkoutId),
  });
  const displayMetaLeft = getRoutineMetaLabelForDisplay(routine.metaLeft);
  const heroMetaLeft = displayMetaLeft ?? "";
  const estimatedMinutes = estimateWorkoutMinutes(routine.workoutPlan);
  const topInset = useScreenTopInset(8);

  return (
    <>
    <SavedWorkoutNestableScrollContainer
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: topInset }]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Ionicons color={theme.colors.primary} name="chevron-back" size={18} />
        </Pressable>
        {canEdit ? (
          <Pressable
            onPress={() => setIsNameModalVisible(true)}
            style={({ pressed }) => [
              styles.headerEditButton,
              pressed ? styles.headerEditButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Edit workout details"
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.primary}
              name="create-outline"
              size={18}
            />
            <Text style={styles.headerEditText}>Edit</Text>
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      <View style={styles.heroCard}>
        {canEdit ? (
          <View style={styles.titleBlock}>
            <Pressable
              onPress={() => setIsNameModalVisible(true)}
              style={({ pressed }) => [
                styles.titleRow,
                pressed ? styles.titleRowPressed : null,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Edit workout name"
            >
              <Text
                style={[
                  styles.title,
                  styles.titleFlex,
                  isDraftTitle ? styles.titlePlaceholder : null,
                ]}
              >
                {isDraftTitle ? CUSTOM_DRAFT_WORKOUT_TITLE : routine.title}
              </Text>
            </Pressable>
            {showRenameHint ? (
              <Text style={styles.titleRenameHint}>
                Name your workout to finish saving
              </Text>
            ) : isEmptyEditableDraft ? (
              <Text style={styles.titleRenameHint}>
                Add exercises below, then name and save it.
              </Text>
            ) : null}
          </View>
        ) : (
          <Text style={styles.title}>{routine.title}</Text>
        )}
        {canEdit && !isEmptyEditableDraft ? (
          <InlineEditableText
            value={routine.description || ""}
            onSave={handleSaveDescription}
            placeholder="Add a description"
            multiline
            maxLength={2000}
            textStyle={styles.summary}
            placeholderStyle={styles.summaryPlaceholder}
            themeMode={themeMode}
            commitOnUnmount
            hideHint
          />
        ) : routine.description ? (
          <Text style={styles.summary}>{routine.description}</Text>
        ) : null}

        {!isEmptyEditableDraft ? (
        <View style={styles.heroStats}>
          <View style={styles.heroStatCard}>
            <Text style={styles.heroStatLabel}>Summary</Text>
            {canEdit ? (
              <InlineEditableText
                value={heroMetaLeft}
                onSave={(next) => {
                  if (next === heroMetaLeft) {
                    return;
                  }
                  onUpdate?.({ metaLeft: next });
                }}
                placeholder="Summary"
                maxLength={120}
                textStyle={styles.heroStatValue}
                themeMode={themeMode}
                commitOnUnmount
                hideHint
              />
            ) : displayMetaLeft ? (
              <Text style={styles.heroStatValue}>{displayMetaLeft}</Text>
            ) : (
              <Text style={styles.heroStatValue}>-</Text>
            )}
          </View>
          <View style={styles.heroStatCard}>
            <Text style={styles.heroStatLabel}>Est. time</Text>
            <Text style={styles.heroStatValue}>
              {estimatedMinutes != null ? `~${estimatedMinutes} min` : "-"}
            </Text>
          </View>
        </View>
        ) : null}
      </View>

      {!isEmptyEditableDraft && !viewOnly ? (
      <View style={styles.primaryActionRow}>
        <View
          style={styles.primaryButtonWrap}
          collapsable={false}
          ref={(node) => {
            startSessionMeasureRef.current = node;
          }}
          onLayout={() => {
            if (!onStartSessionMeasured) {
              return;
            }
            startSessionMeasureRef.current?.measureInWindow?.((x, y, width, height) => {
              if (
                !Number.isFinite(x) ||
                !Number.isFinite(y) ||
                !Number.isFinite(width) ||
                !Number.isFinite(height)
              ) {
                onStartSessionMeasured(null);
                return;
              }
              onStartSessionMeasured({ x, y, width, height });
            });
          }}
        >
          <Pressable onPress={onStart} style={styles.primaryButton}>
            <Ionicons color={theme.colors.surface} name="play" size={16} />
            <Text style={styles.primaryButtonText}>Start Session</Text>
          </Pressable>
        </View>
        {onSchedule ? (
          <Pressable
            onPress={onSchedule}
            style={({ pressed }) => [
              styles.iconButton,
              styles.scheduleIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Schedule this workout"
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.primary}
              name="calendar-outline"
              size={22}
            />
          </Pressable>
        ) : null}
        {onReschedule ? (
          <Pressable
            onPress={onReschedule}
            style={({ pressed }) => [
              styles.iconButton,
              styles.scheduleIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Move scheduled workout to another day"
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.primary}
              name="calendar-outline"
              size={22}
            />
          </Pressable>
        ) : null}
        {onRemove ? (
          <Pressable
            onPress={onRemove}
            style={({ pressed }) => [
              styles.iconButton,
              styles.removeIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={removeLabel}
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.error}
              name="close"
              size={22}
            />
          </Pressable>
        ) : null}
      </View>
      ) : null}

      {(muscleGroups.length > 0 ||
        equipment.length > 0 ||
        creatorHandle ||
        sourceUrl ||
        (canEdit && !isEmptyEditableDraft)) && (
        <View style={styles.section}>
          {(canEdit && !isEmptyEditableDraft) || muscleGroups.length > 0 ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailLabel}>Muscle Groups</Text>
              {canEdit ? (
                <View style={styles.chipRow}>
                  {muscleGroups.map((group) => (
                    <View key={group} style={[styles.tagChip, styles.muscleChipRow]}>
                      <Text style={styles.tagChipText}>
                        {MUSCLE_GROUP_LABELS[group]}
                      </Text>
                      {manualMuscleGroups.includes(group) ? (
                        <Pressable
                          accessibilityLabel={`Remove ${MUSCLE_GROUP_LABELS[group]}`}
                          accessibilityRole="button"
                          hitSlop={4}
                          onPress={() => handleRemoveManualMuscleGroup(group)}
                          style={({ pressed }) => [
                            styles.muscleChipRemove,
                            pressed ? styles.muscleChipPressed : null,
                          ]}
                        >
                          <Ionicons
                            color={theme.colors.textMuted}
                            name="close"
                            size={11}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  ))}
                  {isMuscleGroupPickerOpen
                    ? addableMuscleGroups.map((group) => (
                        <Pressable
                          key={group}
                          accessibilityRole="button"
                          onPress={() => handleAddMuscleGroup(group)}
                          style={({ pressed }) => [
                            styles.muscleAddOption,
                            pressed ? styles.muscleChipPressed : null,
                          ]}
                        >
                          <Text style={styles.muscleAddOptionText}>
                            {MUSCLE_GROUP_LABELS[group]}
                          </Text>
                        </Pressable>
                      ))
                    : null}
                  {addableMuscleGroups.length > 0 ? (
                    <Pressable
                      accessibilityLabel="Add muscle group"
                      accessibilityRole="button"
                      onPress={() => setIsMuscleGroupPickerOpen((open) => !open)}
                      style={({ pressed }) => [
                        styles.muscleAddButton,
                        isMuscleGroupPickerOpen ? styles.muscleAddButtonActive : null,
                        pressed ? styles.muscleChipPressed : null,
                      ]}
                    >
                      <Ionicons
                        color={
                          isMuscleGroupPickerOpen
                            ? theme.colors.primary
                            : theme.colors.textMuted
                        }
                        name={isMuscleGroupPickerOpen ? "close" : "add"}
                        size={14}
                      />
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <View style={styles.chipRow}>
                  {muscleGroups.map((group) => (
                    <View key={group} style={styles.tagChip}>
                      <Text style={styles.tagChipText}>
                        {MUSCLE_GROUP_LABELS[group]}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ) : null}

          {equipment.length > 0 ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailLabel}>Equipment</Text>
              <View style={styles.chipRow}>
                {equipment.map((item) => (
                  <View key={item} style={styles.detailChip}>
                    <Text style={styles.detailChipText}>{titleCase(item)}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {creatorHandle || sourceUrl ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailLabel}>Source</Text>
              {creatorHandle ? (
                <Text style={styles.detailValue}>{creatorHandle}</Text>
              ) : null}
              {sourceUrl ? (
                <Pressable
                  onPress={() => void Linking.openURL(sourceUrl)}
                  style={({ pressed }) => [
                    styles.sourceButton,
                    pressed ? styles.sourceButtonPressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.primary}
                    name={getSourceIconName(platform)}
                    size={14}
                  />
                  <Text style={styles.sourceButtonText}>
                    {getSourceLabel(platform)}
                  </Text>
                  <Ionicons
                    color={theme.colors.primary}
                    name="open-outline"
                    size={13}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {plan && ((canEdit && !isEmptyEditableDraft) || planNotes) ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailLabel}>Notes</Text>
              {canEdit ? (
                <InlineEditableText
                  value={planNotes}
                  onSave={handleSavePlanNotes}
                  placeholder="Add workout notes (cues, tempo, etc.)"
                  multiline
                  maxLength={2000}
                  textStyle={styles.detailBody}
                              themeMode={themeMode}
                              commitOnUnmount
                            />
              ) : (
                <Text style={styles.detailBody}>{planNotes}</Text>
              )}
            </View>
          ) : null}
        </View>
      )}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionAccent} />
          <Text style={styles.sectionTitle}>Exercises</Text>
        </View>

        {plan && totalExercises > 0 ? (
          canEdit ? (
            (plan.blocks || []).map((block, blockIndex) => {
              const exercises = block.exercises || [];
              if (exercises.length === 0) {
                return null;
              }

              const exercisesBeforeBlock = (plan.blocks || [])
                .slice(0, blockIndex)
                .reduce((count, item) => count + (item.exercises?.length ?? 0), 0);

              const handleSaveBlockName = (next: string) => {
                const trimmed = next.trim();
                const nextValue = trimmed.length > 0 ? trimmed : null;
                if ((block.name || null) === nextValue) {
                  return;
                }
                onUpdate?.({
                  workoutPlan: replaceBlock(plan, blockIndex, {
                    ...block,
                    name: nextValue,
                  }),
                });
              };

              const isLastBlock = blockIndex === (plan.blocks?.length ?? 0) - 1;

              return (
                <SavedWorkoutDraggableExerciseList
                  key={`${block.name || "block"}-${blockIndex}`}
                  data={exercises}
                  containerStyle={
                    isLastBlock ? undefined : styles.draggableBlockSpacing
                  }
                  keyExtractor={(item, index) =>
                    `${blockIndex}-${index}-${item.name}`
                  }
                  contentContainerStyle={styles.draggableExerciseList}
                  ListHeaderComponent={
                    block.name ? (
                      <InlineEditableText
                        value={block.name}
                        onSave={handleSaveBlockName}
                        placeholder="Block name"
                        maxLength={120}
                        textStyle={styles.blockName}
                        themeMode={themeMode}
                        commitOnUnmount
                        hideHint
                      />
                    ) : null
                  }
                  onDragBegin={() => dismissActiveInlineEditor()}
                  onDragEnd={({ data, from, to }) => {
                    if (from !== to) {
                      onUpdate?.({
                        workoutPlan: reorderExercisesInBlock(
                          plan,
                          blockIndex,
                          data,
                        ),
                      });
                    }
                  }}
                  renderItem={({
                    item: exercise,
                    drag,
                    getIndex,
                    isActive,
                  }: RenderItemParams<WorkoutExercise>) => {
                        const exerciseIndex = getIndex() ?? 0;

                        const saveExercise = (next: WorkoutExercise) => {
                          onUpdate?.({
                            workoutPlan: replaceExercise(
                              plan,
                              blockIndex,
                              exerciseIndex,
                              next,
                            ),
                          });
                        };

                        const handleSaveName = (nextName: string) => {
                          const trimmed = nextName.trim();
                          if (!trimmed || trimmed === exercise.name) {
                            return;
                          }
                          saveExercise({ ...exercise, name: trimmed });
                        };

                        const handleSaveNotes = (nextNotes: string) => {
                          const normalized = nextNotes.trim()
                            ? nextNotes
                            : "";
                          if ((exercise.notes || "") === normalized) {
                            return;
                          }
                          saveExercise({
                            ...exercise,
                            notes: normalized || null,
                          });
                        };

                        const handleSaveIntField = (
                          field: "sets" | "reps" | "duration_sec" | "rest_sec",
                        ) => (raw: string) => {
                          const parsed = parseIntegerInput(raw);
                          if (parsed === undefined) {
                            return;
                          }
                          if (exercise[field] === parsed) {
                            return;
                          }
                          saveExercise({
                            ...exercise,
                            [field]: parsed,
                            ...(field === "reps" && parsed != null
                              ? { duration_sec: null }
                              : {}),
                            ...(field === "duration_sec" && parsed != null
                              ? { reps: null }
                              : {}),
                          });
                        };

                        const handleSelectMetric = (metric: TargetMetric) => {
                          if (metric === "time") {
                            saveExercise({
                              ...exercise,
                              sets: exercise.sets ?? 3,
                              reps: null,
                              duration_sec:
                                exercise.duration_sec ?? DEFAULT_TARGET_DURATION_SEC,
                            });
                            return;
                          }

                          saveExercise({
                            ...exercise,
                            sets: exercise.sets ?? 3,
                            reps: exercise.reps ?? DEFAULT_TARGET_REPS,
                            duration_sec: null,
                          });
                        };

                        const handleRemoveExercise = () => {
                          Alert.alert(
                            "Remove exercise?",
                            `Remove ${titleCase(exercise.name) || exercise.name} from this saved workout?`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Remove",
                                style: "destructive",
                                onPress: () => {
                                  onUpdate?.({
                                    workoutPlan: removeExerciseFromPlan(
                                      plan,
                                      blockIndex,
                                      exerciseIndex,
                                    ),
                                  });
                                },
                              },
                            ],
                          );
                        };

                        const handleToggleSuperset = () => {
                          const nextExercises = isLinkedWithNext(
                            exercises,
                            exerciseIndex,
                          )
                            ? unlinkExercisePairFromSuperset(
                                exercises,
                                exerciseIndex,
                              )
                            : linkExerciseWithNext(exercises, exerciseIndex);
                          onUpdate?.({
                            workoutPlan: reorderExercisesInBlock(
                              plan,
                              blockIndex,
                              nextExercises,
                            ),
                          });
                        };

                        const showSupersetLink =
                          canEdit && exerciseIndex < exercises.length - 1;
                        const supersetLinked = isLinkedWithNext(
                          exercises,
                          exerciseIndex,
                        );
                        const supersetMember = isInSuperset(
                          exercises,
                          exerciseIndex,
                        );

                        return (
                          <View
                            style={[
                              styles.exerciseCard,
                              isActive && styles.exerciseCardDragging,
                              supersetMember && styles.exerciseCardSuperset,
                            ]}
                          >
                            <View style={styles.exerciseHeader}>
                              <View style={styles.exerciseHeaderMain}>
                                <ExerciseThumb
                                  exerciseName={exercise.name}
                                  index={exercisesBeforeBlock + exerciseIndex}
                                  size="large"
                                  themeMode={themeMode}
                                />
                                <View style={styles.exerciseCopy}>
                                  <InlineEditableText
                                    value={
                                      titleCase(exercise.name) || exercise.name
                                    }
                                    onSave={handleSaveName}
                                    placeholder="Exercise name"
                                    maxLength={120}
                                    textStyle={styles.exerciseName}
                                    themeMode={themeMode}
                                    commitOnUnmount
                                    hideHint
                                  />
                                  <ExerciseTargetRow
                                    exercise={exercise}
                                    canEdit={canEdit}
                                    themeMode={themeMode}
                                    onSelectMetric={handleSelectMetric}
                                    onSaveField={handleSaveIntField}
                                    styles={styles}
                                  />
                                </View>
                              </View>
                              <View style={styles.exerciseHeaderActions}>
                                {showSupersetLink ? (
                                  <Pressable
                                    onPress={handleToggleSuperset}
                                    style={[
                                      styles.exerciseSupersetButton,
                                      supersetLinked &&
                                        styles.exerciseSupersetButtonActive,
                                    ]}
                                    accessibilityRole="button"
                                    accessibilityLabel={
                                      supersetLinked
                                        ? `Unlink ${exercise.name} superset`
                                        : `Superset ${exercise.name} with next exercise`
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.exerciseSupersetButtonText,
                                        supersetLinked &&
                                          styles.exerciseSupersetButtonTextActive,
                                      ]}
                                    >
                                      {supersetLinked ? "SS" : "SS+"}
                                    </Text>
                                  </Pressable>
                                ) : null}
                                <Pressable
                                  onLongPress={drag}
                                  delayLongPress={200}
                                  hitSlop={6}
                                  style={styles.exerciseDragHandle}
                                  accessibilityLabel="Drag to reorder"
                                  accessibilityRole="button"
                                >
                                  <View style={styles.exerciseDragHandleLine} />
                                  <View style={styles.exerciseDragHandleLine} />
                                  <View style={styles.exerciseDragHandleLine} />
                                </Pressable>
                                <Pressable
                                  onPress={handleRemoveExercise}
                                  style={styles.exerciseRemoveButton}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Remove ${exercise.name}`}
                                >
                                  <Ionicons
                                    color={theme.colors.error}
                                    name="close"
                                    size={18}
                                  />
                                </Pressable>
                              </View>
                            </View>
                            <View style={styles.exerciseNoteCard}>
                              <Text style={styles.exerciseNoteLabel}>
                                Coach Notes
                              </Text>
                              <InlineEditableText
                                value={exercise.notes || ""}
                                onSave={handleSaveNotes}
                                placeholder="Add form cues, tempo, or a reminder"
                                multiline
                                maxLength={1000}
                                textStyle={styles.exerciseNoteBody}
                                themeMode={themeMode}
                                commitOnUnmount
                              />
                            </View>
                          </View>
                        );
                      }}
                />
              );
            })
          ) : (
            <View style={styles.exerciseList}>
              {(plan.blocks || []).map((block, blockIndex) => {
              const exercises = block.exercises || [];
              if (exercises.length === 0) {
                return null;
              }

              const exercisesBeforeBlock = (plan.blocks || [])
                .slice(0, blockIndex)
                .reduce((count, item) => count + (item.exercises?.length ?? 0), 0);

              return (
                <View
                  key={`${block.name || "block"}-${blockIndex}`}
                  style={styles.blockCard}
                >
                  {block.name ? (
                    <Text style={styles.blockName}>{block.name}</Text>
                  ) : null}
                  {exercises.map((exercise, exerciseIndex) => {
                    return (
                      <View
                        key={`${exercise.name}-${exerciseIndex}`}
                        style={styles.exerciseCard}
                      >
                        <View style={styles.exerciseHeader}>
                          <ExerciseThumb
                            exerciseName={exercise.name}
                            index={exercisesBeforeBlock + exerciseIndex}
                            size="large"
                            themeMode={themeMode}
                          />
                          <View style={styles.exerciseCopy}>
                            <Text style={styles.exerciseName}>
                              {titleCase(exercise.name) || exercise.name}
                            </Text>
                            <ExerciseTargetRow
                              exercise={exercise}
                              canEdit={canEdit}
                              themeMode={themeMode}
                              onSelectMetric={() => {}}
                              onSaveField={() => () => {}}
                              styles={styles}
                            />
                          </View>
                        </View>
                        <CoachNotesCard
                          exerciseName={exercise.name}
                          exerciseNotes={exercise.notes}
                          targetReps={exercise.reps}
                          targetDurationSec={exercise.duration_sec}
                          themeMode={themeMode}
                        />
                      </View>
                    );
                  })}
                </View>
              );
            })}
            </View>
          )
        ) : isEmptyEditableDraft ? (
          <Text style={styles.emptyMinimal}>No exercises yet</Text>
        ) : (
          <View style={styles.emptyCard}>
            <Ionicons
              color={theme.colors.primary}
              name="reader-outline"
              size={20}
            />
            <Text style={styles.emptyTitle}>
              {isManualWorkout ? "No exercises yet" : "No exercises found"}
            </Text>
            <Text style={styles.emptyBody}>
              {isManualWorkout
                ? "This workout doesn't have any exercises yet."
                : canEdit
                  ? "We couldn't pull exercises from this import. Add them here before you start."
                  : "You can still start a session and log them manually."}
            </Text>
          </View>
        )}
        {canEdit && canAddExercise ? (
          <View
            style={[
              styles.exerciseActionStack,
              totalExercises > 0 ? styles.exerciseActionStackAfterList : null,
            ]}
          >
            <Pressable onPress={handleAddExercise} style={styles.addExerciseButton}>
              <Ionicons color={theme.colors.surface} name="search" size={18} />
              <Text style={styles.addExerciseButtonText}>Browse exercises</Text>
            </Pressable>
            {accessToken ? (
              <VoiceWorkoutButton
                source="manual_workout_page"
                accessToken={accessToken}
                existingPlan={plan}
                onWorkoutDraftCreated={handleVoiceDraft}
                themeMode={themeMode}
                variant="pill"
                label="Add by voice"
                style={styles.voiceButton}
              />
            ) : null}
          </View>
        ) : null}
        {isEmptyEditableDraft && onRemove ? (
          <Pressable
            onPress={onRemove}
            style={({ pressed }) => [
              styles.discardDraftButton,
              pressed ? styles.discardDraftButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Discard draft"
          >
            <Text style={styles.discardDraftText}>Discard draft</Text>
          </Pressable>
        ) : null}
      </View>

    </SavedWorkoutNestableScrollContainer>

      <ExercisePickerSheet
        visible={isExercisePickerVisible}
        onClose={() => setIsExercisePickerVisible(false)}
        onSelect={handleExercisePicked}
        onSelectMany={handleExercisesPicked}
        excludeNames={existingExerciseNames}
        themeMode={themeMode}
        userId={userId}
        accessToken={accessToken}
      />

      <WorkoutDetailsEditModal
        visible={isNameModalVisible}
        initialName={isDraftTitle ? "" : routine.title}
        initialDescription={routine.description || ""}
        onCancel={() => setIsNameModalVisible(false)}
        onSave={handleSaveDetails}
        themeMode={themeMode}
      />
    </>
  );
}

/**
 * Renders the sets × reps / duration / rest "target" row. In edit mode each
 * number becomes its own tiny inline input so the user can change one value
 * without retyping the whole string.
 */
function ExerciseTargetRow({
  exercise,
  canEdit,
  themeMode,
  onSelectMetric,
  onSaveField,
  styles,
}: {
  exercise: WorkoutExercise;
  canEdit: boolean;
  themeMode: ThemeMode;
  onSelectMetric: (metric: TargetMetric) => void;
  onSaveField: (
    field: "sets" | "reps" | "duration_sec" | "rest_sec",
  ) => (raw: string) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  if (!canEdit) {
    const parts: string[] = [];
    if (exercise.sets != null && exercise.reps != null) {
      parts.push(`${exercise.sets} × ${exercise.reps} reps`);
    } else if (exercise.sets != null && exercise.duration_sec != null) {
      parts.push(
        `${exercise.sets} × ${formatExerciseDurationSeconds(exercise.duration_sec)}`,
      );
    } else if (exercise.sets != null) {
      parts.push(`${exercise.sets} sets`);
    } else if (exercise.reps != null) {
      parts.push(`${exercise.reps} reps`);
    } else if (exercise.duration_sec != null) {
      parts.push(formatExerciseDurationSeconds(exercise.duration_sec));
    }
    const restSeconds =
      exercise.sets != null
        ? exercise.rest_sec ?? DEFAULT_REST_BETWEEN_SETS_SEC
        : exercise.rest_sec;
    if (restSeconds != null) {
      parts.push(`${restSeconds}s rest`);
    }
    if (parts.length === 0) {
      return null;
    }
    return <Text style={styles.exerciseSubtitle}>{parts.join(" • ")}</Text>;
  }

  const targetMetric: TargetMetric =
    exercise.duration_sec != null && exercise.reps == null ? "time" : "reps";

  return (
    <View style={styles.targetEditor}>
      <View style={styles.metricToggleRow}>
        <Pressable
          onPress={() => onSelectMetric("reps")}
          style={[
            styles.metricToggleButton,
            targetMetric === "reps" ? styles.metricToggleButtonActive : null,
          ]}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            style={[
              styles.metricToggleText,
              targetMetric === "reps" ? styles.metricToggleTextActive : null,
            ]}
          >
            Reps
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onSelectMetric("time")}
          style={[
            styles.metricToggleButton,
            targetMetric === "time" ? styles.metricToggleButtonActive : null,
          ]}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            style={[
              styles.metricToggleText,
              targetMetric === "time" ? styles.metricToggleTextActive : null,
            ]}
          >
            Time
          </Text>
        </Pressable>
      </View>
      <View style={styles.targetRow}>
        <TargetField
          label="Sets"
          value={exercise.sets}
          onSave={onSaveField("sets")}
          themeMode={themeMode}
          styles={styles}
        />
        {targetMetric === "time" ? (
          <TargetField
            label="Sec"
            value={exercise.duration_sec}
            unit="s"
            onSave={onSaveField("duration_sec")}
            themeMode={themeMode}
            styles={styles}
          />
        ) : (
          <TargetField
            label="Reps"
            value={exercise.reps}
            onSave={onSaveField("reps")}
            themeMode={themeMode}
            styles={styles}
          />
        )}
        <TargetField
          label="Rest"
          value={exercise.rest_sec}
          fallbackValue={
            exercise.sets != null ? DEFAULT_REST_BETWEEN_SETS_SEC : undefined
          }
          unit="s"
          onSave={onSaveField("rest_sec")}
          themeMode={themeMode}
          styles={styles}
        />
      </View>
    </View>
  );
}

function TargetField({
  label,
  value,
  fallbackValue,
  unit,
  onSave,
  themeMode,
  styles,
}: {
  label: string;
  value: number | null;
  fallbackValue?: number;
  unit?: string;
  onSave: (raw: string) => void;
  themeMode: ThemeMode;
  styles: ReturnType<typeof createStyles>;
}) {
  const displayValue =
    value == null && fallbackValue == null ? "" : String(value ?? fallbackValue);
  return (
    <View style={styles.targetField}>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        numberOfLines={1}
        style={styles.targetLabel}
      >
        {label}
      </Text>
      <View style={styles.targetValueRow}>
        <InlineEditableText
          value={displayValue}
          onSave={onSave}
          placeholder="-"
          keyboardType="number-pad"
          maxLength={4}
          textStyle={styles.targetValue}
          placeholderStyle={styles.targetPlaceholder}
          themeMode={themeMode}
          commitOnUnmount
          hideHint
        />
        {unit && displayValue.length > 0 ? (
          <Text style={styles.targetUnit}>{unit}</Text>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 12,
      paddingBottom: 132,
      gap: 24,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 60,
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    headerSpacer: {
      width: 36,
      height: 36,
    },
    headerEditButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      height: 36,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.32)"
          : "rgba(255, 111, 34, 0.2)",
      ...theme.shadows.softCard,
    },
    headerEditButtonPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    headerEditText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 14,
    },
    heroCard: {
      borderRadius: theme.radii.xlarge,
      backgroundColor: theme.colors.primary,
      padding: 22,
      gap: 10,
      ...theme.shadows.primary,
    },
    heroBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    heroBadge: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
    },
    heroBadgeText: {
      color: theme.colors.surface,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.surface,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.2,
    },
    titleBlock: {
      gap: 4,
    },
    titleRenameHint: {
      color: theme.colors.primarySoftText,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    titleRowPressed: {
      opacity: 0.75,
    },
    titleFlex: {
      flexShrink: 1,
    },
    titleInputWrap: {
      alignSelf: "stretch",
      width: "100%",
    },
    titlePlaceholder: {
      color: theme.colors.primarySoftText,
      fontStyle: "normal",
    },
    completedAt: {
      color: theme.colors.primarySoftText,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      flex: 1,
    },
    scheduledRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    scheduledRowPressed: {
      opacity: 0.85,
    },
    summary: {
      color: theme.colors.surface,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    summaryPlaceholder: {
      color: "rgba(255, 255, 255, 0.7)",
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    heroStats: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4,
    },
    heroStatCard: {
      flex: 1,
      borderRadius: theme.radii.large,
      backgroundColor: "rgba(255, 255, 255, 0.14)",
      padding: 14,
      gap: 4,
    },
    heroStatLabel: {
      color: theme.colors.primarySoftText,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    heroStatValue: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    primaryActionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 4,
    },
    primaryButtonWrap: {
      flex: 1,
    },
    primaryButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      minHeight: 56,
      borderRadius: 20,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 20,
      ...theme.shadows.primary,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    iconButton: {
      width: 56,
      height: 56,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
    },
    iconButtonPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    scheduleIconButton: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.32)"
          : "rgba(71, 88, 240, 0.18)",
    },
    removeIconButton: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 105, 60, 0.32)"
          : theme.colors.errorSoft,
    },
    aiDisclosureCard: {
      marginHorizontal: 4,
      borderRadius: theme.radii.large,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(255, 111, 34, 0.07)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.24)"
          : "rgba(255, 111, 34, 0.2)",
      padding: 16,
      gap: 10,
    },
    aiDisclosureHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    aiDisclosureBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(255, 111, 34, 0.14)",
    },
    aiDisclosureBadgeText: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    aiDisclosureReport: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textDecorationLine: "underline",
    },
    aiDisclosureBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    section: {
      gap: 12,
      paddingHorizontal: 4,
    },
    sectionHeader: {
      gap: 10,
      paddingTop: 4,
    },
    sectionAccent: {
      height: 1,
      width: "100%",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.08)",
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    detailCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    detailLabel: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    detailHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: -4,
    },
    detailValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    detailBody: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    detailChip: {
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    detailChipText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    tagChip: {
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(79, 117, 231, 0.16)",
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    tagChipText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    muscleChip: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
    },
    muscleChipSelected: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(79, 117, 231, 0.16)",
      borderColor: theme.colors.primary,
    },
    muscleChipIdle: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
    },
    muscleChipPressed: {
      opacity: 0.85,
    },
    muscleChipText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    muscleChipTextSelected: {
      color: theme.colors.primary,
    },
    muscleChipRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingRight: 8,
    },
    muscleChipRemove: {
      alignItems: "center",
      justifyContent: "center",
    },
    muscleAddButton: {
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    muscleAddButtonActive: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(79, 117, 231, 0.12)",
    },
    muscleAddOption: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    muscleAddOptionText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sourceButton: {
      marginTop: 4,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    sourceButtonPressed: {
      opacity: 0.85,
    },
    sourceButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    exerciseList: {
      gap: 12,
    },
    draggableExerciseList: {
      gap: 10,
    },
    draggableBlockSpacing: {
      marginBottom: 12,
    },
    blockCard: {
      gap: 10,
    },
    blockName: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
      paddingHorizontal: 4,
    },
    exerciseCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    exerciseCardDragging: {
      borderColor: theme.colors.primary,
      transform: [{ scale: 1.01 }],
      shadowOpacity: theme.mode === "dark" ? 0.35 : 0.12,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: 6,
    },
    exerciseCardSuperset: {
      borderColor: theme.colors.primary,
    },
    exerciseHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
    },
    exerciseHeaderMain: {
      flex: 1,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      minWidth: 0,
    },
    exerciseHeaderActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      flexShrink: 0,
    },
    exerciseDragHandle: {
      width: 28,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
    },
    exerciseDragHandleLine: {
      width: 14,
      height: 2,
      borderRadius: 999,
      backgroundColor: theme.colors.textMuted,
      opacity: 0.55,
    },
    exerciseRemoveButton: {
      width: 34,
      height: 34,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 105, 60, 0.12)"
          : theme.colors.errorSoft,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 105, 60, 0.24)"
          : "rgba(255, 105, 60, 0.18)",
    },
    exerciseSupersetButton: {
      minWidth: 34,
      height: 34,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 8,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    exerciseSupersetButtonActive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 122, 69, 0.18)"
          : theme.colors.primarySoftText,
      borderColor: theme.colors.primary,
    },
    exerciseSupersetButtonText: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      letterSpacing: 0.4,
    },
    exerciseSupersetButtonTextActive: {
      color: theme.colors.primary,
    },
    exerciseCopy: {
      flex: 1,
      gap: 6,
    },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    exerciseSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exerciseNoteCard: {
      padding: 12,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surfaceMuted,
      gap: 4,
    },
    exerciseNoteLabel: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    exerciseNoteBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    emptyCard: {
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      padding: 22,
      alignItems: "center",
      gap: 8,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    emptyMinimal: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      paddingVertical: 4,
      paddingHorizontal: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
    },
    addExerciseButton: {
      minHeight: 54,
      borderRadius: 18,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
    },
    addExerciseButtonText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    exerciseActionStack: {
      gap: 12,
    },
    discardDraftButton: {
      alignSelf: "center",
      marginTop: 4,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    discardDraftButtonPressed: {
      opacity: 0.6,
    },
    discardDraftText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    exerciseActionStackAfterList: {
      marginTop: 0,
    },
    voiceButton: {
      alignSelf: "stretch",
      justifyContent: "center",
      minHeight: 50,
      borderRadius: 18,
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.surface,
    },
    targetRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      marginTop: 2,
    },
    targetEditor: {
      gap: 10,
    },
    metricToggleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      alignSelf: "flex-start",
    },
    metricToggleButton: {
      flexShrink: 0,
      minHeight: 34,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    metricToggleButtonActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.primary,
    },
    metricToggleText: {
      color: theme.colors.textSecondary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    metricToggleTextActive: {
      color: theme.colors.surface,
    },
    targetField: {
      flex: 1,
      minWidth: 52,
      gap: 2,
    },
    targetLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    targetValueRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 2,
    },
    targetValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      minWidth: 24,
    },
    targetPlaceholder: {
      color: theme.colors.textMuted,
      fontStyle: "normal",
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    targetUnit: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
