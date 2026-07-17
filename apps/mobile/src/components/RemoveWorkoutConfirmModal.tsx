import {
  useEffect,
  useMemo,
  useRef } from "react";
import { BlurView } from "expo-blur";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal } from "../lib/appInsets";
import { Text } from "./LocalizedText";

import { getTheme, type ThemeMode } from "../theme";

interface RemoveWorkoutConfirmModalProps {
  visible: boolean;
  workoutTitle?: string | null;
  isRemoving?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  themeMode?: ThemeMode;
}

export function RemoveWorkoutConfirmModal({
  visible,
  workoutTitle,
  isRemoving = false,
  onCancel,
  onConfirm,
  themeMode = "dark",
}: RemoveWorkoutConfirmModalProps) {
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
  const showTitle = trimmedTitle.length > 0 && trimmedTitle.toLowerCase() !== "custom draft";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={isRemoving ? undefined : onCancel}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          disabled={isRemoving}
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
            <Text accessibilityRole="header" style={styles.title}>
              Remove workout?
            </Text>

            {showTitle ? (
              <Text style={styles.workoutTitle} numberOfLines={2}>
                {trimmedTitle}
              </Text>
            ) : (
              <Text style={styles.body}>This can&apos;t be undone.</Text>
            )}

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={isRemoving}
                onPress={onCancel}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed && !isRemoving ? styles.buttonPressed : null,
                ]}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>

              <View style={styles.actionDivider} />

              <Pressable
                accessibilityRole="button"
                disabled={isRemoving}
                onPress={onConfirm}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed && !isRemoving ? styles.buttonPressed : null,
                ]}
              >
                {isRemoving ? (
                  <ActivityIndicator color={theme.colors.error} size="small" />
                ) : (
                  <Text style={styles.removeButtonText}>Remove</Text>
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
      paddingHorizontal: 32,
      paddingVertical: 32,
    },
    card: {
      width: "100%",
      maxWidth: 300,
      alignSelf: "center",
      borderRadius: 20,
      backgroundColor: theme.colors.surface,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
      textAlign: "center",
      paddingHorizontal: 20,
      paddingTop: 20,
      paddingBottom: 6,
    },
    workoutTitle: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 19,
      fontFamily: "Satoshi-Regular",
      textAlign: "center",
      paddingHorizontal: 20,
      paddingBottom: 16,
    },
    body: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 19,
      fontFamily: "Satoshi-Regular",
      textAlign: "center",
      paddingHorizontal: 20,
      paddingBottom: 16,
    },
    actions: {
      flexDirection: "row",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    actionButton: {
      flex: 1,
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    actionDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
    },
    cancelButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
    },
    removeButtonText: {
      color: theme.colors.error,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    buttonPressed: {
      opacity: 0.7,
    },
  });
