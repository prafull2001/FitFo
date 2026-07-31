import { useCallback, useEffect, useRef } from "react";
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

import { Text } from "./LocalizedText";
import { CoachIcon } from "./icons/CoachIcon";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { AppTab } from "../types";

export type BottomNavTabRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

interface BottomNavProps {
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  onImportWorkout: () => void;
  themeMode?: ThemeMode;
  /**
   * Per-tab unread signal. A number > 0 shows a numbered badge (capped at
   * "9+"); `true` shows a plain dot (no count available). Keyed by tab so
   * any tab can grow a badge later without another props change.
   */
  badges?: Partial<Record<AppTab, number | boolean>>;
  /** Window rect of the Coaching tab — used by the one-time coaching tip. */
  onCoachingTabMeasured?: (rect: BottomNavTabRect | null) => void;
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
    // Same glyph as the retired CommunityFab ("planet-outline") so the tab
    // reads as a continuation of that entry point, not a brand-new icon.
    key: "feed",
    label: "Feed",
    icon: "planet-outline",
    activeIcon: "planet",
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
  badges,
  onCoachingTabMeasured,
}: BottomNavProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sideInset = Math.max(12, Math.min(28, Math.round(width * 0.055)));
  const bottomInset = Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const isDark = theme.mode === "dark";
  const shellFill = isDark ? theme.colors.surfaceStrong : "rgba(255, 255, 255, 0.96)";
  const coachingTabRef = useRef<View | null>(null);

  const reportCoachingTab = useCallback(() => {
    if (!onCoachingTabMeasured) {
      return;
    }
    coachingTabRef.current?.measureInWindow?.((x, y, w, h) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(w) ||
        !Number.isFinite(h) ||
        w <= 0 ||
        h <= 0
      ) {
        onCoachingTabMeasured(null);
        return;
      }
      onCoachingTabMeasured({ x, y, width: w, height: h });
    });
  }, [onCoachingTabMeasured]);

  useEffect(() => {
    if (!onCoachingTabMeasured) {
      return undefined;
    }
    const frame = requestAnimationFrame(reportCoachingTab);
    return () => cancelAnimationFrame(frame);
  }, [onCoachingTabMeasured, reportCoachingTab, width, activeTab, bottomInset]);

  useEffect(() => {
    return () => {
      onCoachingTabMeasured?.(null);
    };
  }, [onCoachingTabMeasured]);

  const inactiveColor = isDark ? "rgba(255, 255, 255, 0.46)" : "rgba(20, 25, 45, 0.55)";
  const activeColor = isDark ? "#FFFFFF" : theme.colors.textPrimary;

  const tabRow = (
    <View style={styles.row}>
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        const iconColor = isActive ? activeColor : inactiveColor;
        const badgeValue = badges?.[tab.key];
        const badgeCount =
          typeof badgeValue === "number" && badgeValue > 0 ? badgeValue : 0;
        const showBadgeDot = badgeCount === 0 && badgeValue === true;
        const accessibilityLabel =
          badgeCount > 0
            ? `${tab.label}, ${badgeCount} new update${badgeCount === 1 ? "" : "s"}`
            : showBadgeDot
              ? `${tab.label}, new activity`
              : tab.label;
        const isCoaching = tab.key === "coaching";
        return (
          <Pressable
            key={tab.key}
            accessibilityLabel={accessibilityLabel}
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
              ref={isCoaching ? coachingTabRef : undefined}
              collapsable={isCoaching ? false : undefined}
              onLayout={isCoaching ? reportCoachingTab : undefined}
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
              {badgeCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText} numberOfLines={1} translate={false}>
                    {badgeCount > 9 ? "9+" : String(badgeCount)}
                  </Text>
                </View>
              ) : showBadgeDot ? (
                <View style={styles.badgeDot} />
              ) : null}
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
      // Was "hidden" — switched to "visible" so the unread badge (positioned
      // just outside the wrap's own bounds) doesn't get clipped. Views clip
      // their own backgroundColor to borderRadius regardless, so the active
      // pill's rounded corners are unaffected.
      overflow: "visible",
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
    badge: {
      position: "absolute",
      // Near the icon's top-right, with a little breathing room.
      top: 0,
      right: 7,
      minWidth: 17,
      height: 17,
      paddingHorizontal: 4,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: pillFill,
      zIndex: 2,
    },
    badgeText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 10,
      lineHeight: 12,
    },
    badgeDot: {
      position: "absolute",
      top: 2,
      right: 9,
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: pillFill,
      zIndex: 2,
    },
  });
};
