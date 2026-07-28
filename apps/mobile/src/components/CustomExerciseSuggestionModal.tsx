import { Linking, Pressable, StyleSheet, View } from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  buildExerciseSuggestionUrl,
  type ExerciseSuggestionPrefill,
} from "../lib/customExercise";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CustomExerciseSuggestionModalProps {
  visible: boolean;
  onDismiss: () => void;
  themeMode?: ThemeMode;
  prefill?: ExerciseSuggestionPrefill[];
  userEmail?: string | null;
}

export function CustomExerciseSuggestionModal({
  visible,
  onDismiss,
  themeMode = "dark",
  prefill = [],
  userEmail = null,
}: CustomExerciseSuggestionModalProps) {
  const insets = useScreenInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const handleOpenForm = () => {
    const url = buildExerciseSuggestionUrl(prefill, { email: userEmail });
    void Linking.openURL(url).catch(() => undefined);
    onDismiss();
  };

  // This nudge is about the specific custom exercise(s) the workout used that
  // aren't in our library yet — NOT uploading a whole workout. Name them so the
  // copy matches the exercise-suggestion form the button opens.
  const names = prefill.map((item) => item.name?.trim()).filter(Boolean) as string[];
  const count = names.length;
  const isPlural = count > 1;
  const nameList =
    count === 0
      ? ""
      : count === 1
        ? names[0]
        : count === 2
          ? `${names[0]} and ${names[1]}`
          : `${names[0]} and ${count - 1} more`;
  const bodyText =
    count > 0
      ? `You logged ${nameList} in that workout, but ${
          isPlural ? "they aren’t" : "it isn’t"
        } in our exercise library yet. Suggest ${
          isPlural ? "them" : "it"
        } and we’ll add ${
          isPlural ? "them" : "it"
        } so your programs and suggested plans can use ${isPlural ? "them" : "it"}.`
      : "You used a custom exercise that isn’t in our library yet. Suggest it and we’ll build it in for your programs and suggested plans.";

  return (
    <FitFoModal
      animationType="fade"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View
        accessibilityViewIsModal
        style={[styles.root, { paddingBottom: insets.bottom + 16 }]}
      >
        <Pressable
          accessibilityLabel="Dismiss"
          onPress={onDismiss}
          style={styles.backdrop}
        />
        <View pointerEvents="box-none" style={styles.cardRail}>
          <View style={styles.card}>
            <View style={styles.iconWrap}>
              <Ionicons color={theme.colors.primary} name="barbell-outline" size={24} />
            </View>
            <Text style={styles.eyebrow}>HELP US GROW THE LIBRARY</Text>
            <Text style={styles.title}>
              {isPlural ? "Suggest these exercises" : "Suggest this exercise"}
            </Text>
            <Text style={styles.body}>{bodyText}</Text>
            {count > 0 ? (
              <Text style={styles.prefillHint}>
                We’ll pre-fill the form with the {isPlural ? "exercises" : "exercise"}{" "}
                and set details from your workout.
              </Text>
            ) : null}
            <Pressable onPress={handleOpenForm} style={styles.primaryButton}>
              <Text style={styles.primaryButtonText}>
                {isPlural ? "Suggest exercises" : "Suggest exercise"}
              </Text>
              <Ionicons color={theme.colors.surface} name="open-outline" size={16} />
            </Pressable>
            <Pressable onPress={onDismiss} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Not now</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        theme.mode === "dark" ? "rgba(0, 0, 0, 0.72)" : "rgba(18, 25, 48, 0.36)",
    },
    cardRail: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    card: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 22,
      paddingVertical: 24,
      gap: 10,
      ...theme.shadows.card,
    },
    iconWrap: {
      width: 44,
      height: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.primary,
      marginTop: 4,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
    body: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      marginBottom: 6,
    },
    prefillHint: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.textMuted,
    },
    primaryButton: {
      minHeight: 50,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 4,
      ...theme.shadows.primary,
    },
    primaryButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.surface,
    },
    secondaryButton: {
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    secondaryButtonText: {
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.textMuted,
    },
  });
