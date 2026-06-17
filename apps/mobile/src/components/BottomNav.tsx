import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";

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
  customIcon?: "verticalBattery";
};

const leftTabs: TabConfig[] = [
  {
    key: "saved",
    label: "Workouts",
    icon: "barbell-outline",
    activeIcon: "barbell",
  },
  {
    key: "logs",
    label: "Progress",
    icon: "bar-chart-outline",
    activeIcon: "bar-chart",
  },
];

const rightTabs: TabConfig[] = [
  {
    key: "coach",
    label: "Recovery",
    icon: "heart-outline",
    activeIcon: "heart",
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
  onImportWorkout,
  themeMode = "light",
}: BottomNavProps) {
  const { width } = useWindowDimensions();
  const sideInset = Math.max(10, Math.min(30, Math.round(width * 0.065)));
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const isDark = theme.mode === "dark";

  const inactiveColor = isDark
    ? "rgba(255, 255, 255, 0.55)"
    : "rgba(20, 25, 45, 0.55)";
  const activeLabelColor = isDark
    ? "#FFFFFF"
    : theme.colors.textPrimary;

  const renderTab = (tab: TabConfig) => {
    const isActive = tab.key === activeTab;
    const iconColor = isActive ? "#FFFFFF" : inactiveColor;
    return (
      <Pressable
        key={tab.key}
        onPress={() => onChangeTab(tab.key)}
        style={({ pressed }) => [
          styles.item,
          pressed ? styles.itemPressed : null,
        ]}
        hitSlop={6}
      >
        <View
          style={[
            styles.iconWrap,
            isActive ? styles.iconWrapActive : null,
          ]}
        >
          {tab.customIcon === "verticalBattery" ? (
            <View style={styles.verticalBattery}>
              <View
                style={[
                  styles.verticalBatteryCap,
                  { backgroundColor: iconColor },
                ]}
              />
              <View
                style={[
                  styles.verticalBatteryBody,
                  { borderColor: iconColor },
                ]}
              >
                <Ionicons
                  color={iconColor}
                  name="flash"
                  size={8}
                  style={styles.verticalBatteryBolt}
                />
                <View style={styles.verticalBatteryBars}>
                  <View
                    style={[
                      styles.verticalBatteryBar,
                      { backgroundColor: iconColor },
                    ]}
                  />
                  <View
                    style={[
                      styles.verticalBatteryBar,
                      { backgroundColor: iconColor },
                    ]}
                  />
                </View>
              </View>
            </View>
          ) : tab.icon && tab.activeIcon ? (
            <Ionicons
              color={iconColor}
              name={isActive ? tab.activeIcon : tab.icon}
              size={17}
            />
          ) : null}
        </View>
        <Text
          style={[
            styles.label,
            { color: isActive ? activeLabelColor : inactiveColor },
            isActive ? styles.labelActive : null,
          ]}
          numberOfLines={1}
        >
          {tab.label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      style={[styles.shell, { left: sideInset, right: sideInset }]}
      pointerEvents="box-none"
    >
      <BlurView
        intensity={Platform.OS === "ios" ? 70 : 90}
        tint={isDark ? "dark" : "light"}
        style={styles.blurContainer}
      >
        <View style={styles.glassTint} pointerEvents="none" />
        <View style={styles.row}>
          <View style={styles.sideGroup}>{leftTabs.map(renderTab)}</View>

          <Pressable
            onPress={onImportWorkout}
            style={({ pressed }) => [
              styles.importButton,
              pressed ? styles.importButtonPressed : null,
            ]}
            hitSlop={6}
          >
            <Ionicons color="#FFFFFF" name="add" size={24} />
          </Pressable>

          <View style={styles.sideGroup}>{rightTabs.map(renderTab)}</View>
        </View>
      </BlurView>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  return StyleSheet.create({
    shell: {
      position: "absolute",
      bottom: 18,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor: "transparent",
      shadowColor: "#000000",
      shadowOpacity: isDark ? 0.4 : 0.16,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 12 },
      elevation: 12,
    },
    blurContainer: {
      borderRadius: 999,
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark
        ? "rgba(255, 130, 80, 0.32)"
        : "rgba(71, 88, 240, 0.28)",
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark
        ? "rgba(255, 115, 50, 0.18)"
        : "rgba(71, 88, 240, 0.12)",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 12,
    },
    sideGroup: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      paddingHorizontal: 4,
    },
    item: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      borderRadius: 999,
      paddingVertical: 4,
      paddingHorizontal: 6,
      minWidth: 0,
    },
    itemPressed: {
      opacity: 0.7,
      transform: [{ scale: 0.97 }],
    },
    iconWrap: {
      width: 32,
      height: 32,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    iconWrapActive: {
      backgroundColor: theme.colors.primaryBright,
      shadowColor: theme.colors.primaryBright,
      shadowOpacity: 0.55,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    verticalBattery: {
      width: 18,
      height: 22,
      alignItems: "center",
      justifyContent: "flex-start",
    },
    verticalBatteryCap: {
      width: 7,
      height: 2,
      borderTopLeftRadius: 2,
      borderTopRightRadius: 2,
      marginBottom: 1,
    },
    verticalBatteryBody: {
      width: 14,
      height: 18,
      borderWidth: 1.6,
      borderRadius: 4,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    verticalBatteryBolt: {
      position: "absolute",
      top: 3,
    },
    verticalBatteryBars: {
      position: "absolute",
      left: 2,
      right: 2,
      bottom: 2,
      gap: 2,
    },
    verticalBatteryBar: {
      height: 1.4,
      borderRadius: 999,
    },
    importButton: {
      width: 50,
      height: 50,
      borderRadius: 25,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primaryBright,
      marginHorizontal: 8,
      shadowColor: theme.colors.primaryBright,
      shadowOpacity: 0.6,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: 10,
    },
    importButtonPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    label: {
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      letterSpacing: 0.1,
      textAlign: "center",
      width: "100%",
    },
    labelActive: {
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
};
