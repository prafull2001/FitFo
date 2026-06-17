import {
  useMemo,
  useRef,
} from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import Body, {
  type ExtendedBodyPart,
  type Slug,
} from "react-native-body-highlighter";

import { ExerciseThumb } from "../components/workout/ExerciseThumb";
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
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview, WorkoutExercise } from "../types";

const DIRECT_MUSCLE_COLOR = "#EF4444";
const SECONDARY_MUSCLE_COLOR = "#F97316";

interface WorkoutPreviewScreenProps {
  onBack: () => void;
  onBegin: () => void;
  onBeginMeasured?: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null) => void;
  routine: SavedRoutinePreview;
  themeMode?: ThemeMode;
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

function estimateWorkoutMinutes(routine: SavedRoutinePreview): number | null {
  const plan = routine.workoutPlan;
  if (!plan) {
    return null;
  }

  let totalSeconds = 0;
  for (const block of plan.blocks || []) {
    for (const exercise of block.exercises || []) {
      const sets = exercise.sets ?? 1;
      const workSeconds =
        exercise.duration_sec != null
          ? exercise.duration_sec
          : (exercise.reps ?? 10) * 4;
      const restSeconds = exercise.rest_sec ?? 60;
      totalSeconds += sets * (workSeconds + restSeconds);
    }
  }

  if (totalSeconds <= 0) {
    return null;
  }

  return Math.max(1, Math.round(totalSeconds / 60));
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
  return true;
}

export function WorkoutPreviewScreen({
  onBack,
  onBegin,
  onBeginMeasured,
  routine,
  themeMode = "light",
}: WorkoutPreviewScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = theme.colors.primary;
  const beginMeasureRef = useRef<View | null>(null);
  const { width: screenWidth } = useWindowDimensions();

  const plan = routine.workoutPlan;
  const muscleGroups = getMuscleGroupsForPlan(plan);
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
  const estimatedMinutes = estimateWorkoutMinutes(routine);

  const exercises = useMemo(() => {
    if (!plan) {
      return [];
    }
    return (plan.blocks || []).flatMap((block) =>
      (block.exercises || []).map((exercise) => ({
        exercise,
        blockName: block.name,
      })),
    );
  }, [plan]);

  const totalSets = exercises.reduce(
    (sum, entry) => sum + (entry.exercise.sets ?? 0),
    0,
  );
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
    estimatedMinutes != null ? `~${estimatedMinutes} min` : null,
    exercises.length > 0 ? `${exercises.length} exercises` : null,
    totalSets > 0 ? `${totalSets} sets` : null,
  ].filter((value): value is string => Boolean(value));

  const showDescription = shouldShowDescription(routine.description);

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
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroBlock}>
          <Text style={styles.title}>{routine.title}</Text>

          {muscleGroups.length > 0 ? (
            <Text style={styles.muscleLine}>
              {muscleGroups
                .map((group) => MUSCLE_GROUP_LABELS[group])
                .join(" · ")}
            </Text>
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
            <Text style={styles.description}>{routine.description}</Text>
          ) : null}
        </View>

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

        {exercises.length > 0 ? (
          <View style={styles.exerciseSection}>
            <View style={styles.exerciseSectionHeader}>
              <Text style={[styles.sectionEyebrow, { color: accent }]}>
                Exercises
              </Text>
              <Text style={styles.exerciseCount}>{exercises.length}</Text>
            </View>

            <View style={styles.exerciseList}>
              {exercises.map(({ exercise }, index) => (
                <View
                  key={`${exercise.name}-${index}`}
                  style={[
                    styles.exerciseRow,
                    index < exercises.length - 1 && styles.exerciseRowBorder,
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
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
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
              accessibilityLabel="Begin workout"
              onPress={onBegin}
              style={({ pressed }) => [
                styles.beginButton,
                { backgroundColor: accent },
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={styles.beginButtonText}>Begin</Text>
              <Ionicons color="#FFFFFF" name="play" size={16} />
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
        <View style={styles.muscleMapCountPill}>
          <Text translate={false} style={styles.muscleMapCountText}>
            {hits.length}
          </Text>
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

      <View style={styles.targetMuscleRow}>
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
      </View>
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
    muscleMapCountPill: {
      minWidth: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : theme.colors.primaryLight,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.35)"
          : "rgba(71, 88, 240, 0.18)",
    },
    muscleMapCountText: {
      color: theme.colors.primary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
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
    targetMuscleRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      paddingTop: 2,
    },
    targetMuscleChip: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderWidth: 1,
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
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 2,
    },
    sectionEyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    exerciseCount: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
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
