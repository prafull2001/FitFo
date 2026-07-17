import {
  useEffect,
  useRef } from "react";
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
import { FitFoModal } from "../lib/appInsets";
import { Text } from "./LocalizedText";

import { openInstagramApp, openTikTokApp } from "../lib/openSocialApps";
import { getTheme, type ThemeMode } from "../theme";

interface PostPaywallWelcomeModalProps {
  visible: boolean;
  onDismiss: () => void;
  onBuildPlan?: () => void;
  themeMode?: ThemeMode;
}

export function PostPaywallWelcomeModal({
  visible,
  onDismiss,
  onBuildPlan,
  themeMode = "dark",
}: PostPaywallWelcomeModalProps) {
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
            intensity={Platform.OS === "ios" ? 36 : 48}
            style={styles.blur}
            tint={theme.mode === "dark" ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              theme.mode === "dark"
                ? { backgroundColor: "rgba(0, 0, 0, 0.52)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.28)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <View style={styles.card}>
            <View style={styles.cardInner}>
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
                  name="barbell-outline"
                  size={22}
                />
              </Animated.View>

              <Text accessibilityRole="header" style={styles.title}>
                Build Your First Plan
              </Text>

              <View style={styles.bodyWrap}>
                <Text style={styles.body}>
                  Create a custom workout plan tailored to your goals. Fitfo
                  schedules every session and tracks your progress automatically.
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Build my plan"
                onPress={() => {
                  onDismiss();
                  onBuildPlan?.();
                }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed ? styles.primaryButtonPressed : null,
                ]}
              >
                <Text style={styles.primaryButtonText}>Build my plan</Text>
              </Pressable>

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>or find workouts to import</Text>
                <View style={styles.dividerLine} />
              </View>

              <View style={styles.socialRow}>
                <Pressable
                  accessibilityLabel="Open Instagram"
                  accessibilityRole="button"
                  onPress={() => {
                    void openInstagramApp();
                  }}
                  style={({ pressed }) => [
                    styles.socialButton,
                    pressed ? styles.socialButtonPressed : null,
                  ]}
                >
                  <Ionicons color="#E4405F" name="logo-instagram" size={22} />
                  <Text style={styles.socialButtonText}>Instagram</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="Open TikTok"
                  accessibilityRole="button"
                  onPress={() => {
                    void openTikTokApp();
                  }}
                  style={({ pressed }) => [
                    styles.socialButton,
                    pressed ? styles.socialButtonPressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.textPrimary}
                    name="logo-tiktok"
                    size={22}
                  />
                  <Text style={styles.socialButtonText}>TikTok</Text>
                </Pressable>
              </View>

              <Text style={styles.hint}>
                Scroll the feed, then Share → Fitfo to turn any workout video into
                a real routine.
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continue in Fitfo"
                onPress={onDismiss}
                style={({ pressed }) => [
                  styles.skipButton,
                  pressed ? styles.skipButtonPressed : null,
                ]}
              >
                <Text style={styles.skipButtonText}>Continue in Fitfo</Text>
              </Pressable>
            </View>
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
      borderRadius: 24,
      backgroundColor:
        theme.mode === "dark" ? "#141416" : theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    cardInner: {
      paddingHorizontal: 24,
      paddingTop: 24,
      paddingBottom: 18,
    },
    headerIcon: {
      height: 44,
      width: 44,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 16,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.45,
      textAlign: "center",
      marginBottom: 10,
    },
    bodyWrap: {
      gap: 0,
      marginBottom: 16,
    },
    body: {
      color: theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
    },
    bodyParagraph: {
      marginTop: 12,
    },
    socialRow: {
      flexDirection: "row",
      gap: 12,
      marginBottom: 12,
    },
    socialButton: {
      flex: 1,
      minHeight: 50,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    socialButtonPressed: {
      opacity: 0.88,
    },
    socialButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 17,
      textAlign: "center",
      marginBottom: 14,
    },
    primaryButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 15,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      marginBottom: 16,
    },
    primaryButtonPressed: {
      opacity: 0.92,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    dividerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 12,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: theme.colors.borderSoft,
    },
    dividerText: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
    },
    skipButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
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
