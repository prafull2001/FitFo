import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

interface HubScreenHeaderProps {
  themeMode: ThemeMode;
  title?: string | null;
  onBack: () => void;
  rightAction?: {
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
    accessibilityLabel?: string;
  };
}

const SIDE_BTN = 44;

export function HubScreenHeader({ themeMode, title, onBack, rightAction }: HubScreenHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const showTitle = Boolean(title?.trim());

  return (
    <View style={[s.wrapper, !showTitle ? s.wrapperCompact : null]}>
      <View style={s.navRow}>
        <Pressable accessibilityRole="button" onPress={onBack} style={s.sideBtn} hitSlop={10}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
        </Pressable>
        {rightAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rightAction.accessibilityLabel}
            onPress={rightAction.onPress}
            style={s.sideBtn}
            hitSlop={10}
          >
            <Ionicons name={rightAction.icon} size={22} color={theme.colors.primary} />
          </Pressable>
        ) : showTitle ? (
          <View style={s.sideBtn} />
        ) : null}
      </View>
      {showTitle ? (
        <View style={s.titleRow}>
          <Text
            style={s.title}
            numberOfLines={1}
            ellipsizeMode="tail"
            accessibilityRole="header"
          >
            {title}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    wrapper: {
      width: "100%",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    wrapperCompact: {
      borderBottomWidth: 0,
    },
    navRow: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: SIDE_BTN,
      paddingHorizontal: 4,
    },
    sideBtn: {
      width: SIDE_BTN,
      height: SIDE_BTN,
      alignItems: "center",
      justifyContent: "center",
    },
    titleRow: {
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      paddingBottom: 12,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 17,
      lineHeight: 22,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
  });
}
