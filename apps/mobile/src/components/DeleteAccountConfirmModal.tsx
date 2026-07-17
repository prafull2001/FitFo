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

import { getTheme, type ThemeMode } from "../theme";

interface DeleteAccountConfirmModalProps {
  visible: boolean;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  themeMode?: ThemeMode;
}

export function DeleteAccountConfirmModal({
  visible,
  isDeleting = false,
  onCancel,
  onConfirm,
  themeMode = "dark",
}: DeleteAccountConfirmModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.96)).current;
  const [step, setStep] = useState<1 | 2>(1);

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
    if (isDeleting) return;
    onCancel();
  };

  const finalBody =
    Platform.OS === "ios"
      ? "Once you confirm, all of your Fitfo data will be deleted and you'll be signed out. For Sign in with Apple, Fitfo will also be unlinked from your Apple ID."
      : "Once you confirm, all of your Fitfo data will be deleted and you'll be signed out.";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={isDeleting ? undefined : handleCancel}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          disabled={isDeleting}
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
              <Ionicons color={theme.colors.error} name="warning-outline" size={22} />
            </View>

            <Text accessibilityRole="header" style={styles.title}>
              {step === 1 ? "Delete your account?" : "Are you sure?"}
            </Text>

            <Text style={styles.body}>
              {step === 1
                ? "This permanently removes your profile, saved workouts, schedule, completed sessions, and all body-weight history. This cannot be undone."
                : finalBody}
            </Text>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={isDeleting}
                onPress={handleCancel}
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && !isDeleting ? styles.buttonPressed : null,
                ]}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>

              {step === 1 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={isDeleting}
                  onPress={() => setStep(2)}
                  style={({ pressed }) => [
                    styles.continueButton,
                    pressed && !isDeleting ? styles.buttonPressed : null,
                  ]}
                >
                  <Text style={styles.continueButtonText}>Continue</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={isDeleting}
                  onPress={onConfirm}
                  style={({ pressed }) => [
                    styles.deleteButton,
                    pressed && !isDeleting ? styles.buttonPressed : null,
                    isDeleting ? styles.deleteButtonDisabled : null,
                  ]}
                >
                  {isDeleting ? (
                    <ActivityIndicator color={theme.colors.error} size="small" />
                  ) : (
                    <Text style={styles.deleteButtonText}>Delete Account</Text>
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
      backgroundColor: theme.colors.errorSoft,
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
    deleteButton: {
      minHeight: 50,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(232, 152, 144, 0.12)" : theme.colors.errorSoft,
      borderWidth: 1.5,
      borderColor: theme.colors.error,
    },
    deleteButtonDisabled: {
      opacity: 0.7,
    },
    deleteButtonText: {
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
