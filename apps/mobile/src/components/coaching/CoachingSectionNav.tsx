import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { COACHING_PAGE } from "./coachingTabStyles";

export type CoachingSection = "hub" | "plan" | "nutrition" | "discover";

interface CoachingSectionNavProps {
  section: CoachingSection;
  onSectionChange: (section: CoachingSection) => void;
  themeMode?: ThemeMode;
}

const SECTIONS: {
  key: CoachingSection;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "hub", label: "Hub", icon: "grid-outline", activeIcon: "grid" },
  { key: "plan", label: "Plan", icon: "calendar-outline", activeIcon: "calendar" },
  { key: "nutrition", label: "Nutrition", icon: "nutrition-outline", activeIcon: "nutrition" },
  { key: "discover", label: "Discover", icon: "compass-outline", activeIcon: "compass" },
];

export function CoachingSectionNav({
  section,
  onSectionChange,
  themeMode = "dark",
}: CoachingSectionNavProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(theme);

  return (
    <View style={s.shell}>
      {SECTIONS.map((item) => {
        const active = item.key === section;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onSectionChange(item.key)}
            style={({ pressed }) => [
              s.item,
              active ? s.itemActive : null,
              pressed ? s.itemPressed : null,
            ]}
          >
            <Ionicons
              color={active ? theme.colors.primary : theme.colors.textMuted}
              name={active ? item.activeIcon : item.icon}
              size={15}
            />
            <Text style={[s.label, active ? s.labelActive : null]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  return StyleSheet.create({
    shell: {
      flexDirection: "row",
      marginHorizontal: COACHING_PAGE.padH,
      marginTop: COACHING_PAGE.padTop,
      marginBottom: COACHING_PAGE.navBottom,
      padding: 2,
      borderRadius: COACHING_PAGE.navRadius,
      overflow: "hidden",
      backgroundColor: isDark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.05)",
    },
    item: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingVertical: 8,
      borderRadius: COACHING_PAGE.navItemRadius,
      overflow: "hidden",
    },
    itemActive: {
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    itemPressed: {
      opacity: 0.85,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: -0.2,
      color: theme.colors.textMuted,
    },
    labelActive: {
      color: theme.colors.textPrimary,
    },
  });
};
