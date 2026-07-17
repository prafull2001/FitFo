import { useCallback, useEffect, useRef, useState } from "react";
import { FitFoModal } from "../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";

import { fetchReferralSummary, type ReferralSummary } from "../lib/api";
import { getTheme, type ThemeMode } from "../theme";

interface InvitePeopleModalProps {
  visible: boolean;
  accessToken: string | null;
  onContinue: () => void;
  themeMode?: ThemeMode;
}

/**
 * Shown right after the paywall (before "Build Your First Plan") to nudge new
 * members to invite friends while excitement is highest. Reuses the referral
 * code/link so the give-a-month / get-a-month loop kicks off immediately.
 */
export function InvitePeopleModal({
  visible,
  accessToken,
  onContinue,
  themeMode = "dark",
}: InvitePeopleModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const iconScale = useRef(new Animated.Value(0.7)).current;
  const iconOpacity = useRef(new Animated.Value(0)).current;

  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (!visible) {
      iconScale.setValue(0.7);
      iconOpacity.setValue(0);
      setShared(false);
      return;
    }

    Animated.parallel([
      Animated.timing(iconOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.spring(iconScale, {
        toValue: 1,
        friction: 5,
        tension: 120,
        useNativeDriver: true,
      }),
    ]).start();
  }, [iconOpacity, iconScale, visible]);

  useEffect(() => {
    if (!visible || !accessToken) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const next = await fetchReferralSummary(accessToken);
        if (!cancelled) {
          setSummary(next);
        }
      } catch {
        // Non-fatal: the share still works with a generic message below.
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, accessToken]);

  const onShare = useCallback(async () => {
    const message = summary
      ? `Train with me on Fitfo — use my code ${summary.code} and we both get a free month of Pro. ${summary.link}`
      : "Train with me on Fitfo — the app that turns workout videos into real routines. https://fitfo.app";
    try {
      await Share.share(
        summary?.link ? { message, url: summary.link } : { message },
      );
      setShared(true);
    } catch {
      // user dismissed the share sheet — no-op
    }
  }, [summary]);

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onContinue}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onContinue}
          style={styles.backdropPressable}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 36 : 48}
            style={styles.blur}
            tint={theme.mode === "dark" ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              theme.mode === "dark"
                ? { backgroundColor: "rgba(0, 0, 0, 0.52)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.28)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <View style={styles.card}>
            <View style={styles.cardInner}>
              <Animated.View
                style={[
                  styles.headerIcon,
                  {
                    opacity: iconOpacity,
                    transform: [{ scale: iconScale }],
                  },
                ]}
              >
                <Ionicons color={theme.colors.primary} name="gift" size={22} />
              </Animated.View>

              <Text accessibilityRole="header" style={styles.title}>
                Bring a training partner
              </Text>

              <View style={styles.bodyWrap}>
                <Text style={styles.body}>
                  Gift a friend a free month of Fitfo Pro. When they join, you
                  get a free month too.
                </Text>
              </View>

              {summary?.code ? (
                <View style={styles.codeChip}>
                  <Text style={styles.codeChipLabel}>Your code</Text>
                  <Text style={styles.codeChipValue}>{summary.code}</Text>
                </View>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Invite friends"
                disabled={loading}
                onPress={() => {
                  void onShare();
                }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed ? styles.primaryButtonPressed : null,
                  loading ? styles.primaryButtonDisabled : null,
                ]}
              >
                {loading ? (
                  <ActivityIndicator color="#1A0A02" size="small" />
                ) : (
                  <View style={styles.primaryButtonInner}>
                    <Ionicons color="#1A0A02" name="share-outline" size={18} />
                    <Text style={styles.primaryButtonText}>
                      {shared ? "Invite more friends" : "Invite friends"}
                    </Text>
                  </View>
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Maybe later"
                onPress={onContinue}
                style={({ pressed }) => [
                  styles.skipButton,
                  pressed ? styles.skipButtonPressed : null,
                ]}
              >
                <Text style={styles.skipButtonText}>
                  {shared ? "Continue" : "Maybe later"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
    },
    blur: {
      ...StyleSheet.absoluteFillObject,
    },
    blurTint: {
      ...StyleSheet.absoluteFillObject,
    },
    cardRail: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "center",
      paddingHorizontal: 24,
      paddingVertical: 32,
    },
    card: {
      width: "100%",
      maxWidth: 380,
      alignSelf: "center",
      borderRadius: 24,
      backgroundColor: theme.mode === "dark" ? "#141416" : theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    cardInner: {
      paddingHorizontal: 24,
      paddingTop: 24,
      paddingBottom: 18,
    },
    headerIcon: {
      height: 44,
      width: 44,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 16,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.45,
      textAlign: "center",
      marginBottom: 10,
    },
    bodyWrap: {
      marginBottom: 16,
    },
    body: {
      color: theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
    },
    codeChip: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      alignSelf: "center",
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      marginBottom: 16,
    },
    codeChipLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    codeChipValue: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 2,
    },
    primaryButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 15,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      marginBottom: 8,
    },
    primaryButtonPressed: {
      opacity: 0.92,
    },
    primaryButtonDisabled: {
      opacity: 0.6,
    },
    primaryButtonInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    skipButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
    },
    skipButtonPressed: {
      opacity: 0.6,
    },
    skipButtonText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Medium",
    },
  });
