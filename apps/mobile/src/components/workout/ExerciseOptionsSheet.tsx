import React, { useEffect, useRef } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;

export interface ExerciseOptionsSheetProps {
  exerciseName: string | null;
  visible: boolean;
  onClose: () => void;
  onEdit: () => void;
  /** Opens the form guide / exercise info for this movement. */
  onInfo?: () => void;
  /** Flips the logging weight unit (lb ↔ kg). */
  onToggleWeightUnit?: () => void;
  /** Current logging unit, used to label the toggle. */
  weightUnit?: "lb" | "kg";
  onSnapWeight?: () => void;
  onSubstitute?: () => void;
  onDislike?: () => void;
  /** Opens the whole-workout editor (reorder, rename, discard, add). */
  onEditWorkout?: () => void;
  onRemove: () => void;
}

type OptionTone = "default" | "destructive";

function OptionRow({
  label,
  icon,
  tone = "default",
  onPress,
  showDivider = true,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone?: OptionTone;
  onPress: () => void;
  showDivider?: boolean;
}) {
  const isDestructive = tone === "destructive";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        showDivider && styles.optionRowDivider,
        pressed && styles.optionRowPressed,
      ]}
    >
      <Ionicons
        color={isDestructive ? C.error : C.textPrimary}
        name={icon}
        size={18}
      />
      <Text
        style={[
          styles.optionLabel,
          isDestructive && styles.optionLabelDestructive,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export default function ExerciseOptionsSheet({
  exerciseName,
  visible,
  onClose,
  onEdit,
  onInfo,
  onToggleWeightUnit,
  weightUnit,
  onSnapWeight,
  onSubstitute,
  onDislike,
  onEditWorkout,
  onRemove,
}: ExerciseOptionsSheetProps) {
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

  const options: {
    key: string;
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    tone?: OptionTone;
    onPress: () => void;
  }[] = [
    {
      key: "edit",
      icon: "create-outline",
      label: "Edit exercise",
      onPress: () => runAndClose(onEdit),
    },
  ];
  if (onInfo) {
    options.push({
      key: "info",
      icon: "information-circle-outline",
      label: "Exercise info",
      onPress: () => runAndClose(onInfo),
    });
  }
  if (onToggleWeightUnit) {
    options.push({
      key: "toggle-unit",
      icon: "swap-vertical-outline",
      label: weightUnit === "kg" ? "Switch to lb" : "Switch to kg",
      onPress: () => runAndClose(onToggleWeightUnit),
    });
  }
  if (onSnapWeight) {
    options.push({
      key: "snap-weight",
      icon: "camera-outline",
      label: "Snap weight",
      onPress: () => runAndClose(onSnapWeight),
    });
  }
  if (onSubstitute) {
    options.push({
      key: "substitute",
      icon: "swap-horizontal",
      label: "Substitute",
      onPress: () => runAndClose(onSubstitute),
    });
  }
  if (onDislike) {
    options.push({
      key: "dislike",
      icon: "hand-left-outline",
      label: "Don't use again",
      onPress: () => runAndClose(onDislike),
    });
  }
  if (onEditWorkout) {
    options.push({
      key: "edit-workout",
      icon: "options-outline",
      label: "Edit workout",
      onPress: () => runAndClose(onEditWorkout),
    });
  }
  options.push({
    key: "remove",
    icon: "trash-outline",
    label: "Remove",
    tone: "destructive",
    onPress: () => runAndClose(onRemove),
  });

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Pressable
        accessibilityLabel="Close exercise options"
        onPress={onClose}
        style={styles.backdrop}
      />
      <Animated.View
        style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}
      >
        <View style={styles.handle} />
        <Text style={styles.title} numberOfLines={2}>
          {exerciseName}
        </Text>

        <View style={styles.optionsCard}>
          {options.map((option, index) => (
            <OptionRow
              key={option.key}
              icon={option.icon}
              label={option.label}
              onPress={option.onPress}
              showDivider={index < options.length - 1}
              tone={option.tone}
            />
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => [
            styles.cancelBtn,
            pressed && styles.cancelBtnPressed,
          ]}
        >
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "flex-end",
    zIndex: 20,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 12,
  },
  handle: {
    alignSelf: "center",
    backgroundColor: C.surfaceStrong,
    borderRadius: 999,
    height: 4,
    marginBottom: 4,
    width: 38,
  },
  title: {
    color: C.textPrimary,
    fontFamily: F.bold,
    fontSize: 17,
    lineHeight: 22,
    paddingHorizontal: 4,
    textAlign: "center",
  },
  optionsCard: {
    backgroundColor: C.surfaceMuted,
    borderColor: C.borderSoft,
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
    borderBottomColor: C.borderSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionRowPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.04)",
  },
  optionLabel: {
    color: C.textPrimary,
    flex: 1,
    fontFamily: F.semiBold,
    fontSize: 16,
  },
  optionLabelDestructive: {
    color: C.error,
  },
  cancelBtn: {
    alignItems: "center",
    backgroundColor: C.surfaceMuted,
    borderColor: C.borderSoft,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    minHeight: 50,
  },
  cancelBtnPressed: {
    opacity: 0.88,
  },
  cancelBtnText: {
    color: C.textPrimary,
    fontFamily: F.bold,
    fontSize: 16,
  },
});
