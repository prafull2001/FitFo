import { useEffect, useMemo, useRef } from "react";
import { FitFoModal } from "../lib/appInsets";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";

import { getTheme, type ThemeMode } from "../theme";

interface UnscheduleWorkoutConfirmModalProps {
  visible: boolean;
  workoutTitle?: string | null;
  isUnscheduling?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  themeMode?: ThemeMode;
}

export function UnscheduleWorkoutConfirmModal({
  visible,
  workoutTitle,
  isUnscheduling = false,
  onCancel,
  onConfirm,
  themeMode = "dark",
}: UnscheduleWorkoutConfirmModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.96)).current;

  useEffect(() => {
    if (!visible) {
      cardOpacity.setValue(0);
      cardScale.setValue(0.96);
      return;
    }

    Animated.parallel([
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.spring(cardScale, {
        toValue: 1,
        friction: 7,
        tension: 110,
        useNativeDriver: true,
      }),
    ]).start();
  }, [cardOpacity, cardScale, visible]);

  const trimmedTitle = workoutTitle?.trim() || "";
  const showTitle =
    trimmedTitle.length > 0 && trimmedTitle.toLowerCase() !== "custom draft";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={isUnscheduling ? undefined : onCancel}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          disabled={isUnscheduling}
          onPress={onCancel}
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
              theme.mode === "dark"
                ? { backgroundColor: "rgba(0, 0, 0, 0.42)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.24)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <Animated.View
            style={[
              styles.card,
              {
                opacity: cardOpacity,
                transform: [{ scale: cardScale }],
              },
            ]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={theme.colors.primary} name="calendar-outline" size={22} />
            </View>

            <Text accessibilityRole="header" style={styles.title}>
              Unschedule this workout?
            </Text>

            {showTitle ? (
              <Text numberOfLines={2} style={styles.workoutTitle}>
                {trimmedTitle}
              </Text>
            ) : null}

            <Text style={styles.body}>
              It will be removed from your calendar. Saved copies stay in your library.
            </Text>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={isUnscheduling}
                onPress={onCancel}
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && !isUnscheduling ? styles.buttonPressed : null,
                ]}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isUnscheduling}
                onPress={onConfirm}
                style={({ pressed }) => [
                  styles.confirmButton,
                  pressed && !isUnscheduling ? styles.buttonPressed : null,
                  isUnscheduling ? styles.confirmButtonDisabled : null,
                ]}
              >
                {isUnscheduling ? (
                  <ActivityIndicator color={theme.colors.error} size="small" />
                ) : (
                  <Text style={styles.confirmButtonText}>Unschedule</Text>
                )}
              </Pressable>
            </View>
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
      justifyContent: "center",
      paddingHorizontal: 24,
      paddingVertical: 32,
    },
    card: {
      width: "100%",
      maxWidth: 360,
      alignSelf: "center",
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 22,
      paddingTop: 22,
      paddingBottom: 18,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    iconWrap: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.1)",
      marginBottom: 14,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      textAlign: "center",
      marginBottom: 8,
    },
    workoutTitle: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textAlign: "center",
      marginBottom: 8,
    },
    body: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Regular",
      textAlign: "center",
      marginBottom: 18,
    },
    actions: {
      gap: 10,
    },
    cancelButton: {
      minHeight: 50,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    cancelButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    confirmButton: {
      minHeight: 50,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(232, 152, 144, 0.12)" : theme.colors.errorSoft,
      borderWidth: 1.5,
      borderColor: theme.colors.error,
    },
    confirmButtonDisabled: {
      opacity: 0.7,
    },
    confirmButtonText: {
      color: theme.colors.error,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    buttonPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.985 }],
    },
  });
