import { useEffect, useRef } from "react";
import { FitFoModal } from "../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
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

interface WelcomeBackModalProps {
  visible: boolean;
  onDismiss: () => void;
  onCreateWorkout?: () => void;
  themeMode?: ThemeMode;
}

export function WelcomeBackModal({
  visible,
  onDismiss,
  onCreateWorkout,
  themeMode = "dark",
}: WelcomeBackModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const iconScale = useRef(new Animated.Value(0.7)).current;
  const iconOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      iconScale.setValue(0.7);
      iconOpacity.setValue(0);
      return;
    }

    Animated.parallel([
      Animated.timing(iconOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.spring(iconScale, {
        toValue: 1,
        friction: 5,
        tension: 120,
        useNativeDriver: true,
      }),
    ]).start();
  }, [iconOpacity, iconScale, visible]);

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
                ? { backgroundColor: "rgba(0, 0, 0, 0.38)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.22)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <View style={styles.card}>
            <Animated.View
              style={[
                styles.headerIcon,
                {
                  opacity: iconOpacity,
                  transform: [{ scale: iconScale }],
                },
              ]}
            >
              <Ionicons
                color={theme.colors.primary}
                name="flash-outline"
                size={22}
              />
            </Animated.View>

            <Text accessibilityRole="header" style={styles.title}>
              Yo, you're back.
            </Text>

            <View style={styles.bodyWrap}>
              <Text style={styles.body}>
                Good to see you. Lock back in. Create a new workout and get
                after it.
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create a workout"
              onPress={() => {
                onDismiss();
                onCreateWorkout?.();
              }}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed ? styles.primaryButtonPressed : null,
              ]}
            >
              <Text style={styles.primaryButtonText}>Create a workout</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Maybe later"
              onPress={onDismiss}
              style={({ pressed }) => [
                styles.skipButton,
                pressed ? styles.skipButtonPressed : null,
              ]}
            >
              <Text style={styles.skipButtonText}>Maybe later</Text>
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
    headerIcon: {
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
    primaryButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 14,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    primaryButtonPressed: {
      opacity: 0.92,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    skipButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
      marginTop: 4,
    },
    skipButtonPressed: {
      opacity: 0.6,
    },
    skipButtonText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
    },
  });
