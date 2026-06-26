import { Pressable, StyleSheet, View, type ReactNode } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../theme";

interface HubDetailBackNavProps {
  onBack: () => void;
  themeMode?: ThemeMode;
  right?: ReactNode;
}

export function HubDetailBackNav({
  onBack,
  themeMode = "dark",
  right,
}: HubDetailBackNavProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(theme);

  return (
    <View style={s.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={10}
        onPress={onBack}
        style={({ pressed }) => [s.backButton, pressed ? s.pressed : null]}
      >
        <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
      </Pressable>
      {right ?? <View style={s.spacer} />}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    backButton: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(20, 32, 85, 0.10)",
      ...theme.shadows.softCard,
    },
    spacer: {
      width: 40,
      height: 40,
    },
    pressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
  });
}
