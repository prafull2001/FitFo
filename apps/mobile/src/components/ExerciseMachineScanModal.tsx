import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { ExerciseMachinePhotoSource } from "../lib/pickExerciseMachinePhoto";

interface ExerciseMachineScanModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectSource: (source: ExerciseMachinePhotoSource) => void;
  themeMode?: ThemeMode;
  /** Render inside an existing modal instead of opening another RN Modal. */
  embedded?: boolean;
  eyebrow?: string;
  title?: string;
  body?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
}

export function ExerciseMachineScanModal({
  visible,
  onClose,
  onSelectSource,
  themeMode = "dark",
  embedded = false,
  eyebrow = "MACHINE SCAN",
  title = "Snap the equipment",
  body = "Take a picture of the gym machine and we'll choose the exercise for you.",
  primaryLabel = "Take photo",
  secondaryLabel = "Choose from library",
}: ExerciseMachineScanModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (!visible) {
    return null;
  }

  const sheet = (
    <View style={embedded ? styles.embeddedSheet : styles.sheet}>
      <View style={styles.handle} />

      <View style={styles.iconWrap}>
        <Ionicons color={theme.colors.primary} name="camera-outline" size={28} />
      </View>

      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => onSelectSource("camera")}
          style={({ pressed }) => [
            styles.primaryButton,
            pressed ? styles.primaryButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.surface} name="camera" size={18} />
          <Text style={styles.primaryButtonText}>{primaryLabel}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => onSelectSource("library")}
          style={({ pressed }) => [
            styles.secondaryButton,
            pressed ? styles.secondaryButtonPressed : null,
          ]}
        >
          <Ionicons color={theme.colors.textPrimary} name="images-outline" size={18} />
          <Text style={styles.secondaryButtonText}>{secondaryLabel}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onClose}
          style={styles.cancelButton}
        >
          <Text style={styles.cancelButtonText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );

  if (embedded) {
    return (
      <View style={styles.embeddedOverlay} pointerEvents="box-none">
        <Pressable
          accessibilityLabel="Close machine scan"
          onPress={onClose}
          style={styles.embeddedBackdrop}
        />
        {sheet}
      </View>
    );
  }

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close machine scan"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        {sheet}
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    embeddedOverlay: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
      zIndex: 30,
    },
    embeddedBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    sheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
    },
    embeddedSheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.border,
      marginBottom: 18,
    },
    iconWrap: {
      width: 56,
      height: 56,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      marginBottom: 14,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
      marginTop: 4,
      textAlign: "center",
    },
    body: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textMuted,
      marginTop: 8,
      textAlign: "center",
      maxWidth: 300,
    },
    actions: {
      width: "100%",
      marginTop: 22,
      gap: 10,
    },
    primaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.surface,
    },
    secondaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    secondaryButtonPressed: {
      opacity: 0.85,
    },
    secondaryButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    cancelButton: {
      alignItems: "center",
      paddingVertical: 10,
    },
    cancelButtonText: {
      fontFamily: F.medium,
      fontSize: 15,
      color: theme.colors.textMuted,
    },
  });
