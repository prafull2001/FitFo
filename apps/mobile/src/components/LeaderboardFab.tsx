import { Platform, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getTheme, type ThemeMode } from "../theme";

interface LeaderboardFabProps {
  onPress: () => void;
  themeMode?: ThemeMode;
}

const FAB_SIZE = 56;

/** Floating trophy button on the hub that opens the social strength leaderboard. */
export function LeaderboardFab({ onPress, themeMode = "dark" }: LeaderboardFabProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  // Clear the floating BottomNav pill (keep in sync with BottomNav's bottomInset).
  const navBottomInset =
    Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;
  const bottom = navBottomInset + 76;

  const gradientColors: readonly [string, string] =
    theme.mode === "dark"
      ? ["#FF853D", "#E05612"]
      : ["#6B76F6", "#3A48D6"];

  return (
    <Pressable
      accessibilityLabel="Open leaderboard"
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fab,
        theme.shadows.primary,
        { bottom },
        pressed ? styles.pressed : null,
      ]}
    >
      <LinearGradient
        colors={gradientColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.gradient}
      >
        <Ionicons color="#FFFFFF" name="trophy" size={24} />
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: 20,
    zIndex: 30,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
  },
  gradient: {
    flex: 1,
    borderRadius: FAB_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    transform: [{ scale: 0.94 }],
    opacity: 0.9,
  },
});
