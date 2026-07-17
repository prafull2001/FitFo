import { Pressable, StyleSheet, View } from "react-native";
import { FitFoModal } from "../lib/appInsets";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "./LocalizedText";
import { GenerateTodayWorkoutSection } from "./GenerateTodayWorkoutSection";
import type { GeneratedQuickStartWorkout } from "../lib/quickStart/workoutGenerator";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

interface FirstWorkoutPromptSheetProps {
  visible: boolean;
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  onDismiss: () => void;
  onStartWorkout: (workout: GeneratedQuickStartWorkout) => void;
  themeMode?: ThemeMode;
  userId?: string | null;
}

export function FirstWorkoutPromptSheet({
  visible,
  completedWorkouts = [],
  onDismiss,
  onStartWorkout,
  themeMode = "dark",
  userId = null,
}: FirstWorkoutPromptSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Dismiss first workout prompt"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdropTap}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.eyebrow}>YOUR FIRST WORKOUT</Text>
          <Text style={styles.title}>You&apos;re ready to lift</Text>
          <Text style={styles.body}>
            We built a workout from your onboarding profile. Tap start when you&apos;re
            ready. You can always roll a different one later.
          </Text>

          <GenerateTodayWorkoutSection
            completedWorkouts={completedWorkouts}
            embedded
            layout="embedded"
            onStartWorkout={onStartWorkout}
            resetKey={visible ? "first-workout-prompt" : false}
            themeMode={themeMode}
            userId={userId}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Not now"
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed ? styles.secondaryButtonPressed : null,
            ]}
          >
            <Text style={styles.secondaryButtonText}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    backdropTap: {
      flex: 1,
    },
    sheet: {
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: Math.max(bottomInset, 16) + 8,
      gap: 14,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.3,
      textAlign: "center",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      textAlign: "center",
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    secondaryButton: {
      minHeight: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    secondaryButtonPressed: {
      opacity: 0.85,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
