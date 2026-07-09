import { useState, useEffect, type ReactNode } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import { useScreenTopInset } from "../lib/appInsets";

import { AppleHealthCard } from "../components/AppleHealthCard";
import { CalendarSyncCard } from "../components/CalendarSyncCard";
import { CalendarSettingsScreen } from "./CalendarSettingsScreen";
import { useEntitlements } from "../context/EntitlementsContext";
import { DeleteAccountConfirmModal } from "../components/DeleteAccountConfirmModal";
import { SignInMethodsModal } from "../components/SignInMethodsModal";
import { UsernameEditModal } from "../components/profile/UsernameEditModal";
import { WorkoutImportModal } from "../components/WorkoutImportModal";

import { openFeatureSuggestion } from "../lib/featureSuggestion";
import { openHelpEmail } from "../lib/helpEmail";
import {
  getRecoveryTipsNotificationsEnabled,
  setRecoveryTipsNotificationsEnabled,
} from "../lib/notifications";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { UserProfile } from "../types";
import { SUPPORTED_LANGUAGES, useLocalization } from "../lib/localization";

interface SettingsScreenProps {
  onClose: () => void;
  onLogout: () => void;
  onDeleteAccount: () => Promise<boolean>;
  onManageSubscription?: () => Promise<boolean>;
  onThemeModeChange?: (mode: ThemeMode) => void;
  onEditOnboarding?: () => void;
  onUpdateUsername?: (username: string) => Promise<void>;
  /** ISO timestamp of the last successful username change, for the 7-day cooldown. */
  usernameChangedAt?: string | null;
  isDeletingAccount?: boolean;
  profile: UserProfile;
  themeMode?: ThemeMode;
  /** Enables the "Sign-in methods" row (account linking). */
  accessToken?: string | null;
  /** Receives the refreshed profile after linking a sign-in method. */
  onProfileUpdated?: (profile: UserProfile) => void;
  /** Called after a CSV import finishes so saved workouts can refresh. */
  onWorkoutsImported?: () => void;
  /** Opens calendar sync settings immediately when Settings mounts. */
  openCalendarSettingsOnMount?: boolean;
  onCalendarSettingsOpened?: () => void;
  showOnLiveLeaderboard?: boolean;
  onShowOnLiveLeaderboardChange?: (visible: boolean) => void | Promise<void>;
}

type SettingsRowProps = {
  destructive?: boolean;
  divider?: boolean;
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  themeMode?: ThemeMode;
  title: string;
  trailing?: ReactNode;
  translateValue?: boolean;
  value?: string;
};

function SettingsRow({
  destructive = false,
  divider = true,
  disabled = false,
  icon,
  onPress,
  themeMode = "dark",
  title,
  trailing,
  translateValue = true,
  value,
}: SettingsRowProps) {
  const theme = getTheme(themeMode);
  const rowStyles = settingsRowStyles(theme);
  const accent = destructive ? theme.colors.error : theme.colors.primary;
  const content = (
    <>
      <Ionicons color={accent} name={icon} size={20} style={rowStyles.icon} />
      <View style={rowStyles.copy}>
        <Text style={[rowStyles.title, destructive ? rowStyles.titleDestructive : null]}>
          {title}
        </Text>
        {value ? (
          <Text translate={translateValue} style={rowStyles.value}>
            {value}
          </Text>
        ) : null}
      </View>
      {trailing !== undefined ? (
        trailing
      ) : (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      )}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          rowStyles.row,
          divider ? rowStyles.divider : null,
          pressed && !disabled ? rowStyles.rowPressed : null,
          disabled ? rowStyles.rowDisabled : null,
        ]}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View
      style={[
        rowStyles.row,
        divider ? rowStyles.divider : null,
        disabled ? rowStyles.rowDisabled : null,
      ]}
    >
      {content}
    </View>
  );
}

function SettingsSection({
  children,
  themeMode = "dark",
  title,
}: {
  children: ReactNode;
  themeMode?: ThemeMode;
  title: string;
}) {
  const theme = getTheme(themeMode);
  const sectionStyles = settingsSectionStyles(theme);

  return (
    <View style={sectionStyles.section}>
      <Text style={sectionStyles.label}>{title}</Text>
      <View style={sectionStyles.group}>{children}</View>
    </View>
  );
}

function settingsSectionStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    section: {
      gap: 8,
    },
    label: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 11,
      fontWeight: "800",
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
    },
  });
}

function settingsRowStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    rowPressed: {
      opacity: 0.72,
    },
    rowDisabled: {
      opacity: 0.5,
    },
    divider: {
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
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
      fontFamily: "Satoshi-Regular",
      fontSize: 15,
      fontWeight: "400",
      letterSpacing: -0.2,
    },
    value: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Regular",
      fontSize: 12,
      lineHeight: 16,
    },
    titleDestructive: {
      color: theme.colors.error,
    },
  });
}

export function SettingsScreen({
  onClose,
  onLogout,
  onDeleteAccount,
  onManageSubscription,
  onThemeModeChange,
  onEditOnboarding,
  onUpdateUsername,
  usernameChangedAt = null,
  isDeletingAccount = false,
  profile,
  themeMode = "dark",
  accessToken = null,
  onProfileUpdated,
  onWorkoutsImported,
  openCalendarSettingsOnMount = false,
  onCalendarSettingsOpened,
  showOnLiveLeaderboard = true,
  onShowOnLiveLeaderboardChange,
}: SettingsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useScreenTopInset(4);
  const posthog = usePostHog();
  const { isPro, promptUpgrade } = useEntitlements();
  const { isLanguageUpdating, language, setLanguage } = useLocalization();

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isUsernameModalOpen, setIsUsernameModalOpen] = useState(false);
  const [isSignInMethodsOpen, setIsSignInMethodsOpen] = useState(false);
  const [isWorkoutImportOpen, setIsWorkoutImportOpen] = useState(false);
  const [isCalendarSettingsOpen, setIsCalendarSettingsOpen] = useState(false);
  const [recoveryTipsNotificationsEnabled, setRecoveryTipsNotificationsEnabledState] =
    useState(true);
  const [liveVisibilityBusy, setLiveVisibilityBusy] = useState(false);
  const [languageChangeError, setLanguageChangeError] = useState<string | null>(
    null,
  );

  useEffect(() => {
    let isMounted = true;
    void getRecoveryTipsNotificationsEnabled().then((enabled) => {
      if (isMounted) {
        setRecoveryTipsNotificationsEnabledState(enabled);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!openCalendarSettingsOnMount) {
      return;
    }
    onCalendarSettingsOpened?.();
    if (!isPro) {
      promptUpgrade("calendar_sync");
      return;
    }
    setIsCalendarSettingsOpen(true);
  }, [isPro, openCalendarSettingsOnMount, onCalendarSettingsOpened, promptUpgrade]);

  const handleSuggestFeatures = () => {
    openFeatureSuggestion((event) => posthog.capture(event));
  };

  const handleGetHelp = () => {
    openHelpEmail({
      capture: (event) => posthog.capture(event),
      profile,
    });
  };

  // Two-step confirmation: App Store reviewers look for this, and it protects
  // users from accidentally wiping their account.
  const handleDeletePressed = () => {
    if (isDeletingAccount) {
      return;
    }
    setIsDeleteModalOpen(true);
  };

  const selectedLanguage =
    SUPPORTED_LANGUAGES.find((option) => option.code === language) ??
    SUPPORTED_LANGUAGES[0];
  const showProfileSection =
    Boolean(onUpdateUsername) || Boolean(onEditOnboarding) || Boolean(accessToken);

  if (isCalendarSettingsOpen) {
    return (
      <CalendarSettingsScreen
        onBack={() => setIsCalendarSettingsOpen(false)}
        themeMode={themeMode}
      />
    );
  }

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          { paddingTop: topInset, paddingBottom: tabBarScrollPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={styles.backButton}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>Settings</Text>
          <View style={styles.headerSpacer} />
        </View>

        {showProfileSection ? (
          <SettingsSection themeMode={themeMode} title="Profile">
            {onUpdateUsername ? (
              <SettingsRow
                divider={Boolean(onEditOnboarding || accessToken)}
                icon="at-outline"
                onPress={() => setIsUsernameModalOpen(true)}
                themeMode={themeMode}
                title="Username"
                translateValue={false}
                value={profile.username ? `@${profile.username}` : "Not set"}
              />
            ) : null}

            {onEditOnboarding ? (
              <SettingsRow
                divider={Boolean(accessToken)}
                icon="body-outline"
                onPress={onEditOnboarding}
                themeMode={themeMode}
                title="Fitness profile"
              />
            ) : null}

            {accessToken ? (
              <SettingsRow
                divider={false}
                icon="key-outline"
                onPress={() => setIsSignInMethodsOpen(true)}
                themeMode={themeMode}
                title="Sign-in methods"
              />
            ) : null}
          </SettingsSection>
        ) : null}

        <SettingsSection themeMode={themeMode} title="Preferences">
          <SettingsRow
            divider={Boolean(onThemeModeChange)}
            icon="globe-outline"
            onPress={() => setIsLanguageModalOpen(true)}
            themeMode={themeMode}
            title="Language"
            translateValue={false}
            value={selectedLanguage.nativeName}
          />

          {onThemeModeChange ? (
            <SettingsRow
              divider={false}
              icon="moon-outline"
              themeMode={themeMode}
              title="Dark mode"
              trailing={
                <Switch
                  accessibilityHint="Uses dark colors across Fitfo."
                  accessibilityLabel="Dark mode"
                  accessibilityRole="switch"
                  ios_backgroundColor={theme.colors.track}
                  onValueChange={(enabled) => {
                    onThemeModeChange(enabled ? "dark" : "light");
                  }}
                  thumbColor={
                    theme.mode === "dark" ? theme.colors.surfaceStrong : "#FFFFFF"
                  }
                  trackColor={{
                    false: theme.colors.track,
                    true:
                      theme.mode === "dark"
                        ? theme.colors.primary
                        : theme.colors.primaryBright,
                  }}
                  value={themeMode === "dark"}
                />
              }
            />
          ) : null}
        </SettingsSection>

        {onShowOnLiveLeaderboardChange ? (
          <SettingsSection themeMode={themeMode} title="Leaderboard">
            <SettingsRow
              divider={false}
              icon="radio-outline"
              themeMode={themeMode}
              title="Show on live workout board"
              value="Appear on the global live tab while you train"
              trailing={
                <Switch
                  accessibilityHint="Controls whether others can see you on the live workout leaderboard."
                  accessibilityLabel="Show on live workout board"
                  accessibilityRole="switch"
                  disabled={liveVisibilityBusy}
                  ios_backgroundColor={theme.colors.track}
                  onValueChange={(enabled) => {
                    setLiveVisibilityBusy(true);
                    void Promise.resolve(onShowOnLiveLeaderboardChange(enabled))
                      .catch(() => {
                        // Parent surfaces errors if needed.
                      })
                      .finally(() => setLiveVisibilityBusy(false));
                    posthog.capture("leaderboard_preference_changed", {
                      preference: "live_visibility",
                      enabled,
                    });
                  }}
                  thumbColor={
                    theme.mode === "dark" ? theme.colors.surfaceStrong : "#FFFFFF"
                  }
                  trackColor={{
                    false: theme.colors.track,
                    true:
                      theme.mode === "dark"
                        ? theme.colors.primary
                        : theme.colors.primaryBright,
                  }}
                  value={showOnLiveLeaderboard}
                />
              }
            />
          </SettingsSection>
        ) : null}

        <SettingsSection themeMode={themeMode} title="Notifications">
          <SettingsRow
            divider
            icon="leaf-outline"
            themeMode={themeMode}
            title="Recovery tips"
            value="Stretch, nutrition, and hydration after workouts"
            trailing={
              <Switch
                accessibilityHint="Sends reminders with recovery tips after you log a workout."
                accessibilityLabel="Recovery tips notifications"
                accessibilityRole="switch"
                ios_backgroundColor={theme.colors.track}
                onValueChange={(enabled) => {
                  setRecoveryTipsNotificationsEnabledState(enabled);
                  void setRecoveryTipsNotificationsEnabled(enabled);
                  posthog.capture("notification_preference_changed", {
                    preference: "recovery_tips",
                    enabled,
                  });
                }}
                thumbColor={
                  theme.mode === "dark" ? theme.colors.surfaceStrong : "#FFFFFF"
                }
                trackColor={{
                  false: theme.colors.track,
                  true:
                    theme.mode === "dark"
                      ? theme.colors.primary
                      : theme.colors.primaryBright,
                }}
                value={recoveryTipsNotificationsEnabled}
              />
            }
          />

          <SettingsRow
            divider={false}
            icon="notifications-outline"
            onPress={() => {
              void Linking.openSettings();
            }}
            themeMode={themeMode}
            title="System notification settings"
            value="Workout reminders and other alerts"
          />
        </SettingsSection>

        <SettingsSection themeMode={themeMode} title="Integrations">
          <AppleHealthCard embedded themeMode={themeMode} />
          <CalendarSyncCard
            embedded
            onOpenSettings={() => setIsCalendarSettingsOpen(true)}
            themeMode={themeMode}
          />

          {accessToken ? (
            <SettingsRow
              divider={false}
              icon="download-outline"
              onPress={() => setIsWorkoutImportOpen(true)}
              themeMode={themeMode}
              title="Import workouts"
              value="From Hevy, Strong, and other apps"
            />
          ) : null}
        </SettingsSection>

        <SettingsSection themeMode={themeMode} title="Support">
          <SettingsRow
            icon="chatbubbles-outline"
            onPress={handleGetHelp}
            themeMode={themeMode}
            title="Get help"
          />

          <SettingsRow
            divider={Boolean(onManageSubscription)}
            icon="mail-outline"
            onPress={handleSuggestFeatures}
            themeMode={themeMode}
            title="Suggest features"
          />

          {onManageSubscription ? (
            <SettingsRow
              divider={false}
              icon="card-outline"
              onPress={() => {
                void onManageSubscription();
              }}
              themeMode={themeMode}
              title="Manage Fitfo Pro"
            />
          ) : null}
        </SettingsSection>

        <View style={styles.settingsGroup}>
          <SettingsRow
            destructive
            divider={false}
            icon="log-out-outline"
            onPress={onLogout}
            themeMode={themeMode}
            title="Log out"
            trailing={null}
          />
        </View>

        <Pressable
          disabled={isDeletingAccount}
          onPress={handleDeletePressed}
          style={({ pressed }) => [
            styles.deleteLink,
            pressed && !isDeletingAccount ? styles.deleteLinkPressed : null,
            isDeletingAccount ? styles.deleteLinkDisabled : null,
          ]}
        >
          {isDeletingAccount ? (
            <ActivityIndicator color={theme.colors.error} size="small" />
          ) : (
            <Text style={styles.deleteLinkText}>Delete account</Text>
          )}
        </Pressable>
      </ScrollView>

      {/* Language picker modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => {
          if (!isLanguageUpdating) {
            setIsLanguageModalOpen(false);
          }
        }}
        transparent
        visible={isLanguageModalOpen}
      >
        <View style={styles.modalOuter}>
          <Pressable
            disabled={isLanguageUpdating}
            onPress={() => setIsLanguageModalOpen(false)}
            style={styles.modalBackdrop}
          />
          <View style={styles.modalRoot}>
            <View style={[styles.modalCard, styles.languageModalCard]}>
              <Text style={styles.modalTitle}>App language</Text>
              <Text style={styles.modalCaption}>
                Fitfo will keep using this language across the app.
              </Text>
              {languageChangeError ? (
                <Text style={styles.languageErrorText}>{languageChangeError}</Text>
              ) : null}
              <ScrollView
                contentContainerStyle={styles.languageModalContent}
                showsVerticalScrollIndicator={false}
                style={styles.languageModalList}
              >
                {SUPPORTED_LANGUAGES.map((option) => {
                  const active = option.code === language;
                  return (
                    <Pressable
                      accessibilityLabel={`Use ${option.englishName}`}
                      accessibilityRole="button"
                      disabled={isLanguageUpdating}
                      key={option.code}
                      onPress={() => {
                        if (option.code === language) {
                          setIsLanguageModalOpen(false);
                          return;
                        }
                        setLanguageChangeError(null);
                        setIsLanguageModalOpen(false);
                        void setLanguage(option.code).catch(() => {
                          setLanguageChangeError(
                            "Could not prepare this language. Check your connection and try again.",
                          );
                        });
                      }}
                      style={({ pressed }) => [
                        styles.languageOptionRow,
                        active ? styles.languageOptionRowActive : null,
                        pressed && !isLanguageUpdating
                          ? styles.languageOptionRowPressed
                          : null,
                      ]}
                    >
                      <View style={styles.languageOptionCopy}>
                        <Text translate={false} style={styles.languageOptionNative}>
                          {option.nativeName}
                        </Text>
                        {language === "en" ? (
                          <Text translate={false} style={styles.languageOptionEnglish}>
                            {option.englishName}
                          </Text>
                        ) : null}
                      </View>
                      <View
                        style={[
                          styles.languageOptionCheck,
                          active ? styles.languageOptionCheckActive : null,
                        ]}
                      >
                        {active ? (
                          <Ionicons color={theme.colors.surface} name="checkmark" size={14} />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {isLanguageUpdating ? (
                <View style={styles.languageLoadingRow}>
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                  <Text style={styles.languageLoadingText}>
                    Preparing your language...
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>

      <DeleteAccountConfirmModal
        visible={isDeleteModalOpen}
        isDeleting={isDeletingAccount}
        themeMode={themeMode}
        onCancel={() => setIsDeleteModalOpen(false)}
        onConfirm={() => {
          void onDeleteAccount().then((deleted) => {
            if (!deleted) {
              setIsDeleteModalOpen(false);
            }
          });
        }}
      />

      {onUpdateUsername ? (
        <UsernameEditModal
          currentUsername={profile.username}
          onClose={() => setIsUsernameModalOpen(false)}
          onSave={onUpdateUsername}
          themeMode={themeMode}
          usernameChangedAt={usernameChangedAt}
          visible={isUsernameModalOpen}
        />
      ) : null}

      {accessToken ? (
        <SignInMethodsModal
          accessToken={accessToken}
          onClose={() => setIsSignInMethodsOpen(false)}
          onProfileUpdated={onProfileUpdated}
          themeMode={themeMode}
          visible={isSignInMethodsOpen}
        />
      ) : null}

      {accessToken ? (
        <WorkoutImportModal
          accessToken={accessToken}
          onClose={() => setIsWorkoutImportOpen(false)}
          onImported={() => onWorkoutsImported?.()}
          themeMode={themeMode}
          visible={isWorkoutImportOpen}
        />
      ) : null}
    </>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 8,
      gap: 20,
    },
    header: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    backButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: -8,
    },
    headerTitle: {
      flex: 1,
      textAlign: "center",
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    headerSpacer: {
      width: 44,
    },
    settingsGroup: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 14,
      borderWidth: 1,
      overflow: "hidden",
    },
    deleteLink: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 40,
      paddingVertical: 8,
    },
    deleteLinkPressed: {
      opacity: 0.7,
    },
    deleteLinkDisabled: {
      opacity: 0.5,
    },
    deleteLinkText: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "600",
    },
    modalOuter: {
      flex: 1,
    },
    modalRoot: {
      flex: 1,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    modalBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    modalCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    modalCaption: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      lineHeight: 20,
      marginTop: -6,
    },
    languageModalCard: {
      maxHeight: "82%",
      paddingBottom: 18,
    },
    languageModalList: {
      marginHorizontal: -4,
    },
    languageModalContent: {
      gap: 10,
      paddingHorizontal: 4,
      paddingBottom: 4,
    },
    languageOptionRow: {
      minHeight: 62,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    languageOptionRowActive: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
    },
    languageOptionRowPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.99 }],
    },
    languageOptionCopy: {
      flex: 1,
      gap: 2,
    },
    languageOptionNative: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
      lineHeight: 21,
    },
    languageOptionEnglish: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 12,
      fontWeight: "500",
      lineHeight: 17,
    },
    languageOptionCheck: {
      width: 26,
      height: 26,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: theme.colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    languageOptionCheckActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.primary,
    },
    languageLoadingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingTop: 14,
    },
    languageLoadingText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "600",
    },
    languageErrorText: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 8,
    },
  });
