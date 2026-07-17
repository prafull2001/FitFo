import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { ProBadge } from "./ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import { useCalendarSync } from "../hooks/useCalendarSync";
import { getTheme, type ThemeMode } from "../theme";

interface CalendarSyncCardProps {
  embedded?: boolean;
  onOpenSettings: () => void;
  themeMode?: ThemeMode;
}

/**
 * Settings entry row for device calendar sync. Opens the dedicated calendar
 * settings screen where athletes choose auto-add behavior and destination calendars.
 */
export function CalendarSyncCard({
  embedded = false,
  onOpenSettings,
  themeMode = "dark",
}: CalendarSyncCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, embedded);
  const { isPro, promptUpgrade } = useEntitlements();
  const { status, syncEnabled, calendarSummary, accessState } = useCalendarSync();

  const isConnected = status === "connected";
  const isUnavailable = status === "unavailable";
  const calendarLocked = !isPro;

  const subtitle = isUnavailable
    ? "Not available on this device"
    : calendarLocked
      ? "Fitfo Pro · sync scheduled workouts to your calendar"
      : isConnected
        ? calendarSummary ?? "Connected"
        : syncEnabled
          ? accessState === "denied"
            ? "Allow calendar access in Settings"
            : "On · allow calendar access to finish setup"
          : "Off";

  const handlePress = () => {
    if (calendarLocked) {
      promptUpgrade("calendar_sync");
      return;
    }
    onOpenSettings();
  };

  return (
    <Pressable
      accessibilityRole="button"
      disabled={isUnavailable}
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
        name="calendar"
        size={20}
        style={styles.icon}
      />
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Calendar sync</Text>
          {calendarLocked ? <ProBadge themeMode={themeMode} /> : null}
        </View>
        <Text
          translate={!isConnected || !calendarSummary || calendarLocked}
          style={styles.subtitle}
        >
          {subtitle}
        </Text>
      </View>
      {!isUnavailable ? (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      ) : null}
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
    rowDisabled: {
      opacity: 0.5,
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
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Regular",
      fontSize: 12,
      lineHeight: 16,
    },
  });
