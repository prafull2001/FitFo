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

/** Shared ← Workouts control — same look + top-left slot on every coaching tab. */
export function BackToWorkoutsChip({
  onPress,
  themeMode = "dark",
}: BackToWorkoutsChipProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to Workouts"
      onPress={() => {
        hapticLightTap();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [
        styles.chip,
        {
          borderColor: c.primary,
          backgroundColor: `${c.primary}1F`,
        },
        pressed ? styles.pressed : null,
      ]}
    >
      <Ionicons name="chevron-back" size={16} color={c.primary} />
      <Text style={[styles.label, { color: c.primary }]}>Workouts</Text>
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
    borderWidth: 1.5,
  },
  label: {
    fontFamily: F.bold,
    fontSize: 14,
    letterSpacing: -0.2,
  },
  pressed: {
    opacity: 0.85,
  },
});
