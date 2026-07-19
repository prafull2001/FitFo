import { useEffect, useMemo, useRef } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import { FitFoModal } from "../lib/appInsets";
import { Text } from "./LocalizedText";
import {
  WORKOUT_DISCARD_REASONS,
  type WorkoutDiscardReasonId,
} from "../lib/workoutDiscardFeedback";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface WorkoutDiscardFeedbackModalProps {
  visible: boolean;
  onSelect: (reason: WorkoutDiscardReasonId) => void;
  onSkip: () => void;
  themeMode?: ThemeMode;
}

export function WorkoutDiscardFeedbackModal({
  visible,
  onSelect,
  onSkip,
  themeMode = "dark",
}: WorkoutDiscardFeedbackModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardTranslate = useRef(new Animated.Value(18)).current;

  useEffect(() => {
    if (!visible) {
      cardOpacity.setValue(0);
      cardTranslate.setValue(18);
      return;
    }

    Animated.parallel([
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.spring(cardTranslate, {
        toValue: 0,
        friction: 8,
        tension: 110,
        useNativeDriver: true,
      }),
    ]).start();
  }, [cardOpacity, cardTranslate, visible]);

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onSkip}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Skip"
          accessibilityRole="button"
          onPress={onSkip}
          style={styles.backdropPressable}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 48 : 72}
            style={styles.blur}
            tint={theme.mode === "dark" ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              {
                backgroundColor:
                  theme.mode === "dark"
                    ? "rgba(0,0,0,0.5)"
                    : "rgba(18, 25, 48, 0.22)",
              },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <Animated.View
            style={[
              styles.card,
              {
                opacity: cardOpacity,
                transform: [{ translateY: cardTranslate }],
              },
            ]}
          >
            <Text accessibilityRole="header" style={styles.title}>
              Why didn’t you finish?
            </Text>
            <Text style={styles.subtitle}>Quick tap — helps us improve FitFo.</Text>

            <View style={styles.reasons}>
              {WORKOUT_DISCARD_REASONS.map((entry) => (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityLabel={entry.label}
                  onPress={() => onSelect(entry.id)}
                  style={({ pressed }) => [
                    styles.reasonBtn,
                    pressed ? styles.reasonBtnPressed : null,
                  ]}
                >
                  <Text style={styles.reasonLabel}>{entry.label}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip"
              onPress={onSkip}
              style={({ pressed }) => [
                styles.skipBtn,
                pressed ? styles.skipBtnPressed : null,
              ]}
            >
              <Text style={styles.skipLabel}>Skip</Text>
            </Pressable>
          </Animated.View>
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
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
    },
    blur: {
      ...StyleSheet.absoluteFillObject,
    },
    blurTint: {
      ...StyleSheet.absoluteFillObject,
    },
    cardRail: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
      padding: 20,
      paddingBottom: Math.max(28, 20),
    },
    card: {
      width: "100%",
      borderRadius: 28,
      backgroundColor: theme.mode === "dark" ? "#111111" : theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255,255,255,0.08)"
          : theme.colors.borderSoft,
      paddingHorizontal: 22,
      paddingTop: 24,
      paddingBottom: 18,
      gap: 14,
      ...theme.shadows.card,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      fontFamily: F.regular,
      fontSize: 14,
      color: theme.colors.textMuted,
      marginTop: -6,
    },
    reasons: {
      gap: 8,
      marginTop: 4,
    },
    reasonBtn: {
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 16,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255,255,255,0.06)"
          : theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255,255,255,0.08)"
          : theme.colors.borderSoft,
    },
    reasonBtnPressed: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 138, 76, 0.18)"
          : "rgba(255, 138, 76, 0.12)",
      borderColor: theme.colors.primary,
    },
    reasonLabel: {
      fontFamily: F.medium,
      fontSize: 15,
      color: theme.colors.textPrimary,
      textAlign: "center",
    },
    skipBtn: {
      alignItems: "center",
      paddingVertical: 10,
    },
    skipBtnPressed: {
      opacity: 0.7,
    },
    skipLabel: {
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.textMuted,
    },
  });
