import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getTheme, type ThemeMode } from "../../theme";

/**
 * Bottom nav for the low-tier (self-serve / community) coaching experience.
 * Home is a daily checklist; Programming is the deterministic $30 program;
 * Community remains the shared member space.
 * Nutrition opens as a modal (not a tab), and Profile lives behind a top-right
 * button on the Home header (not a tab). Distinct from the full high-tier
 * CoachingBottomNav (Today / Plan / Fuel / Coach).
 */
export type LowTierSection =
  | "home"
  | "programming"
  | "fuel"
  | "community"
  | "profile";

interface LowTierBottomNavProps {
  section: LowTierSection;
  onSectionChange: (section: LowTierSection) => void;
  themeMode?: ThemeMode;
}

const TABS: {
  key: LowTierSection;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconActive: keyof typeof Ionicons.glyphMap;
  accent: string;
}[] = [
  { key: "home", label: "Home", icon: "home-outline", iconActive: "home", accent: "#FF6F22" },
  {
    key: "programming",
    label: "Programming",
    icon: "barbell-outline",
    iconActive: "barbell",
    accent: "#5B8CFF",
  },
  {
    key: "community",
    label: "Community",
    icon: "chatbubbles-outline",
    iconActive: "chatbubbles",
    accent: "#3DDC97",
  },
];

export function LowTierBottomNav({
  section,
  onSectionChange,
  themeMode = "dark",
}: LowTierBottomNavProps) {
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
          ? tab.accent
          : isDark
            ? "rgba(255,255,255,0.34)"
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
            <View
              style={[
                s.iconWrap,
                active
                  ? { backgroundColor: isDark ? `${tab.accent}22` : `${tab.accent}18` }
                  : null,
              ]}
            >
              <Ionicons color={color} name={active ? tab.iconActive : tab.icon} size={22} />
            </View>
            <View
              style={[
                s.dot,
                active ? { backgroundColor: tab.accent, opacity: 1 } : { opacity: 0 },
              ]}
            />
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
      gap: 4,
    },
    itemPressed: { opacity: 0.65 },
    iconWrap: {
      width: 48,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    dot: { width: 5, height: 5, borderRadius: 2.5 },
  });
