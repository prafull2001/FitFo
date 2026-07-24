import { useEffect, useRef } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { FitFoModal } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CompletedWorkoutHistoryOptionsSheetProps {
  onClose: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  themeMode?: ThemeMode;
  visible: boolean;
  workoutTitle: string;
}

type OptionTone = "default" | "destructive";

function OptionRow({
  icon,
  label,
  onPress,
  showDivider,
  theme,
  tone = "default",
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  showDivider: boolean;
  theme: ReturnType<typeof getTheme>;
  tone?: OptionTone;
}) {
  const isDestructive = tone === "destructive";
  const styles = createStyles(theme);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        showDivider ? styles.optionRowDivider : null,
        pressed ? styles.optionRowPressed : null,
      ]}
    >
      <Ionicons
        color={isDestructive ? theme.colors.error : theme.colors.textPrimary}
        name={icon}
        size={18}
      />
      <Text
        style={[
          styles.optionLabel,
          isDestructive ? styles.optionLabelDestructive : null,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function CompletedWorkoutHistoryOptionsSheet({
  onClose,
  onDelete,
  onEdit,
  themeMode = "dark",
  visible,
  workoutTitle,
}: CompletedWorkoutHistoryOptionsSheetProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const slideAnim = useRef(new Animated.Value(280)).current;

  useEffect(() => {
    if (!visible) {
      slideAnim.setValue(280);
      return;
    }
    Animated.spring(slideAnim, {
      friction: 12,
      tension: 68,
      toValue: 0,
      useNativeDriver: true,
    }).start();
  }, [slideAnim, visible]);

  if (!visible) {
    return null;
  }

  const runAndClose = (action: () => void) => {
    action();
    onClose();
  };

  const options: {
    icon: keyof typeof Ionicons.glyphMap;
    key: string;
    label: string;
    onPress: () => void;
    tone?: OptionTone;
  }[] = [];

  if (onEdit) {
    options.push({
      icon: "create-outline",
      key: "edit",
      label: "Edit workout",
      onPress: () => runAndClose(onEdit),
    });
  }
  if (onDelete) {
    options.push({
      icon: "trash-outline",
      key: "delete",
      label: "Delete workout",
      onPress: () => runAndClose(onDelete),
      tone: "destructive",
    });
  }

  return (
    <FitFoModal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View pointerEvents="box-none" style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close workout options"
          onPress={onClose}
          style={styles.backdrop}
        />
        <Animated.View
          style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}
        >
          <View style={styles.handle} />
          <Text numberOfLines={2} style={styles.title}>
            {workoutTitle}
          </Text>

          {options.length > 0 ? (
            <View style={styles.optionsCard}>
              {options.map((option, index) => (
                <OptionRow
                  key={option.key}
                  icon={option.icon}
                  label={option.label}
                  onPress={option.onPress}
                  showDivider={index < options.length - 1}
                  theme={theme}
                  tone={option.tone}
                />
              ))}
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.cancelBtn,
              pressed ? styles.cancelBtnPressed : null,
            ]}
          >
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </Pressable>
        </Animated.View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
      zIndex: 30,
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.52)",
    },
    sheet: {
      backgroundColor: theme.colors.background,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingBottom: 28,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      backgroundColor: theme.colors.borderSoft,
      borderRadius: 999,
      height: 4,
      marginBottom: 14,
      width: 36,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.2,
      marginBottom: 12,
      textAlign: "center",
    },
    optionsCard: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      overflow: "hidden",
    },
    optionRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    optionRowDivider: {
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    optionRowPressed: {
      opacity: 0.72,
    },
    optionLabel: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 16,
    },
    optionLabelDestructive: {
      color: theme.colors.error,
    },
    cancelBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      marginTop: 10,
      paddingVertical: 14,
    },
    cancelBtnPressed: {
      opacity: 0.72,
    },
    cancelBtnText: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
  });
