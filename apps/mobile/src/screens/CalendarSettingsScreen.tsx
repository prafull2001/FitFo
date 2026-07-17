import { useEffect } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { ProBadge } from "../components/ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import { useCalendarSync } from "../hooks/useCalendarSync";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CalendarSettingsScreenProps {
  onBack: () => void;
  themeMode?: ThemeMode;
}

function SettingsSection({
  children,
  themeMode = "dark",
  title,
}: {
  children: React.ReactNode;
  themeMode?: ThemeMode;
  title: string;
}) {
  const theme = getTheme(themeMode);
  const styles = sectionStyles(theme);
  return (
    <View style={styles.section}>
      <Text style={styles.label}>{title}</Text>
      <View style={styles.group}>{children}</View>
    </View>
  );
}

function OptionRow({
  checked,
  description,
  disabled = false,
  label,
  onPress,
  themeMode = "dark",
}: {
  checked: boolean;
  description: string;
  disabled?: boolean;
  label: string;
  onPress: () => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = optionStyles(theme);
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        checked ? styles.rowSelected : null,
        pressed && !disabled ? styles.rowPressed : null,
        disabled ? styles.rowDisabled : null,
      ]}
    >
      <View style={styles.copy}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <View style={[styles.radio, checked ? styles.radioSelected : null]}>
        {checked ? <View style={styles.radioDot} /> : null}
      </View>
    </Pressable>
  );
}

function CalendarPickerRow({
  calendar,
  checked,
  disabled = false,
  onPress,
  themeMode = "dark",
}: {
  calendar: {
    id: string;
    title: string;
    sourceName: string;
    color: string;
    isPrimary: boolean;
  };
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = calendarRowStyles(theme);
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        checked ? styles.rowSelected : null,
        pressed && !disabled ? styles.rowPressed : null,
        disabled ? styles.rowDisabled : null,
      ]}
    >
      <View style={[styles.swatch, { backgroundColor: calendar.color || theme.colors.primary }]} />
      <View style={styles.copy}>
        <Text style={styles.title}>{calendar.title}</Text>
        <Text style={styles.subtitle}>
          {calendar.sourceName}
          {calendar.isPrimary ? " · Primary" : ""}
        </Text>
      </View>
      {checked ? (
        <Ionicons color={theme.colors.primary} name="checkmark-circle" size={20} />
      ) : (
        <Ionicons color={theme.colors.textMuted} name="ellipse-outline" size={20} />
      )}
    </Pressable>
  );
}

export function CalendarSettingsScreen({
  onBack,
  themeMode = "dark",
}: CalendarSettingsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(4);
  const tabBarScrollPad = useTabBarScrollPadding();
  const { isPro, promptUpgrade } = useEntitlements();
  const calendarLocked = !isPro;

  const {
    status,
    syncEnabled,
    calendarSummary,
    addMode,
    selectedCalendarId,
    secondaryCalendarId,
    calendars,
    accessState,
    isConnecting,
    error,
    connect,
    disconnect,
    ensureReady,
    updateAddMode,
    selectCalendar,
    updateSecondaryCalendar,
    openAccountSettings,
    openPermissionSettings,
    reloadCalendars,
  } = useCalendarSync();

  const isConnected = status === "connected";
  const isUnavailable = status === "unavailable";
  const isLoading = status === "loading";
  const syncToggleOn = syncEnabled && !calendarLocked;
  const primaryCalendars = calendars;
  const secondaryCalendars = calendars.filter(
    (calendar) => calendar.id !== selectedCalendarId,
  );
  const effectiveSelectedCalendarId =
    selectedCalendarId ??
    primaryCalendars.find((calendar) => calendar.isPrimary)?.id ??
    primaryCalendars[0]?.id ??
    null;
  const showLimitedAccessHint =
    accessState === "granted" &&
    primaryCalendars.length <= 1 &&
    !calendarLocked &&
    !isUnavailable;

  useEffect(() => {
    if (calendarLocked) {
      return;
    }
    void ensureReady();
  }, [calendarLocked, ensureReady]);

  useEffect(() => {
    if (calendarLocked && isConnected) {
      void disconnect();
    }
  }, [calendarLocked, disconnect, isConnected]);

  const syncStatusLabel = (() => {
    if (isUnavailable) {
      return "Not available on this device";
    }
    if (calendarLocked) {
      return "Fitfo Pro feature";
    }
    if (isConnected) {
      return calendarSummary ?? "Connected";
    }
    if (!syncEnabled) {
      return "Off";
    }
    if (accessState === "denied") {
      return "Allow calendar access in Settings";
    }
    return "Allow calendar access to finish setup";
  })();

  const handleEnableToggle = (enabled: boolean) => {
    if (calendarLocked) {
      if (enabled) {
        promptUpgrade("calendar_sync");
      }
      return;
    }
    if (enabled) {
      void connect(selectedCalendarId);
    } else {
      void disconnect();
    }
  };

  const handleSelectPrimary = (calendarId: string) => {
    if (calendarLocked) {
      promptUpgrade("calendar_sync");
      return;
    }
    void selectCalendar(calendarId).then((saved) => {
      if (saved && secondaryCalendarId === calendarId) {
        void updateSecondaryCalendar(null);
      }
    });
  };

  const handleToggleSecondary = (calendarId: string) => {
    if (calendarLocked) {
      promptUpgrade("calendar_sync");
      return;
    }
    void updateSecondaryCalendar(
      secondaryCalendarId === calendarId ? null : calendarId,
    );
  };

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingTop: topInset, paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <View style={styles.titleRow}>
            <Text style={styles.headerTitle}>Calendar sync</Text>
            {calendarLocked ? <ProBadge themeMode={themeMode} /> : null}
          </View>
          <Text style={styles.headerSubtitle}>
            Control how scheduled workouts show up in your phone&apos;s calendar app.
          </Text>
        </View>
      </View>

      {error ? (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeText}>{error}</Text>
        </View>
      ) : null}

      <SettingsSection themeMode={themeMode} title="Sync">
        <View style={styles.toggleRow}>
          <View style={styles.toggleCopy}>
            <Text style={styles.toggleTitle}>Calendar sync</Text>
            <Text style={styles.toggleSubtitle}>{syncStatusLabel}</Text>
          </View>
          {isConnecting || isLoading ? (
            <ActivityIndicator color={theme.colors.primary} size="small" />
          ) : (
            <Switch
              disabled={isUnavailable}
              onValueChange={handleEnableToggle}
              value={syncToggleOn}
            />
          )}
        </View>
      </SettingsSection>

      <SettingsSection themeMode={themeMode} title="When scheduling">
        <OptionRow
          checked={addMode === "auto"}
          description="Add workouts to your calendar right away."
          disabled={calendarLocked || isUnavailable}
          label="Auto-add"
          onPress={() => {
            if (calendarLocked) {
              promptUpgrade("calendar_sync");
              return;
            }
            void updateAddMode("auto");
          }}
          themeMode={themeMode}
        />
        <View style={styles.rowDividerWrap}>
          <OptionRow
            checked={addMode === "ask"}
            description="Ask before each workout is added."
            disabled={calendarLocked || isUnavailable}
            label="Ask every time"
            onPress={() => {
              if (calendarLocked) {
                promptUpgrade("calendar_sync");
                return;
              }
              void updateAddMode("ask");
            }}
            themeMode={themeMode}
          />
        </View>
      </SettingsSection>

      <SettingsSection themeMode={themeMode} title="Destination calendar">
        {accessState === "denied" ? (
          <View style={styles.emptyBlock}>
            <Text style={styles.emptyTitle}>Calendar access is off</Text>
            <Text style={styles.emptyBody}>
              Allow calendar access so Fitfo can list your calendars and add workouts to the one you choose.
            </Text>
            <Pressable
              onPress={() => {
                void openPermissionSettings().then(() => reloadCalendars());
              }}
              style={styles.linkButton}
            >
              <Text style={styles.linkButtonText}>Open Fitfo in Settings</Text>
            </Pressable>
          </View>
        ) : primaryCalendars.length === 0 ? (
          <View style={styles.emptyBlock}>
            <Text style={styles.emptyTitle}>No calendars found</Text>
            <Text style={styles.emptyBody}>
              Add a calendar account below, then come back and refresh this list.
            </Text>
            <Pressable
              onPress={() => {
                void openAccountSettings().then(() => reloadCalendars());
              }}
              style={styles.linkButton}
            >
              <Text style={styles.linkButtonText}>Add calendar account</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void reloadCalendars();
              }}
              style={styles.linkButton}
            >
              <Text style={styles.linkButtonText}>Refresh calendar list</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={styles.sectionInlineHint}>
              Tap a calendar below to choose where scheduled workouts are added.
            </Text>
            {primaryCalendars.map((calendar, index) => (
              <View
                key={calendar.id}
                style={index < primaryCalendars.length - 1 ? styles.rowDividerWrap : null}
              >
                <CalendarPickerRow
                  calendar={calendar}
                  checked={effectiveSelectedCalendarId === calendar.id}
                  disabled={calendarLocked || isUnavailable}
                  onPress={() => handleSelectPrimary(calendar.id)}
                  themeMode={themeMode}
                />
              </View>
            ))}
            {showLimitedAccessHint ? (
              <View style={styles.limitedAccessBlock}>
                <Text style={styles.limitedAccessBody}>
                  Only seeing one calendar? Fitfo may only have access to part of your calendars. Open Settings, tap Calendars, and choose Full Access.
                </Text>
                <Pressable
                  onPress={() => {
                    void openPermissionSettings().then(() => reloadCalendars());
                  }}
                  style={styles.linkButton}
                >
                  <Text style={styles.linkButtonText}>Change calendar access</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={styles.refreshRowWrap}>
              <Pressable
                onPress={() => {
                  void reloadCalendars();
                }}
                style={({ pressed }) => [styles.refreshRow, pressed ? styles.rowPressed : null]}
              >
                <Ionicons color={theme.colors.primary} name="refresh-outline" size={18} />
                <Text style={styles.refreshRowText}>Refresh calendar list</Text>
              </Pressable>
            </View>
          </>
        )}
      </SettingsSection>

      {primaryCalendars.length > 0 ? (
        <SettingsSection themeMode={themeMode} title="Additional calendar">
          <Pressable
            onPress={() => {
              void openAccountSettings().then(() => reloadCalendars());
            }}
            style={({ pressed }) => [styles.actionRow, pressed ? styles.rowPressed : null]}
          >
            <Ionicons color={theme.colors.primary} name="add-circle-outline" size={20} />
            <View style={styles.actionCopy}>
              <Text style={styles.actionTitle}>Add calendar account</Text>
              <Text style={styles.actionSubtitle}>
                Connect Google, Outlook, or another calendar app on your phone.
              </Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="open-outline" size={16} />
          </Pressable>

          {secondaryCalendars.length > 0 ? (
            <>
              <View style={styles.sectionHintWrap}>
                <Text style={styles.sectionHint}>
                  Optionally mirror each workout to a second calendar.
                </Text>
              </View>
              {secondaryCalendars.map((calendar, index) => (
                <View
                  key={calendar.id}
                  style={
                    index < secondaryCalendars.length - 1 ? styles.rowDividerWrap : null
                  }
                >
                  <CalendarPickerRow
                    calendar={calendar}
                    checked={secondaryCalendarId === calendar.id}
                    disabled={calendarLocked || isUnavailable || !isConnected}
                    onPress={() => handleToggleSecondary(calendar.id)}
                    themeMode={themeMode}
                  />
                </View>
              ))}
            </>
          ) : null}
        </SettingsSection>
      ) : null}
    </ScrollView>
  );
}

const sectionStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    section: {
      gap: 8,
      marginBottom: 18,
    },
    label: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      paddingHorizontal: 4,
      textTransform: "uppercase",
    },
    group: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 14,
      borderWidth: 1,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
  });

const optionStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    rowSelected: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    rowPressed: {
      opacity: 0.72,
    },
    rowDisabled: {
      opacity: 0.5,
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    label: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    description: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    radio: {
      alignItems: "center",
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 2,
      height: 22,
      justifyContent: "center",
      width: 22,
    },
    radioSelected: {
      borderColor: theme.colors.primary,
    },
    radioDot: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      height: 10,
      width: 10,
    },
  });

const calendarRowStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowSelected: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    rowPressed: {
      opacity: 0.72,
    },
    rowDisabled: {
      opacity: 0.5,
    },
    swatch: {
      borderRadius: 999,
      height: 14,
      width: 14,
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
    },
  });

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 16,
    },
    header: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 8,
      marginBottom: 18,
    },
    backButton: {
      alignItems: "center",
      height: 36,
      justifyContent: "center",
      marginTop: 2,
      width: 36,
    },
    headerCopy: {
      flex: 1,
      gap: 6,
      minWidth: 0,
    },
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 28,
      letterSpacing: -0.5,
    },
    headerSubtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
    },
    noticeCard: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      marginBottom: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    noticeText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    toggleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    toggleCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    toggleTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    toggleSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    emptyBlock: {
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 16,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    linkButton: {
      alignSelf: "flex-start",
      marginTop: 4,
    },
    linkButtonText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    sectionInlineHint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 4,
    },
    limitedAccessBlock: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    limitedAccessBody: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
    },
    refreshRowWrap: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    refreshRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    refreshRowText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    rowDividerWrap: {
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    actionRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    actionCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    actionTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    actionSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    rowPressed: {
      opacity: 0.72,
    },
    sectionHintWrap: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 14,
      paddingTop: 12,
    },
    sectionHint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
      paddingBottom: 4,
    },
  });
