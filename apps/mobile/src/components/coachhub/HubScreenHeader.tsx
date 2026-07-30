import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { useHubModalSheet } from "../HubQuickAccessModal";
import { useScreenTopInset } from "../../lib/appInsets";
import { getTheme, type ThemeMode } from "../../theme";

interface HubScreenHeaderProps {
  themeMode: ThemeMode;
  title?: string | null;
  onBack: () => void;
  rightAction?: {
    icon?: keyof typeof Ionicons.glyphMap;
    /** Text CTA (e.g. "Join community") — preferred over icon when set. */
    label?: string;
    onPress: () => void;
    accessibilityLabel?: string;
    /** Orange circular chip behind the icon (e.g. add actions). */
    accentCircle?: boolean;
  };
}

const SIDE_BTN = 44;

export function HubScreenHeader({ themeMode, title, onBack, rightAction }: HubScreenHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const inModalSheet = useHubModalSheet();
  const screenTopInset = useScreenTopInset(4);
  const topInset = inModalSheet ? 8 : screenTopInset;
  const showTitle = Boolean(title?.trim());

  return (
    <View style={[s.wrapper, !showTitle ? s.wrapperCompact : null, { paddingTop: topInset }]}>
      <View style={s.navRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          style={s.sideBtn}
          hitSlop={10}
        >
          <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
        </Pressable>
        {showTitle ? (
          <View style={s.titleSlot} pointerEvents="none">
            <Text
              style={s.title}
              numberOfLines={1}
              ellipsizeMode="tail"
              accessibilityRole="header"
            >
              {title}
            </Text>
          </View>
        ) : (
          <View style={s.flexSpacer} />
        )}
        {rightAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              rightAction.accessibilityLabel || rightAction.label || "Action"
            }
            onPress={rightAction.onPress}
            style={rightAction.label ? s.rightLabelBtn : s.sideBtn}
            hitSlop={10}
          >
            {rightAction.label ? (
              <Text style={s.rightLabel} numberOfLines={1}>
                {rightAction.label}
              </Text>
            ) : rightAction.icon ? (
              rightAction.accentCircle ? (
                <View style={s.accentCircle}>
                  <Ionicons
                    name={rightAction.icon}
                    size={22}
                    color={theme.mode === "dark" ? "#080808" : theme.colors.surface}
                  />
                </View>
              ) : (
                <Ionicons name={rightAction.icon} size={22} color={theme.colors.primary} />
              )
            ) : null}
          </Pressable>
        ) : (
          <View style={s.sideBtn} />
        )}
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    wrapper: {
      width: "100%",
      paddingBottom: 8,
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
      minHeight: SIDE_BTN,
      paddingHorizontal: 8,
    },
    sideBtn: {
      width: SIDE_BTN,
      height: SIDE_BTN,
      alignItems: "center",
      justifyContent: "center",
    },
    accentCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    rightLabelBtn: {
      minHeight: SIDE_BTN,
      maxWidth: 148,
      alignItems: "flex-end",
      justifyContent: "center",
      paddingHorizontal: 8,
    },
    rightLabel: {
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: -0.2,
      color: theme.colors.primary,
      textAlign: "right",
    },
    flexSpacer: { flex: 1 },
    titleSlot: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 17,
      lineHeight: 22,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
      textAlign: "center",
    },
  });
}
