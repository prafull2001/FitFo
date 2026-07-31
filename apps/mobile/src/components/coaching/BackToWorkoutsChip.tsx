import { Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";

interface BackToWorkoutsChipProps {
  onPress: () => void;
  themeMode?: ThemeMode;
}

/** Shared ← Hub control — gray rounded pill. */
export function BackToWorkoutsChip({
  onPress,
  themeMode = "dark",
}: BackToWorkoutsChipProps) {
  const theme = getTheme(themeMode);
  const isDark = theme.mode === "dark";
  const ink = isDark ? "rgba(255,255,255,0.82)" : theme.colors.textSecondary;
  const fill = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.06)";
  const border = isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.10)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to Hub"
      onPress={() => {
        hapticLightTap();
        onPress();
      }}
      hitSlop={8}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: fill, borderColor: border },
        pressed ? styles.pressed : null,
      ]}
    >
      <Ionicons name="chevron-back" size={16} color={ink} />
      <Text style={[styles.label, { color: ink }]}>Hub</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingHorizontal: 12,
    paddingLeft: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: {
    fontFamily: F.semiBold,
    fontSize: 14,
    letterSpacing: -0.2,
  },
  pressed: {
    opacity: 0.82,
  },
});
