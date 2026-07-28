import { useEffect, useMemo, useRef } from "react";
import { FitFoModal } from "../lib/appInsets";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { getTheme, type ThemeMode } from "../theme";

interface WorkoutProgressionNoticeModalProps {
  visible: boolean;
  message: string;
  onDismiss: () => void;
  onOpenProgramming?: () => void;
  themeMode?: ThemeMode;
}

export function WorkoutProgressionNoticeModal({
  visible,
  message,
  onDismiss,
  onOpenProgramming,
  themeMode = "dark",
}: WorkoutProgressionNoticeModalProps) {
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

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onDismiss}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onDismiss}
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
              <Ionicons
                color={theme.colors.primary}
                name="checkmark-circle-outline"
                size={22}
              />
            </View>

            <Text accessibilityRole="header" style={styles.title}>
              Workout saved
            </Text>

            <View style={styles.bodyWrap}>
              <Text style={styles.body}>{message}</Text>
            </View>

            <View style={styles.actions}>
              {onOpenProgramming ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open Programming"
                  onPress={onOpenProgramming}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    pressed ? styles.buttonPressed : null,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>Open Programming</Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Got it"
                onPress={onDismiss}
                style={({ pressed }) => [
                  onOpenProgramming ? styles.secondaryButton : styles.primaryButton,
                  pressed ? styles.buttonPressed : null,
                ]}
              >
                <Text
                  style={
                    onOpenProgramming
                      ? styles.secondaryButtonText
                      : styles.primaryButtonText
                  }
                >
                  Got it
                </Text>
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
      maxWidth: 380,
      alignSelf: "center",
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 22,
      paddingTop: 22,
      paddingBottom: 20,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    iconWrap: {
      height: 46,
      width: 46,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 14,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
      textAlign: "center",
      marginBottom: 12,
    },
    bodyWrap: {
      marginBottom: 20,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
    actions: {
      gap: 10,
    },
    primaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    secondaryButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    buttonPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.985 }],
    },
  });
