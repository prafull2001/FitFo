import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { useEntitlements } from "../context/EntitlementsContext";
import { useCalendarSync } from "../hooks/useCalendarSync";
import {
  fetchDayCalendarEvents,
  getSelectedCalendarSummary,
  isCalendarSyncSupported,
  openSystemCalendarForDay,
  type DayCalendarEventPreview,
} from "../lib/calendarSyncService";
import { formatScheduleDateHeading, formatScheduleTimeMinutes } from "../lib/scheduleTime";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface ScheduleDayCalendarPanelProps {
  selectedDate: string | null;
  themeMode?: ThemeMode;
}

const VISIBLE_CALENDAR_EVENTS = 3;
const CALENDAR_EVENT_ROW_HEIGHT = 40;
const CALENDAR_EVENT_ROW_GAP = 8;
const CALENDAR_EVENT_LIST_MAX_HEIGHT =
  VISIBLE_CALENDAR_EVENTS * CALENDAR_EVENT_ROW_HEIGHT +
  (VISIBLE_CALENDAR_EVENTS - 1) * CALENDAR_EVENT_ROW_GAP;

function formatEventTime(event: DayCalendarEventPreview): string {
  if (event.allDay) {
    return "All day";
  }
  const minutes = event.startDate.getHours() * 60 + event.startDate.getMinutes();
  return formatScheduleTimeMinutes(minutes);
}

export function ScheduleDayCalendarPanel({
  selectedDate,
  themeMode = "dark",
}: ScheduleDayCalendarPanelProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { isPro, promptUpgrade } = useEntitlements();
  const {
    status,
    syncEnabled,
    connect,
    ensureReady,
    isConnecting,
    openPermissionSettings,
  } = useCalendarSync();
  const [events, setEvents] = useState<DayCalendarEventPreview[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const ensureRanRef = useRef(false);

  const isConnected = status === "connected";
  const isSupported = isCalendarSyncSupported();
  const dayLabel = selectedDate ? formatScheduleDateHeading(selectedDate) : null;

  useEffect(() => {
    if (!selectedDate) {
      ensureRanRef.current = false;
      return;
    }
    if (!isPro || !syncEnabled || isConnected || ensureRanRef.current) {
      return;
    }
    ensureRanRef.current = true;
    void ensureReady();
  }, [ensureReady, isConnected, isPro, selectedDate, syncEnabled]);

  useEffect(() => {
    if (!selectedDate || !isConnected) {
      setEvents([]);
      setIsLoadingEvents(false);
      return;
    }

    let cancelled = false;
    setIsLoadingEvents(true);
    void fetchDayCalendarEvents(selectedDate)
      .then((nextEvents) => {
        if (!cancelled) {
          setEvents(nextEvents);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingEvents(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isConnected, selectedDate]);

  if (!selectedDate || !isSupported) {
    return null;
  }

  const handleOpenSystemCalendar = () => {
    void openSystemCalendarForDay(selectedDate);
  };

  const handleConnectCalendar = () => {
    if (!isPro) {
      promptUpgrade("calendar_sync");
      return;
    }
    if (isConnecting) {
      return;
    }

    void (async () => {
      const connected = await connect();
      if (connected) {
        const summary = (await getSelectedCalendarSummary())?.trim();
        Alert.alert(
          "Calendar connected",
          summary
            ? `FitFo is linked to ${summary}. We'll show what else you have planned on this day.`
            : "FitFo can now read your calendar while you schedule workouts.",
          selectedDate
            ? [
                { text: "OK" },
                {
                  text: "Open calendar app",
                  onPress: () => {
                    void openSystemCalendarForDay(selectedDate);
                  },
                },
              ]
            : [{ text: "OK" }],
        );
        return;
      }

      Alert.alert(
        "Couldn't connect calendar",
        "Allow calendar access so FitFo can show what else you have planned that day.",
        [
          { text: "Not now", style: "cancel" },
          {
            text: "Open Settings",
            onPress: () => {
              void openPermissionSettings();
            },
          },
        ],
      );
    })();
  };

  return (
    <View style={styles.panel}>
      {isConnected ? (
        <>
          <Text style={styles.sectionLabel}>
            {dayLabel ? `On ${dayLabel}` : "Your calendar"}
          </Text>
          {isLoadingEvents ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={theme.colors.textMuted} size="small" />
              <Text style={styles.loadingText}>Loading calendar events…</Text>
            </View>
          ) : events.length > 0 ? (
            <ScrollView
              contentContainerStyle={styles.eventList}
              nestedScrollEnabled
              showsVerticalScrollIndicator={events.length > VISIBLE_CALENDAR_EVENTS}
              style={[
                styles.eventListScroll,
                { maxHeight: CALENDAR_EVENT_LIST_MAX_HEIGHT },
              ]}
            >
              {events.map((event) => (
                <View key={event.id} style={styles.eventRow}>
                  <Text style={styles.eventTime}>{formatEventTime(event)}</Text>
                  <View style={styles.eventCopy}>
                    <Text numberOfLines={1} style={styles.eventTitle}>
                      {event.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.eventMeta}>
                      {event.calendarTitle}
                    </Text>
                  </View>
                </View>
              ))}
            </ScrollView>
          ) : (
            <Text style={styles.emptyText}>Nothing else scheduled on your calendar this day.</Text>
          )}
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={handleOpenSystemCalendar}
            style={({ pressed }) => [styles.inlineLinkRow, pressed ? styles.inlineLinkPressed : null]}
          >
            <Ionicons color={theme.colors.primary} name="open-outline" size={14} />
            <Text style={styles.inlineLinkText}>Open calendar app</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={handleOpenSystemCalendar}
            style={({ pressed }) => [styles.openCalendarButton, pressed ? styles.openCalendarButtonPressed : null]}
          >
            <Ionicons color={theme.colors.textPrimary} name="calendar-outline" size={18} />
            <Text style={styles.openCalendarButtonText}>
              Open calendar to see your plans for that day
            </Text>
            <Ionicons color={theme.colors.textMuted} name="open-outline" size={16} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={isConnecting}
            hitSlop={8}
            onPress={handleConnectCalendar}
            style={({ pressed }) => [
              styles.connectLink,
              pressed && !isConnecting ? styles.inlineLinkPressed : null,
            ]}
          >
            {isConnecting ? (
              <View style={styles.connectingRow}>
                <ActivityIndicator color={theme.colors.primary} size="small" />
                <Text style={styles.connectLinkText}>Connecting to your calendar…</Text>
              </View>
            ) : (
              <Text style={styles.connectLinkText}>
                {isPro
                  ? "Connect your calendar to FitFo"
                  : "Connect calendar with Fitfo Pro"}
              </Text>
            )}
          </Pressable>
        </>
      )}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    panel: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 10,
      marginTop: 4,
      paddingTop: 14,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    loadingRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      paddingVertical: 4,
    },
    loadingText: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
    },
    eventListScroll: {
      flexGrow: 0,
    },
    eventList: {
      gap: CALENDAR_EVENT_ROW_GAP,
    },
    eventRow: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
      minHeight: CALENDAR_EVENT_ROW_HEIGHT,
    },
    eventTime: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 12,
      minWidth: 72,
    },
    eventCopy: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    eventTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    eventMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
    },
    emptyText: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    openCalendarButton: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    openCalendarButtonPressed: {
      opacity: 0.78,
    },
    openCalendarButtonText: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 18,
    },
    connectLink: {
      alignSelf: "center",
      paddingVertical: 2,
    },
    connectingRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    connectLinkText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      textAlign: "center",
      textDecorationLine: "underline",
    },
    inlineLinkRow: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
      paddingVertical: 2,
    },
    inlineLinkText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    inlineLinkPressed: {
      opacity: 0.72,
    },
  });
