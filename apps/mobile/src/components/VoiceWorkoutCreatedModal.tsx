import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal } from "../lib/appInsets";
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

function isRecoveryWarning(text: string): boolean {
  return /\b(fatigu|recover|sore|readiness|ready to train|monitor effort)\b/i.test(
    text,
  );
}

function warningIconName(text: string): keyof typeof Ionicons.glyphMap {
  return isRecoveryWarning(text) ? "pulse" : "alert-circle";
}

function warningLabel(text: string): string {
  return isRecoveryWarning(text) ? "Fatigue alert" : "Heads-up";
}

export function VoiceWorkoutCreatedModal({
  visible,
  warnings,
  themeMode = "dark",
  onDismiss,
}: VoiceWorkoutCreatedModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const hasRecoveryWarning = warnings.some(isRecoveryWarning);

  return (
    <FitFoModal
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

          {warnings.length > 0 ? (
            <View style={styles.warningsSection}>
              <View style={styles.warningsSectionHeader}>
                <Ionicons
                  color={theme.colors.primaryBright}
                  name={hasRecoveryWarning ? "fitness" : "information-circle"}
                  size={16}
                />
                <Text style={styles.warningsSectionTitle}>
                  {hasRecoveryWarning ? "Recovery heads-up" : "Before you train"}
                </Text>
              </View>

              <ScrollView
                bounces={false}
                contentContainerStyle={styles.warningsContent}
                showsVerticalScrollIndicator={false}
                style={styles.warningsScroll}
              >
                {warnings.map((warning) => {
                  const recovery = isRecoveryWarning(warning);
                  return (
                    <View
                      key={warning}
                      style={[
                        styles.warningCard,
                        recovery ? styles.warningCardRecovery : null,
                      ]}
                    >
                      <View
                        style={[
                          styles.warningAccent,
                          recovery ? styles.warningAccentRecovery : null,
                        ]}
                      />
                      <View style={styles.warningBody}>
                        <View style={styles.warningHeaderRow}>
                          <View
                            style={[
                              styles.warningIconBadge,
                              recovery ? styles.warningIconBadgeRecovery : null,
                            ]}
                          >
                            <Ionicons
                              color={theme.colors.primaryBright}
                              name={warningIconName(warning)}
                              size={16}
                            />
                          </View>
                          <Text style={styles.warningLabel}>
                            {warningLabel(warning)}
                          </Text>
                        </View>
                        <Text style={styles.warningText}>{warning}</Text>
                      </View>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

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
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  const warningSurface = isDark
    ? "rgba(255, 111, 34, 0.14)"
    : "rgba(71, 88, 240, 0.08)";
  const warningBorder = isDark
    ? "rgba(255, 130, 56, 0.42)"
    : "rgba(71, 88, 240, 0.22)";
  const warningAccent = isDark ? theme.colors.primaryBright : theme.colors.primary;

  return StyleSheet.create({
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
      borderColor: isDark ? theme.colors.borderSoft : "transparent",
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
    warningsSection: {
      marginTop: 6,
      gap: 10,
    },
    warningsSectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    warningsSectionTitle: {
      color: theme.colors.primaryBright,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    warningsScroll: {
      maxHeight: 240,
    },
    warningsContent: {
      gap: 10,
      paddingBottom: 2,
    },
    warningCard: {
      flexDirection: "row",
      overflow: "hidden",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: warningBorder,
      backgroundColor: warningSurface,
    },
    warningCardRecovery: {
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.18)"
        : "rgba(71, 88, 240, 0.1)",
      borderColor: isDark
        ? "rgba(255, 130, 56, 0.55)"
        : "rgba(71, 88, 240, 0.28)",
    },
    warningAccent: {
      width: 4,
      backgroundColor: warningAccent,
    },
    warningAccentRecovery: {
      backgroundColor: theme.colors.primary,
    },
    warningBody: {
      flex: 1,
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    warningHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    warningIconBadge: {
      width: 28,
      height: 28,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.22)"
        : "rgba(71, 88, 240, 0.12)",
    },
    warningIconBadgeRecovery: {
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.3)"
        : "rgba(71, 88, 240, 0.16)",
    },
    warningLabel: {
      color: theme.colors.primaryBright,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    warningText: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      lineHeight: 22,
      letterSpacing: -0.2,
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
};
