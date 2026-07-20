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

/** Shared ← Back to hub control — gray holo chip, same top-left slot on every tab. */
export function BackToWorkoutsChip({
  onPress,
  themeMode = "dark",
}: BackToWorkoutsChipProps) {
  const theme = getTheme(themeMode);
  const isDark = theme.mode === "dark";
  const ink = isDark ? "rgba(255,255,255,0.78)" : theme.colors.textSecondary;
  const border = isDark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.14)";
  const fill = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to hub"
      onPress={() => {
        hapticLightTap();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [
        styles.chip,
        {
          borderColor: border,
          backgroundColor: fill,
        },
        pressed ? styles.pressed : null,
      ]}
    >
      <Ionicons name="chevron-back" size={16} color={ink} />
      <Text style={[styles.label, { color: ink }]}>Back to hub</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    paddingVertical: 8,
    paddingHorizontal: 12,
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
