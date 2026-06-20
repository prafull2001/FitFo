import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";

import {
  buildTodayWorkoutPlan,
  formatTodayWorkoutSetLabel,
  recommendTodayWorkoutFocus,
  recommendTodayWorkoutFocusHint,
  summarizeTodayWorkoutPlan,
  TODAY_WORKOUT_FOCUSES,
  type TodayWorkoutFocusId,
} from "../lib/generateTodayWorkout";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, WorkoutPlan } from "../types";

interface GenerateTodayWorkoutSectionProps {
  availableEquipment?: readonly string[];
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  onStartWorkout: (plan: WorkoutPlan, title: string) => void;
  resetKey?: string | number | boolean;
  themeMode?: ThemeMode;
}

export function GenerateTodayWorkoutSection({
  availableEquipment = [],
  completedWorkouts = [],
  onStartWorkout,
  resetKey,
  themeMode = "dark",
}: GenerateTodayWorkoutSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const recommendedFocus = useMemo(
    () => recommendTodayWorkoutFocus(completedWorkouts),
    [completedWorkouts],
  );
  const [focus, setFocus] = useState<TodayWorkoutFocusId>(recommendedFocus);
  const [shuffleSeed, setShuffleSeed] = useState(1);
  const [manualFocus, setManualFocus] = useState(false);

  useEffect(() => {
    if (!resetKey) {
      setManualFocus(false);
    }
  }, [resetKey]);

  useEffect(() => {
    if (!manualFocus) {
      setFocus(recommendedFocus);
    }
  }, [manualFocus, recommendedFocus]);

  const recommendationHint = useMemo(
    () => recommendTodayWorkoutFocusHint(completedWorkouts, focus),
    [completedWorkouts, focus],
  );

  const plan = useMemo(() => {
    return buildTodayWorkoutPlan(focus, {
      availableEquipment,
      seed: shuffleSeed,
    });
  }, [availableEquipment, focus, shuffleSeed]);

  const summary = useMemo(() => summarizeTodayWorkoutPlan(plan), [plan]);
  const exercises = plan.blocks.flatMap((block) => block.exercises);

  const handleFocusSelect = (nextFocus: TodayWorkoutFocusId) => {
    setManualFocus(true);
    setFocus(nextFocus);
    if (nextFocus !== focus) {
      setShuffleSeed(1);
    }
  };

  const handleShuffle = () => {
    setShuffleSeed((current) => current + 1);
  };

  return (
    <View style={styles.sectionCard}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>Quick start</Text>
        <Text style={styles.subtitle}>
          {recommendationHint ??
            "Tap a focus and get a ready-to-go session in seconds."}
        </Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.focusStrip}
      >
        {TODAY_WORKOUT_FOCUSES.map((option) => {
          const active = focus === option.id;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => handleFocusSelect(option.id)}
              style={[
                styles.focusPill,
                active ? styles.focusPillActive : null,
              ]}
            >
              <Text
                style={[
                  styles.focusPillText,
                  active ? styles.focusPillTextActive : null,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.previewCard}>
        <View style={styles.previewHeader}>
          <View style={styles.previewHeaderCopy}>
            <Text style={styles.previewTitle}>{plan.title}</Text>
            <Text style={styles.previewMeta}>
              {summary.exerciseCount} exercises · {summary.setCount} sets · ~
              {summary.estimatedMinutes} min
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Shuffle exercises"
            onPress={handleShuffle}
            style={({ pressed }) => [
              styles.shuffleButton,
              pressed ? styles.shuffleButtonPressed : null,
            ]}
          >
            <Text style={styles.shuffleButtonText}>Shuffle</Text>
          </Pressable>
        </View>

        <View style={styles.exerciseList}>
          {exercises.map((exercise, index) => (
            <View key={`${exercise.name}-${index}`} style={styles.exerciseRow}>
              <View style={styles.exerciseIndex}>
                <Text style={styles.exerciseIndexText}>{index + 1}</Text>
              </View>
              <Text numberOfLines={1} style={styles.exerciseName}>
                {exercise.name}
              </Text>
              <Text style={styles.exerciseSets}>
                {formatTodayWorkoutSetLabel(exercise)}
              </Text>
            </View>
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start today's workout"
          onPress={() =>
            onStartWorkout(
              plan,
              plan.title ||
                TODAY_WORKOUT_FOCUSES.find((option) => option.id === focus)
                  ?.label ||
                "Workout",
            )
          }
          style={({ pressed }) => [
            styles.startButton,
            pressed ? styles.startButtonPressed : null,
          ]}
        >
          <Text style={styles.startButtonText}>Start today&apos;s workout</Text>
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    sectionCard: {
      gap: 16,
    },
    header: {
      gap: 6,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    focusStrip: {
      gap: 8,
      paddingRight: 8,
      paddingVertical: 2,
    },
    focusPill: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    focusPillActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    focusPillText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    focusPillTextActive: {
      color: theme.colors.surface,
    },
    previewCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 12,
    },
    previewHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    previewHeaderCopy: {
      flex: 1,
      gap: 4,
    },
    previewTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    previewMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    shuffleButton: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    shuffleButtonPressed: {
      opacity: 0.85,
    },
    shuffleButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    exerciseList: {
      gap: 8,
    },
    exerciseRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    exerciseIndex: {
      width: 28,
      height: 28,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
    },
    exerciseIndexText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    exerciseName: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exerciseSets: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    startButton: {
      minHeight: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 16,
    },
    startButtonPressed: {
      opacity: 0.9,
    },
    startButtonText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
