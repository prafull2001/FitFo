import { useEffect, useRef, type ReactNode } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { titleCase } from "../../lib/fitfo";
import { getTheme, type ThemeMode } from "../../theme";
import type { ActiveExercisePreview, ActiveSetPreview } from "../../types";
import { CoachNotesCard } from "./CoachNotesCard";
import { ExerciseThumb } from "./ExerciseThumb";

function formatSetSummary(set: ActiveSetPreview) {
  const weight = set.loggedWeight.trim();
  const reps = set.loggedReps.trim();
  const unit = set.weightUnit ?? "lb";
  const parts: string[] = [];

  if (weight) {
    parts.push(`${weight} ${unit}`);
  }

  if (reps) {
    parts.push(set.targetDurationSec != null ? `${reps}s` : `${reps} reps`);
  }

  if (parts.length > 0) {
    return parts.join(" · ");
  }

  if (set.targetDurationSec != null) {
    return `${set.targetDurationSec}s target`;
  }

  if (set.targetReps != null) {
    return `${set.targetReps} reps target`;
  }

  return "—";
}

function AnimatedExerciseCard({
  animate,
  index,
  children,
}: {
  animate: boolean;
  index: number;
  children: ReactNode;
}) {
  const opacity = useRef(new Animated.Value(animate ? 0 : 1)).current;
  const translateY = useRef(new Animated.Value(animate ? 28 : 0)).current;
  const scale = useRef(new Animated.Value(animate ? 0.96 : 1)).current;

  useEffect(() => {
    if (!animate) {
      return;
    }
    opacity.setValue(0);
    translateY.setValue(28);
    scale.setValue(0.96);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 420,
        delay: index * 65,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        delay: index * 65,
        damping: 16,
        stiffness: 180,
        mass: 0.8,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        delay: index * 65,
        damping: 14,
        stiffness: 200,
        useNativeDriver: true,
      }),
    ]).start();
  }, [animate, index, opacity, scale, translateY]);

  return (
    <Animated.View style={{ opacity, transform: [{ translateY }, { scale }] }}>
      {children}
    </Animated.View>
  );
}

interface WorkoutExerciseLogListProps {
  exercises: ActiveExercisePreview[];
  themeMode?: ThemeMode;
  animateEntries?: boolean;
}

export function WorkoutExerciseLogList({
  exercises,
  themeMode = "dark",
  animateEntries = false,
}: WorkoutExerciseLogListProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (exercises.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>No exercises logged</Text>
      </View>
    );
  }

  return (
    <View style={styles.exerciseList}>
      {exercises.map((exercise, index) => (
        <AnimatedExerciseCard animate={animateEntries} index={index} key={exercise.id}>
          <View style={styles.exerciseCard}>
            <View style={styles.exerciseHeader}>
              <ExerciseThumb
                exerciseName={exercise.name}
                index={index}
                size="large"
                themeMode={themeMode}
              />
              <View style={styles.exerciseCopy}>
                <Text style={styles.exerciseName}>
                  {titleCase(exercise.name) || exercise.name}
                </Text>
                {exercise.subtitle ? (
                  <Text style={styles.exerciseSubtitle}>{exercise.subtitle}</Text>
                ) : null}
              </View>
            </View>

            <CoachNotesCard
              exerciseName={exercise.name}
              exerciseNotes={exercise.notes}
              sets={exercise.sets}
              themeMode={themeMode}
              variant="minimal"
            />

            <View style={styles.setList}>
              {exercise.sets.map((set, setIndex) => {
                const setNote = set.notes?.trim();
                const summary = formatSetSummary(set);
                const logged = set.loggedWeight.trim() || set.loggedReps.trim();

                return (
                  <View
                    key={set.id}
                    style={[styles.setRow, setIndex > 0 ? styles.setRowBorder : null]}
                  >
                    <View style={styles.setRowMain}>
                      <Text style={styles.setLabel}>{set.label}</Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.setSummary, logged ? styles.setSummaryLogged : null]}
                      >
                        {summary}
                      </Text>
                      {logged ? (
                        <Ionicons color={theme.colors.success} name="checkmark" size={14} />
                      ) : null}
                    </View>
                    {setNote ? <Text style={styles.setNote}>{setNote}</Text> : null}
                  </View>
                );
              })}
            </View>
          </View>
        </AnimatedExerciseCard>
      ))}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    exerciseList: {
      gap: 12,
    },
    exerciseCard: {
      borderRadius: 12,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    exerciseHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    exerciseCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: F.bold,
      letterSpacing: -0.3,
    },
    exerciseSubtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: F.medium,
    },
    setList: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    setRow: {
      gap: 3,
      paddingVertical: 10,
    },
    setRowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    setRowMain: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    setLabel: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: F.semiBold,
      width: 44,
    },
    setSummary: {
      flex: 1,
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: F.medium,
      minWidth: 0,
    },
    setSummaryLogged: {
      color: theme.colors.textPrimary,
    },
    setNote: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: F.medium,
      paddingLeft: 54,
    },
    emptyCard: {
      borderRadius: 12,
      backgroundColor: theme.colors.surface,
      padding: 20,
      alignItems: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    emptyTitle: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: F.medium,
      textAlign: "center",
    },
  });
