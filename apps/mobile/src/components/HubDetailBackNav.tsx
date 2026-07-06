import { Pressable, StyleSheet, View, type ReactNode } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../theme";

interface HubDetailBackNavProps {
  onBack: () => void;
  themeMode?: ThemeMode;
  right?: ReactNode;
  variant?: "back" | "close";
}

export function HubDetailBackNav({
  onBack,
  themeMode = "dark",
  right,
  variant = "back",
}: HubDetailBackNavProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(theme);
  const isClose = variant === "close";

  return (
    <View style={s.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isClose ? "Close" : "Back"}
        hitSlop={12}
        onPress={onBack}
        style={({ pressed }) => [s.backButton, pressed ? s.pressed : null]}
      >
        <Ionicons
          color={theme.colors.textPrimary}
          name={isClose ? "close" : "chevron-back"}
          size={22}
        />
      </Pressable>
      {right ?? <View style={s.spacer} />}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";

  return StyleSheet.create({
    row: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    backButton: {
      alignItems: "center",
      backgroundColor: "transparent",
      borderColor: isDark ? "rgba(255,255,255,0.10)" : theme.colors.border,
      borderRadius: 4,
      borderWidth: 1,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    spacer: {
      height: 44,
      width: 44,
    },
    pressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
  });
}
