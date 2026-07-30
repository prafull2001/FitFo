import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CoachIcon } from "./icons/CoachIcon";
import { getTheme, type ThemeMode } from "../theme";
import type { AppTab } from "../types";

interface BottomNavProps {
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  onImportWorkout: () => void;
  themeMode?: ThemeMode;
}

type TabConfig = {
  key: AppTab;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  activeIcon?: keyof typeof Ionicons.glyphMap;
  /** Custom mark (e.g. coach.svg) instead of an Ionicons glyph. */
  customIcon?: "coach";
};

const tabs: TabConfig[] = [
  {
    key: "saved",
    label: "Workouts",
    icon: "barbell-outline",
    activeIcon: "barbell",
  },
  {
    key: "coaching",
    label: "Coaching",
    customIcon: "coach",
  },
];

export function BottomNav({
  activeTab,
  onChangeTab,
  onImportWorkout: _onImportWorkout,
  themeMode = "light",
}: BottomNavProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sideInset = Math.max(12, Math.min(28, Math.round(width * 0.055)));
  const bottomInset = Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const isDark = theme.mode === "dark";
  const shellFill = isDark ? theme.colors.surfaceStrong : "rgba(255, 255, 255, 0.96)";

  const inactiveColor = isDark ? "rgba(255, 255, 255, 0.46)" : "rgba(20, 25, 45, 0.55)";
  const activeColor = isDark ? "#FFFFFF" : theme.colors.textPrimary;

  const tabRow = (
    <View style={styles.row}>
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        const iconColor = isActive ? activeColor : inactiveColor;
        return (
          <Pressable
            key={tab.key}
            accessibilityLabel={tab.label}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            testID={`bottom-nav-${tab.key}`}
            onPress={() => onChangeTab(tab.key)}
            style={({ pressed }) => [
              styles.item,
              pressed ? styles.itemPressed : null,
            ]}
            hitSlop={4}
          >
            <View
              style={[
                styles.iconWrap,
                isActive ? styles.iconWrapActive : null,
              ]}
            >
              {tab.customIcon === "coach" ? (
                <CoachIcon color={iconColor} size={isActive ? 28 : 26} />
              ) : (
                <Ionicons
                  color={iconColor}
                  name={(isActive ? tab.activeIcon : tab.icon) ?? "ellipse"}
                  size={isActive ? 25 : 23}
                />
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View
      style={[
        styles.shell,
        { backgroundColor: shellFill, left: sideInset, right: sideInset, bottom: bottomInset },
      ]}
      pointerEvents="box-none"
    >
      {Platform.OS === "ios" ? (
        <BlurView
          intensity={72}
          tint={isDark ? "dark" : "light"}
          style={[styles.blurContainer, { backgroundColor: shellFill }]}
        >
          <View style={styles.glassTint} pointerEvents="none" />
          {tabRow}
        </BlurView>
      ) : (
        <View style={[styles.androidPill, { backgroundColor: shellFill }]}>
          <View style={styles.glassTint} pointerEvents="none" />
          {tabRow}
        </View>
      )}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  const pillBorderColor = isDark
    ? "rgba(255, 255, 255, 0.20)"
    : "rgba(15, 23, 42, 0.12)";
  const pillFill = isDark ? theme.colors.surfaceStrong : "rgba(255, 255, 255, 0.96)";

  return StyleSheet.create({
    shell: {
      position: "absolute",
      zIndex: 40,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor: pillFill,
      borderWidth: 1,
      borderColor: pillBorderColor,
      ...(Platform.OS === "android"
        ? {
            elevation: 14,
          }
        : {
            shadowColor: isDark ? "#000000" : "#4758F0",
            shadowOpacity: isDark ? 0.55 : 0.14,
            shadowRadius: isDark ? 24 : 18,
            shadowOffset: { width: 0, height: 12 },
          }),
    },
    blurContainer: {
      overflow: "hidden",
      borderRadius: 999,
      backgroundColor: pillFill,
    },
    androidPill: {
      overflow: "hidden",
      borderRadius: 999,
      backgroundColor: pillFill,
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(255, 255, 255, 0.35)",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    item: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 0,
    },
    itemPressed: {
      opacity: 0.72,
      ...(Platform.OS === "ios" ? { transform: [{ scale: 0.97 }] } : null),
    },
    iconWrap: {
      width: 52,
      height: 44,
      borderRadius: 14,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    iconWrapActive: {
      backgroundColor: isDark
        ? "rgba(255, 255, 255, 0.14)"
        : "rgba(15, 23, 42, 0.08)",
      ...(isDark
        ? {
            borderWidth: 1,
            borderColor: "rgba(255, 255, 255, 0.10)",
          }
        : null),
    },
  });
};
