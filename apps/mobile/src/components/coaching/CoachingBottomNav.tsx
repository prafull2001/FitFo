import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

/**
 * The four coaching destinations. Replaces the legacy top-pill sections
 * (hub / plan / nutrition / discover) with a single full-width bottom bar
 * per the Coaching Redesign: one calm screen per tab, no competing chrome.
 */
export type CoachingSection = "today" | "plan" | "fuel" | "coach";

interface CoachingBottomNavProps {
  section: CoachingSection;
  onSectionChange: (section: CoachingSection) => void;
  themeMode?: ThemeMode;
}

const TABS: {
  key: CoachingSection;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "today", label: "Today", icon: "sunny-outline", activeIcon: "sunny" },
  { key: "plan", label: "Plan", icon: "calendar-outline", activeIcon: "calendar" },
  { key: "fuel", label: "Fuel", icon: "flame-outline", activeIcon: "flame" },
  { key: "coach", label: "Coach", icon: "people-outline", activeIcon: "people" },
];

export function CoachingBottomNav({
  section,
  onSectionChange,
  themeMode = "dark",
}: CoachingBottomNavProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const s = createStyles(theme);

  return (
    <View
      accessibilityRole="tablist"
      style={[s.shell, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}
    >
      {TABS.map((tab) => {
        const active = tab.key === section;
        const color = active ? theme.colors.primary : theme.colors.textMuted;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSectionChange(tab.key)}
            style={({ pressed }) => [s.item, pressed ? s.itemPressed : null]}
            hitSlop={6}
          >
            <Ionicons
              color={color}
              name={active ? tab.activeIcon : tab.icon}
              size={23}
            />
            <Text style={[s.label, { color }]} translate={false}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    shell: {
      flexDirection: "row",
      alignItems: "center",
      paddingTop: 10,
      paddingHorizontal: 14,
      backgroundColor: theme.colors.navShell,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    item: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    itemPressed: {
      opacity: 0.7,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: -0.1,
    },
  });
