import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useScreenTopInset } from "../../lib/appInsets";
import { getTheme, type ThemeMode } from "../../theme";

const WEB_BASE = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(
  /\/$/,
  "",
);
export const COACH_ONBOARDING_WEB_URL = `${WEB_BASE}/coaching/dashboard`;

interface CoachOnboardingGateScreenProps {
  coachName?: string | null;
  onCheckAgain: () => Promise<boolean>;
  onSignOut: () => void;
  themeMode?: ThemeMode;
}

/**
 * First-run storefront setup lives on the web coach dashboard. Until
 * `onboarded_at` is set, mobile blocks the coach shell and points here.
 */
export function CoachOnboardingGateScreen({
  coachName,
  onCheckAgain,
  onSignOut,
  themeMode = "dark",
}: CoachOnboardingGateScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(16);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openWebSetup = useCallback(() => {
    void Linking.openURL(COACH_ONBOARDING_WEB_URL);
  }, []);

  const handleCheckAgain = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const done = await onCheckAgain();
      if (!done) {
        setError("Setup isn’t finished yet. Complete it on the web, then tap again.");
      }
    } catch {
      setError("Couldn’t verify setup. Check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }, [onCheckAgain]);

  const greeting = coachName?.trim() ? coachName.trim().split(/\s+/)[0] : "Coach";

  return (
    <View style={[styles.screen, { paddingTop: topInset + 24 }]}>
      <View style={styles.heroIcon}>
        <Ionicons name="rocket-outline" size={28} color={theme.colors.primary} />
      </View>
      <Text style={styles.title}>Finish setup on the web</Text>
      <Text style={styles.body}>
        Hey {greeting} — your coaching page still needs a quick setup (profile, offer,
        and publish). That wizard lives on the Coach Hub website for now.
      </Text>

      <Pressable
        accessibilityRole="button"
        onPress={openWebSetup}
        style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
      >
        <Text style={styles.primaryBtnText}>Open setup</Text>
        <Ionicons name="open-outline" size={18} color="#FFFFFF" />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        disabled={checking}
        onPress={() => void handleCheckAgain()}
        style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
      >
        {checking ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : (
          <Text style={styles.secondaryBtnText}>I’ve finished setup</Text>
        )}
      </Pressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable hitSlop={10} onPress={onSignOut} style={styles.signOut}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 28,
    },
    heroIcon: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.10)",
      marginBottom: 20,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 28,
      lineHeight: 34,
      letterSpacing: -0.5,
      marginBottom: 12,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 15.5,
      lineHeight: 23,
      marginBottom: 28,
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      marginBottom: 10,
    },
    primaryBtnText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 16,
    },
    secondaryBtn: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 48,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      marginBottom: 16,
    },
    secondaryBtnText: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
    },
    pressed: { opacity: 0.85 },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13.5,
      lineHeight: 19,
      marginBottom: 12,
    },
    signOut: {
      marginTop: "auto",
      alignItems: "center",
      paddingVertical: 20,
      marginBottom: 12,
    },
    signOutText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
  });
