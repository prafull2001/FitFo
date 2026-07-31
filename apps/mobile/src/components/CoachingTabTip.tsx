import { useMemo } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "./LocalizedText";
import { CoachIcon } from "./icons/CoachIcon";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

export type CoachingTabTipRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

interface CoachingTabTipProps {
  /** Window rect of the Coaching tab icon wrap. */
  rect: CoachingTabTipRect | null;
  themeMode?: ThemeMode;
  visible: boolean;
  onDismiss: () => void;
  /** Open Coaching (and optionally dismiss for one-time tips). */
  onOpenCoaching: () => void;
  title?: string;
  body?: string;
  primaryLabel?: string;
}

/**
 * Tip pointing at the bottom-nav Coaching tab.
 * Rendered in-tree (not a Modal) so BlurView can frost the real UI behind it.
 */
export function CoachingTabTip({
  rect,
  themeMode = "dark",
  visible,
  onDismiss,
  onOpenCoaching,
  title = "Coaching lives here",
  body,
  primaryLabel = "Open Coaching",
}: CoachingTabTipProps) {
  const theme = useMemo(() => getTheme(themeMode), [themeMode]);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isDark = theme.mode === "dark";

  if (!visible) {
    return null;
  }

  const calloutWidth = Math.min(windowWidth - 48, 252);
  const hole = rect
    ? {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }
    : null;

  let calloutLeft = Math.max(16, (windowWidth - calloutWidth) / 2);
  let calloutBottom = Math.max(insets.bottom, 12) + 88;
  let arrowLeft = calloutWidth / 2 - 6;

  if (hole) {
    const holeCenterX = hole.x + hole.width / 2;
    calloutLeft = Math.max(
      16,
      Math.min(holeCenterX - calloutWidth + 32, windowWidth - calloutWidth - 16),
    );
    arrowLeft = Math.max(
      16,
      Math.min(holeCenterX - calloutLeft - 6, calloutWidth - 28),
    );
    calloutBottom = Math.max(12, windowHeight - hole.y + 16);
  }

  const glassBorder = isDark
    ? "rgba(255, 255, 255, 0.28)"
    : "rgba(255, 255, 255, 0.55)";
  const glassTint = isDark
    ? "rgba(255, 255, 255, 0.08)"
    : "rgba(255, 255, 255, 0.28)";

  return (
    <View
      accessibilityViewIsModal
      pointerEvents="box-none"
      style={styles.root}
    >
      {/* Frosted scrim — must be in-tree so it blurs Workouts/nav behind it. */}
      <Pressable
        accessibilityLabel="Dismiss"
        accessibilityRole="button"
        onPress={onDismiss}
        style={styles.scrim}
      >
        <BlurView
          intensity={Platform.OS === "ios" ? 28 : 40}
          tint={isDark ? "dark" : "light"}
          style={StyleSheet.absoluteFillObject}
          {...(Platform.OS === "android"
            ? { experimentalBlurMethod: "dimezisBlurView" as const }
            : null)}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            {
              backgroundColor: isDark
                ? "rgba(0, 0, 0, 0.28)"
                : "rgba(10, 14, 28, 0.16)",
            },
          ]}
        />
      </Pressable>

      {hole ? (
        <Pressable
          accessibilityLabel="Open Coaching"
          accessibilityRole="button"
          onPress={onOpenCoaching}
          style={[
            styles.holeRing,
            {
              left: hole.x - 6,
              top: hole.y - 6,
              width: hole.width + 12,
              height: hole.height + 12,
              borderRadius: Math.min(hole.width, hole.height) / 2 + 8,
              borderColor: theme.colors.primary,
            },
          ]}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 50 : 36}
            tint={isDark ? "dark" : "light"}
            style={StyleSheet.absoluteFillObject}
            {...(Platform.OS === "android"
              ? { experimentalBlurMethod: "dimezisBlurView" as const }
              : null)}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFillObject, { backgroundColor: glassTint }]}
          />
          <View style={styles.holeIcon}>
            <CoachIcon color="#FFFFFF" size={26} />
          </View>
        </Pressable>
      ) : null}

      <View
        pointerEvents="box-none"
        style={[
          styles.calloutWrap,
          { left: calloutLeft, bottom: calloutBottom, width: calloutWidth },
        ]}
      >
        <View style={[styles.calloutShell, { borderColor: glassBorder }]}>
          <BlurView
            intensity={Platform.OS === "ios" ? 70 : 55}
            tint={isDark ? "dark" : "light"}
            style={styles.calloutBlur}
            {...(Platform.OS === "android"
              ? { experimentalBlurMethod: "dimezisBlurView" as const }
              : null)}
          >
            <View
              pointerEvents="none"
              style={[styles.calloutTint, { backgroundColor: glassTint }]}
            />
            <View pointerEvents="none" style={styles.glassSheen} />
            <View style={styles.calloutContent}>
              <View style={styles.headerRow}>
                <Text style={styles.title}>{title}</Text>
                <Pressable
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  hitSlop={12}
                  onPress={onDismiss}
                  style={({ pressed }) => [
                    styles.closeBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    color="rgba(255,255,255,0.75)"
                    name="close"
                    size={17}
                  />
                </Pressable>
              </View>
              {body ? <Text style={styles.body}>{body}</Text> : null}
              <Pressable
                accessibilityRole="button"
                onPress={onOpenCoaching}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
              </Pressable>
            </View>
          </BlurView>
        </View>
        <View
          style={[
            styles.arrow,
            {
              marginLeft: arrowLeft,
              borderColor: glassBorder,
              backgroundColor: isDark
                ? "rgba(60, 62, 70, 0.55)"
                : "rgba(255, 255, 255, 0.45)",
            },
          ]}
        />
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  return StyleSheet.create({
    root: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 80,
      elevation: 80,
    },
    scrim: {
      ...StyleSheet.absoluteFillObject,
    },
    holeRing: {
      position: "absolute",
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: 1.5,
      zIndex: 2,
    },
    holeIcon: {
      alignItems: "center",
      justifyContent: "center",
      zIndex: 1,
    },
    calloutWrap: {
      position: "absolute",
      zIndex: 3,
    },
    calloutShell: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      ...Platform.select({
        ios: {
          shadowColor: "#000",
          shadowOpacity: 0.35,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 10 },
        },
        android: {
          elevation: 12,
        },
        default: {},
      }),
    },
    calloutBlur: {
      borderRadius: 18,
      overflow: "hidden",
    },
    calloutTint: {
      ...StyleSheet.absoluteFillObject,
    },
    glassSheen: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: StyleSheet.hairlineWidth * 2,
      backgroundColor: "rgba(255,255,255,0.45)",
    },
    calloutContent: {
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 12,
      gap: 6,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
    },
    title: {
      flex: 1,
      color: "#FFFFFF",
      fontFamily: F.semiBold,
      fontSize: 15,
      letterSpacing: -0.2,
      lineHeight: 20,
      paddingTop: 1,
    },
    closeBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.12)",
    },
    body: {
      color: "rgba(255,255,255,0.68)",
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 17,
    },
    primaryBtn: {
      marginTop: 4,
      minHeight: 38,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    primaryBtnText: {
      color: isDark ? "#150803" : "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.88,
    },
    arrow: {
      width: 12,
      height: 12,
      marginTop: -6,
      alignSelf: "flex-start",
      borderRightWidth: 1,
      borderBottomWidth: 1,
      transform: [{ rotate: "45deg" }],
    },
  });
};
