import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

interface HubScreenHeaderProps {
  themeMode: ThemeMode;
  title: string;
  onBack: () => void;
  rightAction?: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void };
}

export function HubScreenHeader({ themeMode, title, onBack, rightAction }: HubScreenHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  return (
    <View style={s.header}>
      <Pressable accessibilityRole="button" onPress={onBack} style={s.iconBtn} hitSlop={10}>
        <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
      </Pressable>
      <Text style={s.title} numberOfLines={1}>
        {title}
      </Text>
      {rightAction ? (
        <Pressable accessibilityRole="button" onPress={rightAction.onPress} style={s.iconBtn} hitSlop={10}>
          <Ionicons name={rightAction.icon} size={22} color={theme.colors.primary} />
        </Pressable>
      ) : (
        <View style={s.iconBtn} />
      )}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    title: {
      flex: 1,
      textAlign: "center",
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
  });
}
