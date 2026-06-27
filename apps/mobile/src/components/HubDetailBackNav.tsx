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
        hitSlop={10}
        onPress={onBack}
        style={({ pressed }) => [s.backButton, pressed ? s.pressed : null]}
      >
        <Ionicons
          color={theme.colors.textPrimary}
          name={isClose ? "close" : "chevron-back"}
          size={isClose ? 22 : 24}
        />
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
      alignItems: "flex-start",
      justifyContent: "center",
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
