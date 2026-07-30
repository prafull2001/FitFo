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

/** Shared ← Hub control — same clean text back as Fuel’s header. */
export function BackToWorkoutsChip({
  onPress,
  themeMode = "dark",
}: BackToWorkoutsChipProps) {
  const theme = getTheme(themeMode);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to Hub"
      onPress={() => {
        hapticLightTap();
        onPress();
      }}
      hitSlop={12}
      style={({ pressed }) => [styles.btn, pressed ? styles.pressed : null]}
    >
      <Ionicons name="chevron-back" size={22} color={theme.colors.textPrimary} />
      <Text style={[styles.label, { color: theme.colors.textPrimary }]}>Hub</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    alignSelf: "flex-start",
    minHeight: 44,
  },
  label: {
    fontFamily: F.bold,
    fontSize: 17,
  },
  pressed: {
    opacity: 0.7,
  },
});
