import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "./LocalizedText";

import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

export interface WorkoutDetailsDraft {
  name: string;
  description: string;
}

interface WorkoutDetailsEditModalProps {
  visible: boolean;
  initialName: string;
  initialDescription?: string;
  onCancel: () => void;
  onSave: (draft: WorkoutDetailsDraft) => void;
  themeMode?: ThemeMode;
}

export function WorkoutDetailsEditModal({
  visible,
  initialName,
  initialDescription = "",
  onCancel,
  onSave,
  themeMode = "light",
}: WorkoutDetailsEditModalProps) {
  const theme = getTheme(themeMode);
  const insets = useScreenInsets();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const nameRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setName(initialName);
    setDescription(initialDescription);
    const timer = setTimeout(() => nameRef.current?.focus(), 260);
    return () => clearTimeout(timer);
  }, [initialName, initialDescription, visible]);

  const handleSave = () => {
    onSave({ name: name.trim(), description: description.trim() });
  };

  return (
    <FitFoModal
      animationType="slide"
      transparent
      visible={visible}
      onRequestClose={onCancel}
      presentationStyle="overFullScreen"
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.overlay}
      >
        <Pressable style={styles.backdrop} onPress={onCancel} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 16) + 4 },
          ]}
        >
          <View style={styles.handle} />
          <Text style={styles.title}>Edit workout</Text>

          <View style={styles.field}>
            <Text style={styles.label}>Name</Text>
            <TextInput
              ref={nameRef}
              value={name}
              onChangeText={setName}
              placeholder="Workout name"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              maxLength={200}
              returnKeyType="next"
              autoCapitalize="words"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Description</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Add a description (optional)"
              placeholderTextColor={theme.colors.textMuted}
              style={[styles.input, styles.inputMultiline]}
              maxLength={2000}
              multiline
            />
          </View>

          <View style={styles.actions}>
            <Pressable
              onPress={onCancel}
              style={({ pressed }) => [
                styles.button,
                styles.cancelButton,
                pressed ? styles.pressed : null,
              ]}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={handleSave}
              style={({ pressed }) => [
                styles.button,
                styles.saveButton,
                pressed ? styles.pressed : null,
              ]}
              accessibilityRole="button"
            >
              <Text style={styles.saveText}>Save</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.5)",
    },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingHorizontal: 22,
      paddingTop: 12,
      gap: 16,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.card,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 5,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 4,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.5,
    },
    field: {
      gap: 8,
    },
    label: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    input: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 17,
      minHeight: 52,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    inputMultiline: {
      minHeight: 88,
      fontFamily: F.medium,
      fontSize: 15,
      textAlignVertical: "top",
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4,
    },
    button: {
      flex: 1,
      minHeight: 52,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    cancelButton: {
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    saveButton: {
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    cancelText: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    saveText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.85,
    },
  });
