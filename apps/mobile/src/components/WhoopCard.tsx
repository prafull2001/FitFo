import { Alert, Pressable, StyleSheet, View } from "react-native";
import { ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { useWhoop } from "../hooks/useWhoop";
import type { WhoopSummary } from "../lib/api";
import { getTheme, type ThemeMode } from "../theme";

interface WhoopCardProps {
  accessToken: string | null;
  embedded?: boolean;
  themeMode?: ThemeMode;
}

/** One-line readout of the latest recovery / strain / sleep, if scored yet. */
function formatSummary(summary: WhoopSummary | null): string | null {
  if (!summary) {
    return null;
  }
  const parts: string[] = [];
  const recovery = summary.recovery?.recovery_score;
  if (typeof recovery === "number") {
    parts.push(`${Math.round(recovery)}% recovery`);
  }
  const strain = summary.strain?.strain;
  if (typeof strain === "number") {
    parts.push(`${strain.toFixed(1)} strain`);
  }
  const sleep = summary.sleep?.performance_pct;
  if (typeof sleep === "number") {
    parts.push(`${Math.round(sleep)}% sleep`);
  }
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Settings row for the WHOOP connection. Self-contained: reads status +
 * summary through useWhoop, so it can be dropped into any screen that has the
 * user's access token. Mirrors AppleHealthCard, but WHOOP is server-side and
 * works on any platform.
 */
export function WhoopCard({
  accessToken,
  embedded = false,
  themeMode = "dark",
}: WhoopCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, embedded);
  const { status, summary, isAvailable, isConnecting, error, connect, disconnect } =
    useWhoop(accessToken);

  const isConnected = status === "connected";
  const isLoading = status === "loading";
  const showUnavailable = !isAvailable && !isConnected;

  const handleManage = () => {
    Alert.alert(
      "WHOOP",
      "Fitfo reads your WHOOP recovery, sleep, and strain. Disconnecting removes this data and revokes Fitfo's access at WHOOP.",
      [
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            void disconnect();
          },
        },
        { text: "Cancel", style: "cancel" },
      ],
    );
  };

  const handlePress = () => {
    if (isConnecting || isLoading) {
      return;
    }
    if (showUnavailable) {
      return;
    }
    if (isConnected) {
      handleManage();
      return;
    }
    void connect();
  };

  const dataSubtitle = isConnected ? formatSummary(summary) : null;
  const subtitle = isConnected
    ? dataSubtitle ?? "Connected"
    : showUnavailable
      ? "Coming soon"
      : null;

  return (
    <Pressable
      accessibilityHint={
        showUnavailable
          ? "WHOOP linking is not available yet"
          : isConnected
            ? "Manage the WHOOP connection"
            : "Connect Fitfo to WHOOP"
      }
      accessibilityRole="button"
      disabled={isLoading || showUnavailable}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.row,
        embedded ? styles.rowEmbedded : styles.rowStandalone,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <Ionicons
        color={isConnected ? theme.colors.primary : theme.colors.textMuted}
        name="pulse"
        size={20}
        style={styles.icon}
      />
      <View style={styles.copy}>
        <Text style={styles.title}>WHOOP</Text>
        {subtitle ? (
          <Text translate={!dataSubtitle} style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </View>
      {isConnecting || isLoading ? (
        <ActivityIndicator color={theme.colors.primary} size="small" />
      ) : isConnected ? (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      ) : showUnavailable ? null : (
        <View style={styles.connectCta}>
          <Text style={styles.connectCtaText}>Connect</Text>
        </View>
      )}
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, embedded: boolean) =>
  StyleSheet.create({
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: embedded ? 14 : 16,
      paddingVertical: embedded ? 10 : 16,
    },
    rowEmbedded: {
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowStandalone: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 14,
      borderWidth: 1,
      ...theme.shadows.softCard,
    },
    rowPressed: {
      opacity: 0.72,
    },
    icon: {
      width: 22,
    },
    copy: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      letterSpacing: -0.2,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Regular",
      fontSize: 12,
      lineHeight: 16,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Regular",
      fontSize: 12,
      lineHeight: 16,
    },
    connectCta: {
      alignItems: "center",
      borderColor: theme.colors.primary,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      justifyContent: "center",
      minHeight: 28,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    connectCtaText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Medium",
      fontSize: 12,
      fontWeight: "500",
      letterSpacing: -0.1,
    },
  });
