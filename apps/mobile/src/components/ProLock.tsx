import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "./LocalizedText";
import { getTheme, type ThemeMode } from "../theme";

/**
 * Wraps content that is gated behind Fitfo Pro. When `locked`, the children are
 * rendered (so the value is visible) but blurred and non-interactive, with a
 * centered lock + "Unlock with Pro" CTA on top. When unlocked, children render
 * normally. This powers the freemium "see the full thing, but locked" teaser.
 */
export function ProLock({
  locked,
  onUnlock,
  children,
  title = "Unlock with Fitfo Pro",
  subtitle,
  ctaLabel = "Unlock with Pro",
  themeMode = "dark",
  blurIntensity = 18,
  minHeight,
  overlayPosition = "center",
}: {
  locked: boolean;
  onUnlock: () => void;
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
  themeMode?: ThemeMode;
  blurIntensity?: number;
  minHeight?: number;
  overlayPosition?: "center" | "top";
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (!locked) {
    return <>{children}</>;
  }

  return (
    <View style={[styles.root, minHeight ? { minHeight } : null]}>
      <View pointerEvents="none" style={styles.lockedContent}>
        {children}
      </View>
      <BlurView
        intensity={blurIntensity}
        tint={themeMode === "dark" ? "dark" : "light"}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          styles.overlay,
          overlayPosition === "top" ? styles.overlayTop : null,
        ]}
      >
        <View style={styles.lockBadge}>
          <Ionicons color={theme.colors.primary} name="lock-closed" size={20} />
        </View>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ctaLabel}
          onPress={onUnlock}
          style={({ pressed }) => [
            styles.cta,
            pressed ? styles.ctaPressed : null,
          ]}
        >
          <Text style={styles.ctaText}>{ctaLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Small inline "PRO" lock pill for labeling locked rows/cards. */
export function ProBadge({ themeMode = "dark" }: { themeMode?: ThemeMode }) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  return (
    <View style={styles.proBadge}>
      <Ionicons color={theme.colors.primary} name="lock-closed" size={10} />
      <Text style={styles.proBadgeText}>PRO</Text>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      position: "relative",
      borderRadius: 20,
      overflow: "hidden",
    },
    lockedContent: {
      opacity: 0.6,
    },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 24,
      paddingBottom: 48,
    },
    overlayTop: {
      justifyContent: "flex-start",
      paddingBottom: 0,
      paddingTop: 28,
    },
    lockBadge: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.32)"
          : "rgba(71, 88, 240, 0.24)",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.3,
      textAlign: "center",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 280,
    },
    cta: {
      marginTop: 8,
      marginBottom: 16,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
      minHeight: 44,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    ctaPressed: {
      opacity: 0.9,
    },
    ctaText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    proBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
    },
    proBadgeText: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
    },
  });
