import { useEffect, useMemo, useRef, useState } from "react";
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

import type { MergeAccountMethod } from "../lib/api";
import { getTheme, type ThemeMode } from "../theme";

interface AccountMergeConfirmModalProps {
  visible: boolean;
  method: MergeAccountMethod;
  isMerging?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  themeMode?: ThemeMode;
}

function methodLabel(method: MergeAccountMethod): string {
  switch (method) {
    case "apple":
      return "Apple ID";
    case "google":
      return "Google account";
    case "phone":
      return "phone number";
  }
}

export function AccountMergeConfirmModal({
  visible,
  method,
  isMerging = false,
  onCancel,
  onConfirm,
  themeMode = "dark",
}: AccountMergeConfirmModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.96)).current;
  const [step, setStep] = useState<1 | 2 | 3>(1);

  useEffect(() => {
    if (!visible) {
      cardOpacity.setValue(0);
      cardScale.setValue(0.96);
      setStep(1);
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

  const handleCancel = () => {
    if (isMerging) {
      return;
    }
    onCancel();
  };

  const linkedLabel = methodLabel(method);

  const body =
    step === 1
      ? `The other FitFo account tied to this ${linkedLabel} will be permanently deleted. Its username, profile photo, fitness preferences, and settings will be discarded — only workout history and logs will be moved into this account.`
      : step === 2
        ? "This cannot be undone. The other account will lose access immediately. Any subscription, coaching link, or referral perks on that account may not transfer — this account's settings always win."
        : `You're about to merge the other account into this one and link its ${linkedLabel} here. Confirm only if you own both accounts.`;

  const title =
    step === 1
      ? "Merge accounts?"
      : step === 2
        ? "Understand the risks"
        : "Confirm merge";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={isMerging ? undefined : handleCancel}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          disabled={isMerging}
          onPress={handleCancel}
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
              <Ionicons color={theme.colors.primary} name="git-merge-outline" size={22} />
            </View>

            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>

            <Text style={styles.body}>{body}</Text>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={isMerging}
                onPress={handleCancel}
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && !isMerging ? styles.buttonPressed : null,
                ]}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>

              {step < 3 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={isMerging}
                  onPress={() => setStep((current) => (current === 1 ? 2 : 3))}
                  style={({ pressed }) => [
                    styles.continueButton,
                    pressed && !isMerging ? styles.buttonPressed : null,
                  ]}
                >
                  <Text style={styles.continueButtonText}>Continue</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={isMerging}
                  onPress={onConfirm}
                  style={({ pressed }) => [
                    styles.mergeButton,
                    pressed && !isMerging ? styles.buttonPressed : null,
                    isMerging ? styles.mergeButtonDisabled : null,
                  ]}
                >
                  {isMerging ? (
                    <ActivityIndicator color={theme.colors.primary} size="small" />
                  ) : (
                    <Text style={styles.mergeButtonText}>Merge accounts</Text>
                  )}
                </Pressable>
              )}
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
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.08)",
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
    continueButton: {
      minHeight: 50,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    continueButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    mergeButton: {
      minHeight: 50,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.08)",
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
    },
    mergeButtonDisabled: {
      opacity: 0.7,
    },
    mergeButtonText: {
      color: theme.colors.primary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    buttonPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.985 }],
    },
  });
