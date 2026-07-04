import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  formatTodayWorkoutSetLabel,
  recommendTodayWorkoutFocus,
  TODAY_WORKOUT_FOCUSES,
  type TodayWorkoutFocusId,
} from "../lib/generateTodayWorkout";
import {
  readGeneratedWorkoutHistory,
} from "../lib/quickStart/generatedWorkoutHistory";
import {
  generateQuickStartWorkout,
  summarizeQuickStartWorkout,
  type GeneratedQuickStartWorkout,
} from "../lib/quickStart/workoutGenerator";
import { getBrandAccent } from "./WorkoutCard";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

interface GenerateTodayWorkoutSectionProps {
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  embedded?: boolean;
  layout?: "default" | "embedded" | "hero";
  onStartWorkout: (workout: GeneratedQuickStartWorkout) => void;
  resetKey?: string | number | boolean;
  themeMode?: ThemeMode;
  userId?: string | null;
}

export function GenerateTodayWorkoutSection({
  completedWorkouts = [],
  embedded = false,
  layout: layoutProp,
  onStartWorkout,
  resetKey,
  themeMode = "dark",
  userId = null,
}: GenerateTodayWorkoutSectionProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const layout = layoutProp ?? (embedded ? "embedded" : "default");
  const styles = useMemo(() => createStyles(theme, layout), [layout, theme]);
  const recommendedFocus = useMemo(
    () => recommendTodayWorkoutFocus(completedWorkouts),
    [completedWorkouts],
  );
  const [focus, setFocus] = useState<TodayWorkoutFocusId>(recommendedFocus);
  const [manualFocus, setManualFocus] = useState(false);
  const [history, setHistory] = useState<
    Awaited<ReturnType<typeof readGeneratedWorkoutHistory>>
  >([]);
  const [historyReady, setHistoryReady] = useState(false);
  const [workout, setWorkout] = useState<GeneratedQuickStartWorkout | null>(null);
  const seenSignaturesRef = useRef(new Set<string>());
  const previewTransition = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let alive = true;
    setHistoryReady(false);
    void readGeneratedWorkoutHistory(userId).then((nextHistory) => {
      if (!alive) {
        return;
      }
      setHistory(nextHistory);
      setHistoryReady(true);
    });
    return () => {
      alive = false;
    };
  }, [resetKey, userId]);

  useEffect(() => {
    if (!resetKey) {
      setManualFocus(false);
      seenSignaturesRef.current.clear();
      setWorkout(null);
    }
  }, [resetKey]);

  useEffect(() => {
    if (!manualFocus) {
      setFocus(recommendedFocus);
    }
  }, [manualFocus, recommendedFocus]);

  const replaceWorkout = useCallback(
    (nextFocus: TodayWorkoutFocusId, animate: boolean) => {
      const next = generateQuickStartWorkout({
        workoutType: nextFocus,
        acceptedHistory: history,
        excludedSignatures: seenSignaturesRef.current,
      });
      seenSignaturesRef.current.add(next.signature);
      if (animate) {
        previewTransition.setValue(0);
      }
      setWorkout(next);
      if (animate) {
        Animated.timing(previewTransition, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }).start();
      }
    },
    [history, previewTransition],
  );

  useEffect(() => {
    if (!historyReady) {
      return;
    }
    replaceWorkout(focus, false);
  }, [focus, historyReady, replaceWorkout]);

  const handleFocusSelect = (nextFocus: TodayWorkoutFocusId) => {
    setManualFocus(true);
    if (nextFocus === focus) {
      return;
    }
    setFocus(nextFocus);
  };

  const handleRoll = () => {
    if (!historyReady) {
      return;
    }
    replaceWorkout(focus, true);
  };

  const summary = workout ? summarizeQuickStartWorkout(workout) : null;
  const exercises = workout?.plan.blocks.flatMap((block) => block.exercises) ?? [];
  const previewStyle = {
    opacity: previewTransition,
    transform: [
      {
        translateY: previewTransition.interpolate({
          inputRange: [0, 1],
          outputRange: [6, 0],
        }),
      },
    ],
  };

  return (
    <View style={styles.sectionCard}>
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

      <Animated.View style={[styles.previewCard, previewStyle]}>
        {workout && summary ? (
          <>
            <View style={styles.previewHeader}>
              <View style={styles.previewHeaderCopy}>
                <Text style={styles.previewTitle}>{workout.label}</Text>
                <Text style={styles.previewMeta}>
                  {summary.exerciseCount} exercises · {summary.setCount} sets · ~
                  {summary.estimatedMinutes} min
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Roll a new workout"
                onPress={handleRoll}
                style={({ pressed }) => [
                  styles.rollButton,
                  pressed ? styles.rollButtonPressed : null,
                ]}
              >
                <Ionicons color={accent} name="dice-outline" size={18} />
              </Pressable>
            </View>

            <View style={styles.exerciseList}>
              {exercises.map((exercise, index) => (
                <View key={`${workout.signature}:${exercise.name}`} style={styles.exerciseRow}>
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
              onPress={() => onStartWorkout(workout)}
              style={({ pressed }) => [
                styles.startButton,
                pressed ? styles.startButtonPressed : null,
              ]}
            >
              <Text style={styles.startButtonText}>Start today&apos;s workout</Text>
            </Pressable>
          </>
        ) : (
          <View style={styles.loadingPreview}>
            <ActivityIndicator color={theme.colors.primary} size="small" />
            <Text style={styles.loadingText}>Building your workout</Text>
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  layout: "default" | "embedded" | "hero" = "default",
) => {
  const isCompact = layout === "embedded" || layout === "hero";
  const isHero = layout === "hero";

  return StyleSheet.create({
    sectionCard: {
      gap: isHero ? 20 : isCompact ? 10 : 16,
    },
    focusStrip: {
      gap: isHero ? 10 : isCompact ? 6 : 8,
      paddingRight: 8,
      paddingVertical: isHero ? 6 : isCompact ? 0 : 2,
    },
    focusPill: {
      borderRadius: isCompact ? 10 : 999,
      borderWidth: 1,
      borderColor: isHero
        ? "rgba(255, 255, 255, 0.1)"
        : theme.colors.borderSoft,
      backgroundColor: isHero
        ? "rgba(255, 255, 255, 0.05)"
        : theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      paddingHorizontal: isHero ? 16 : isCompact ? 14 : 16,
      paddingVertical: isHero ? 10 : isCompact ? 8 : 10,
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
      backgroundColor: isHero
        ? "transparent"
        : isCompact
          ? theme.mode === "dark"
            ? "rgba(255, 255, 255, 0.03)"
            : theme.colors.surfaceMuted
          : theme.colors.surface,
      borderBottomLeftRadius: isHero ? 0 : isCompact ? 14 : 20,
      borderBottomRightRadius: isHero ? 0 : isCompact ? 14 : 20,
      borderTopLeftRadius: isHero ? 0 : isCompact ? 10 : 20,
      borderTopRightRadius: isHero ? 0 : isCompact ? 10 : 20,
      borderWidth: isHero ? 0 : 1,
      borderColor: theme.colors.borderSoft,
      gap: isHero ? 18 : isCompact ? 10 : 12,
      padding: isHero ? 0 : isCompact ? 12 : 14,
    },
    previewHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 14,
    },
    previewHeaderCopy: {
      flex: 1,
      gap: 6,
    },
    previewTitle: {
      color: theme.colors.textPrimary,
      fontSize: isHero ? 26 : 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: isHero ? -0.7 : -0.5,
    },
    previewMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    rollButton: {
      alignItems: "center",
      backgroundColor: isHero
        ? "rgba(255, 255, 255, 0.06)"
        : theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderColor: isHero
        ? "rgba(255, 255, 255, 0.1)"
        : theme.colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    rollButtonPressed: {
      opacity: 0.85,
    },
    exerciseList: {
      gap: isHero ? 12 : 8,
    },
    exerciseRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: isHero ? 12 : 10,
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
      marginTop: isHero ? 4 : 0,
      minHeight: isHero ? 52 : 48,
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
    loadingPreview: {
      minHeight: 128,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    loadingText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
  });
};
