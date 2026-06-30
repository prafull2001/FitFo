import { StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { WhopChatEmptyCopy } from "../../lib/whopEmbeddedChatHtml";

interface WhopChatEmptyOverlayProps {
  copy: WhopChatEmptyCopy;
  visible: boolean;
  themeMode?: ThemeMode;
  /** Keep the Whop composer visible at the bottom. */
  bottomInset?: number;
}

/** Native empty state over Whop WebView — shadow DOM blocks in-page overrides. */
export function WhopChatEmptyOverlay({
  copy,
  visible,
  themeMode = "dark",
  bottomInset = 100,
}: WhopChatEmptyOverlayProps) {
  if (!visible) return null;

  const theme = getTheme(themeMode);
  const styles = createStyles(theme, bottomInset);

  return (
    <View pointerEvents="none" style={styles.overlay}>
      <View style={styles.content}>
        <Text translate={false} style={styles.title}>
          {copy.title}
        </Text>
        <Text style={styles.description}>{copy.description}</Text>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, bottomInset: number) {
  const { colors } = theme;
  return StyleSheet.create({
    overlay: {
      alignItems: "center",
      backgroundColor: colors.background,
      bottom: bottomInset,
      justifyContent: "center",
      left: 0,
      paddingHorizontal: 32,
      position: "absolute",
      right: 0,
      top: 0,
      zIndex: 5,
    },
    content: {
      alignItems: "center",
      gap: 10,
      maxWidth: 320,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 22,
      letterSpacing: -0.4,
      lineHeight: 28,
      textAlign: "center",
    },
    description: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
      textAlign: "center",
    },
  });
}
