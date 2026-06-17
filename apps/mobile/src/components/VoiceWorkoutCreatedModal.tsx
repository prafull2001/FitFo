import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface VoiceWorkoutCreatedModalProps {
  visible: boolean;
  warnings: string[];
  themeMode?: ThemeMode;
  onDismiss: () => void;
}

export function VoiceWorkoutCreatedModal({
  visible,
  warnings,
  themeMode = "dark",
  onDismiss,
}: VoiceWorkoutCreatedModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Modal
      animationType="fade"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Dismiss workout created notice"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdropPressable}
        />

        <View style={styles.card}>
          <Pressable
            accessibilityLabel="Close"
            hitSlop={8}
            onPress={onDismiss}
            style={styles.closeButton}
          >
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>

          <View style={styles.headerIcon}>
            <Ionicons color={theme.colors.primary} name="checkmark-circle" size={24} />
          </View>

          <Text style={styles.eyebrow}>Voice workout</Text>
          <Text style={styles.title}>Workout created</Text>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.warningsContent}
            showsVerticalScrollIndicator={false}
            style={styles.warningsScroll}
          >
            {warnings.map((warning) => (
              <View key={warning} style={styles.warningRow}>
                <View style={styles.warningDot} />
                <Text style={styles.warningText}>{warning}</Text>
              </View>
            ))}
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed ? styles.primaryButtonPressed : null,
            ]}
          >
            <Text style={styles.primaryButtonText}>Got it</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.overlay,
    },
    card: {
      width: "100%",
      maxWidth: 380,
      maxHeight: "78%",
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      top: 16,
      right: 16,
      zIndex: 2,
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    headerIcon: {
      height: 44,
      width: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 6,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 26,
      letterSpacing: -0.8,
    },
    warningsScroll: {
      maxHeight: 220,
      marginTop: 4,
    },
    warningsContent: {
      gap: 12,
      paddingVertical: 4,
    },
    warningRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    warningDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      marginTop: 7,
    },
    warningText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    primaryButton: {
      marginTop: 8,
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonText: {
      color: "#fff",
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: 0.2,
    },
  });
