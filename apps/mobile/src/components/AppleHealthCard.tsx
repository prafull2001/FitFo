import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { useAppleHealth } from "../hooks/useAppleHealth";
import type { AppleHealthDailySummary } from "../lib/appleHealthService";
import { getStoredMeasurementUnit } from "../lib/measurementUnitStorage";
import type { MeasurementUnitSystem } from "../lib/measurementUnits";
import { getTheme, type ThemeMode } from "../theme";

interface AppleHealthCardProps {
  embedded?: boolean;
  themeMode?: ThemeMode;
}

const METERS_PER_MILE = 1609.344;

function formatTodaySummary(
  summary: AppleHealthDailySummary,
  unitSystem: MeasurementUnitSystem,
): string {
  const distance =
    unitSystem === "metric"
      ? `${(summary.distanceMeters / 1000).toFixed(1)} km`
      : `${(summary.distanceMeters / METERS_PER_MILE).toFixed(1)} mi`;
  return `${summary.steps.toLocaleString()} steps · ${summary.activeCaloriesKcal.toLocaleString()} cal · ${distance}`;
}

/**
 * Settings row for the Apple Health connection. Self-contained: reads status
 * through useAppleHealth, so it can be dropped into any screen. On Android it
 * renders as an inert "available on iPhone" row.
 */
export function AppleHealthCard({
  embedded = false,
  themeMode = "dark",
}: AppleHealthCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, embedded);
  const {
    status,
    todaySummary,
    isConnecting,
    error,
    connect,
    disconnect,
    refresh,
  } = useAppleHealth();
  const [unitSystem, setUnitSystem] = useState<MeasurementUnitSystem>("imperial");

  useEffect(() => {
    let isMounted = true;
    void getStoredMeasurementUnit().then((stored) => {
      if (isMounted && stored) {
        setUnitSystem(stored);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const isConnected = status === "connected";
  const isUnavailable = status === "unavailable";

  const handleManage = () => {
    Alert.alert(
      "Apple Health",
      "Fitfo reads steps, weight, and sleep to autofill daily check-ins, and saves finished workouts to Apple Health. Permissions are managed in the Health app under Sharing.",
      [
        {
          text: "Open Health App",
          onPress: () => {
            void Linking.openURL("x-apple-health://").catch(() => {
              // Health app missing (e.g. iPad without it); nothing to do.
            });
          },
        },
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
    if (isUnavailable || isConnecting || status === "loading") {
      return;
    }
    if (isConnected) {
      handleManage();
      return;
    }
    void connect().then((connected) => {
      if (connected) {
        void refresh();
      }
    });
  };

  const subtitle = isUnavailable
    ? "iPhone only"
    : isConnected && todaySummary
      ? formatTodaySummary(todaySummary, unitSystem)
      : isConnected
        ? "Connected"
        : null;

  return (
    <Pressable
      accessibilityHint={
        isConnected
          ? "Manage the Apple Health connection"
          : "Connect Fitfo to Apple Health"
      }
      accessibilityRole="button"
      disabled={isUnavailable || status === "loading"}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.row,
        embedded ? styles.rowEmbedded : styles.rowStandalone,
        isUnavailable ? styles.rowDisabled : null,
        pressed && !isUnavailable ? styles.rowPressed : null,
      ]}
    >
      <Ionicons
        color={isUnavailable ? theme.colors.textMuted : theme.colors.primary}
        name="heart"
        size={20}
        style={styles.icon}
      />
      <View style={styles.copy}>
        <Text style={styles.title}>Apple Health</Text>
        {subtitle ? (
          <Text translate={!isConnected || !todaySummary} style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </View>
      {isConnecting || status === "loading" ? (
        <ActivityIndicator color={theme.colors.primary} size="small" />
      ) : isUnavailable ? null : isConnected ? (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      ) : (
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
    rowDisabled: {
      opacity: 0.5,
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
