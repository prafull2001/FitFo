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
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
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
    icon: "people-outline",
    activeIcon: "people",
  },
  {
    key: "profile",
    label: "Profile",
    icon: "person-outline",
    activeIcon: "person",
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

  const inactiveColor = isDark
    ? "rgba(255, 255, 255, 0.72)"
    : "rgba(20, 25, 45, 0.62)";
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
              <Ionicons
                color={iconColor}
                name={isActive ? tab.activeIcon : tab.icon}
                size={24}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View
      style={[styles.shell, { left: sideInset, right: sideInset, bottom: bottomInset }]}
      pointerEvents="box-none"
    >
      {Platform.OS === "ios" ? (
        <BlurView
          intensity={72}
          tint={isDark ? "dark" : "light"}
          style={styles.blurContainer}
        >
          <View style={styles.glassTint} pointerEvents="none" />
          {tabRow}
        </BlurView>
      ) : (
        <View style={styles.androidPill}>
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
    ? "rgba(255, 255, 255, 0.18)"
    : "rgba(15, 23, 42, 0.1)";
  const pillFill = isDark
    ? "rgba(42, 42, 44, 0.58)"
    : "rgba(255, 255, 255, 0.72)";

  return StyleSheet.create({
    shell: {
      position: "absolute",
      zIndex: 40,
      borderRadius: 999,
      overflow: "hidden",
      ...(Platform.OS === "android"
        ? {
            backgroundColor: pillFill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: pillBorderColor,
            elevation: 10,
          }
        : {
            backgroundColor: "transparent",
            shadowColor: "#000000",
            shadowOpacity: isDark ? 0.38 : 0.14,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 10 },
          }),
    },
    blurContainer: {
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: pillBorderColor,
    },
    androidPill: {
      overflow: "hidden",
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: Platform.OS === "ios" ? pillFill : "transparent",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 13,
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
      width: 48,
      height: 44,
      borderRadius: 14,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    iconWrapActive: {
      backgroundColor: isDark
        ? "rgba(255, 255, 255, 0.16)"
        : "rgba(15, 23, 42, 0.08)",
    },
  });
};
