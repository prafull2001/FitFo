import { useEffect, useRef } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

interface WorkoutPreviewExerciseMenuProps {
  exerciseName: string | null;
  visible: boolean;
  themeMode?: ThemeMode;
  onClose: () => void;
  onSubstitute: () => void;
  onDelete: () => void;
}

export function WorkoutPreviewExerciseMenu({
  exerciseName,
  visible,
  themeMode = "light",
  onClose,
  onSubstitute,
  onDelete,
}: WorkoutPreviewExerciseMenuProps) {
  const theme = getTheme(themeMode);
  const slideAnim = useRef(new Animated.Value(280)).current;

  useEffect(() => {
    if (!visible) {
      slideAnim.setValue(280);
      return;
    }
    Animated.spring(slideAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 68,
      friction: 12,
    }).start();
  }, [slideAnim, visible]);

  if (!visible || !exerciseName) {
    return null;
  }

  const runAndClose = (action: () => void) => {
    action();
    onClose();
  };

  return (
    <FitFoModal
      animationType="none"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close exercise options"
          onPress={onClose}
          style={styles.backdrop}
        />
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderSoft,
            },
            { transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View
            style={[
              styles.handle,
              { backgroundColor: theme.colors.surfaceStrong },
            ]}
          />
          <Text
            style={[styles.title, { color: theme.colors.textPrimary }]}
            numberOfLines={2}
          >
            {exerciseName}
          </Text>

          <View
            style={[
              styles.optionsCard,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.borderSoft,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => runAndClose(onSubstitute)}
              style={({ pressed }) => [
                styles.optionRow,
                styles.optionRowDivider,
                { borderBottomColor: theme.colors.borderSoft },
                pressed && styles.optionRowPressed,
              ]}
            >
              <Ionicons
                color={theme.colors.textPrimary}
                name="swap-horizontal"
                size={18}
              />
              <Text style={[styles.optionLabel, { color: theme.colors.textPrimary }]}>
                Substitute
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => runAndClose(onDelete)}
              style={({ pressed }) => [
                styles.optionRow,
                pressed && styles.optionRowPressed,
              ]}
            >
              <Ionicons color={theme.colors.error} name="trash-outline" size={18} />
              <Text style={[styles.optionLabel, { color: theme.colors.error }]}>
                Delete
              </Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.cancelBtn,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.borderSoft,
              },
              pressed && styles.cancelBtnPressed,
            ]}
          >
            <Text style={[styles.cancelBtnText, { color: theme.colors.textPrimary }]}>
              Cancel
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 12,
  },
  handle: {
    alignSelf: "center",
    borderRadius: 999,
    height: 4,
    marginBottom: 4,
    width: 38,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 17,
    lineHeight: 22,
    paddingHorizontal: 4,
    textAlign: "center",
  },
  optionsCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  optionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
  },
  optionRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionRowPressed: {
    opacity: 0.88,
  },
  optionLabel: {
    flex: 1,
    fontFamily: F.semiBold,
    fontSize: 16,
  },
  cancelBtn: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    minHeight: 50,
  },
  cancelBtnPressed: {
    opacity: 0.88,
  },
  cancelBtnText: {
    fontFamily: F.bold,
    fontSize: 16,
  },
});
