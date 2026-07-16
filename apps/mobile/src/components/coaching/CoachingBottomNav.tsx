import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
}[] = [
  { key: "today", label: "Today", icon: "sunny-outline" },
  { key: "plan", label: "Plan", icon: "calendar-outline" },
  { key: "fuel", label: "Fuel", icon: "flame-outline" },
  { key: "coach", label: "Coach", icon: "people-outline" },
];

export function CoachingBottomNav({
  section,
  onSectionChange,
  themeMode = "dark",
}: CoachingBottomNavProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const isDark = theme.mode === "dark";
  const s = createStyles(theme, isDark);

  return (
    <View
      accessibilityRole="tablist"
      style={[s.shell, { paddingBottom: Math.max(insets.bottom, 8) }]}
    >
      {TABS.map((tab) => {
        const active = tab.key === section;
        const color = active
          ? theme.colors.primary
          : isDark
            ? "rgba(255,255,255,0.38)"
            : theme.colors.textMuted;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSectionChange(tab.key)}
            style={({ pressed }) => [s.item, pressed ? s.itemPressed : null]}
            hitSlop={4}
          >
            <View style={[s.iconWrap, active ? s.iconWrapActive : null]}>
              <Ionicons color={color} name={tab.icon} size={22} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, isDark: boolean) =>
  StyleSheet.create({
    shell: {
      flexDirection: "row",
      alignItems: "flex-start",
      paddingTop: 6,
      paddingHorizontal: 8,
      backgroundColor: isDark ? "rgba(12,12,12,0.98)" : theme.colors.navShell,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? "rgba(255,255,255,0.08)" : theme.colors.borderSoft,
    },
    item: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 4,
    },
    itemPressed: {
      opacity: 0.65,
    },
    iconWrap: {
      width: 48,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    iconWrapActive: {
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.14)"
        : `${theme.colors.primary}14`,
    },
  });
