import { useEffect, useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";

import { getTheme, type ThemeMode } from "../theme";

interface CoachProUnlockedModalProps {
  visible: boolean;
  onDismiss: () => void;
  coachName?: string | null;
  themeMode?: ThemeMode;
}

export function CoachProUnlockedModal({
  visible,
  onDismiss,
  coachName,
  themeMode = "dark",
}: CoachProUnlockedModalProps) {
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

  const byLine = coachName ? `Unlocked by ${coachName}` : "Unlocked by your coach";

  return (
    <Modal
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
                  name="sparkles"
                  size={22}
                />
              </Animated.View>

              <Text translate={false} style={styles.eyebrow}>
                {byLine}
              </Text>
              <Text accessibilityRole="header" style={styles.title}>
                Fitfo Pro unlocked
              </Text>

              <Text style={styles.body}>
                You now have full Fitfo Pro for as long as you train with your
                coach. Everything is on, no subscription needed.
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continue"
                onPress={onDismiss}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed ? styles.primaryButtonPressed : null,
                ]}
              >
                <Text style={styles.primaryButtonText}>Let&apos;s go</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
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
      borderRadius: 24,
      backgroundColor: theme.mode === "dark" ? "#141416" : theme.colors.surface,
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
      paddingBottom: 20,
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
    eyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      textAlign: "center",
      marginBottom: 6,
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
    body: {
      color: theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
      marginBottom: 18,
    },
    primaryButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 15,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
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
  });
