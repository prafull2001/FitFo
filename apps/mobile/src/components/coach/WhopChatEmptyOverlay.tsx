import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { WhopChatEmptyCopy } from "../../lib/whopEmbeddedChatHtml";

/** Whop chat composer row height (input + toolbar). */
export const WHOP_CHAT_COMPOSER_CLEARANCE = 88;

/** Extra breathing room above the home indicator / gesture bar. */
export const WHOP_CHAT_COMPOSER_EXTRA_INSET = 12;

export function whopChatComposerBottomInset(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom, 8) + WHOP_CHAT_COMPOSER_EXTRA_INSET;
}

export function whopChatComposerClearance(safeAreaBottom: number): number {
  return whopChatComposerBottomInset(safeAreaBottom) + WHOP_CHAT_COMPOSER_CLEARANCE;
}

interface WhopChatEmptyOverlayProps {
  copy: WhopChatEmptyCopy;
  visible: boolean;
  themeMode?: ThemeMode;
}

/**
 * Empty-state copy over Whop WebView. Opaque panel hides Whop's stock empty UI;
 * bottom strip stays clear so the composer stays tappable.
 */
export function WhopChatEmptyOverlay({
  copy,
  visible,
  themeMode = "dark",
}: WhopChatEmptyOverlayProps) {
  if (!visible) return null;

  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const composerClearance = whopChatComposerClearance(insets.bottom);
  const styles = createStyles(theme, composerClearance);

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <View pointerEvents="none" style={styles.content}>
        <Text translate={false} style={styles.title}>
          {copy.title}
        </Text>
        <Text style={styles.description}>{copy.description}</Text>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, composerClearance: number) {
  const { colors } = theme;
  return StyleSheet.create({
    overlay: {
      alignItems: "center",
      backgroundColor: colors.background,
      bottom: composerClearance,
      justifyContent: "center",
      left: 0,
      paddingBottom: 112,
      paddingHorizontal: 32,
      position: "absolute",
      right: 0,
      top: 0,
      zIndex: 1,
    },
    content: {
      alignItems: "center",
      gap: 10,
      maxWidth: 320,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.bold,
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
