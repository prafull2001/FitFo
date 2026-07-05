import { useState } from "react";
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

import { DeleteAccountConfirmModal } from "../components/DeleteAccountConfirmModal";
import { SignInMethodsModal } from "../components/SignInMethodsModal";
import { UsernameEditModal } from "../components/profile/UsernameEditModal";

import { openFeatureSuggestion } from "../lib/featureSuggestion";
import { openHelpEmail } from "../lib/helpEmail";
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
}: SettingsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const posthog = usePostHog();
  const { isLanguageUpdating, language, setLanguage } = useLocalization();

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isUsernameModalOpen, setIsUsernameModalOpen] = useState(false);
  const [isSignInMethodsOpen, setIsSignInMethodsOpen] = useState(false);
  const [languageChangeError, setLanguageChangeError] = useState<string | null>(
    null,
  );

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

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingBottom: tabBarScrollPad }]}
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

        <Pressable
          accessibilityHint="Opens your email app to contact the Fitfo team"
          accessibilityRole="button"
          onPress={handleGetHelp}
          style={({ pressed }) => [styles.helpCard, pressed ? styles.helpCardPressed : null]}
        >
          <View style={styles.helpIconWrap}>
            <Ionicons color={theme.colors.surface} name="chatbubbles" size={18} />
          </View>
          <View style={styles.helpCopy}>
            <Text style={styles.helpEyebrow}>WE&apos;RE HERE FOR YOU</Text>
            <Text style={styles.helpTitle}>Need help?</Text>
            <Text style={styles.helpBody}>
              Questions, bugs, or feedback? Email us anytime. A real person on the
              Fitfo team will reply.
            </Text>
          </View>
          <View style={styles.helpCtaRow}>
            <View style={styles.helpCta}>
              <Text style={styles.helpCtaText}>Email us</Text>
              <Ionicons color={theme.colors.surface} name="arrow-forward" size={14} />
            </View>
            <Pressable
              accessibilityHint="Opens the exercise suggestion form on fitfo.app"
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => {
                posthog.capture("exercise_suggestion_opened");
                void Linking.openURL("https://fitfo.app/exercise-suggestions");
              }}
              style={({ pressed }) => [
                styles.helpSecondaryCta,
                pressed ? styles.helpSecondaryCtaPressed : null,
              ]}
            >
              <Text style={styles.helpSecondaryCtaText}>Suggest a exercise</Text>
            </Pressable>
          </View>
        </Pressable>

        <View style={styles.infoList}>
          {onUpdateUsername ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setIsUsernameModalOpen(true)}
              style={styles.infoCard}
            >
              <View style={styles.infoIcon}>
                <Ionicons color={theme.colors.primary} name="at-outline" size={18} />
              </View>
              <View style={styles.infoCopy}>
                <Text style={styles.infoTitle}>Username</Text>
                <Text translate={false} style={styles.infoBody}>
                  {profile.username ? `@${profile.username}` : "Set your username"}
                </Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
            </Pressable>
          ) : null}

          {onThemeModeChange ? (
            <View style={styles.infoCard}>
              <View style={styles.infoIcon}>
                <Ionicons color={theme.colors.primary} name="moon-outline" size={18} />
              </View>
              <View style={styles.infoCopy}>
                <Text style={styles.infoTitle}>Dark mode</Text>
                <Text style={styles.infoBody}>
                  Easier on the eyes in low light. Turn off anytime for the bright canvas.
                </Text>
              </View>
              <Switch
                accessibilityHint="Uses dark colors across Fitfo."
                accessibilityLabel="Dark mode"
                accessibilityRole="switch"
                ios_backgroundColor={theme.colors.track}
                onValueChange={(enabled) => {
                  onThemeModeChange(enabled ? "dark" : "light");
                }}
                thumbColor={theme.mode === "dark" ? theme.colors.surfaceStrong : "#FFFFFF"}
                trackColor={{
                  false: theme.colors.track,
                  true:
                    theme.mode === "dark"
                      ? theme.colors.primary
                      : theme.colors.primaryBright,
                }}
                value={themeMode === "dark"}
              />
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            onPress={() => setIsLanguageModalOpen(true)}
            style={styles.infoCard}
          >
            <View style={styles.infoIcon}>
              <Ionicons color={theme.colors.primary} name="globe-outline" size={18} />
            </View>
            <View style={styles.infoCopy}>
              <Text style={styles.infoTitle}>Language</Text>
              <Text translate={false} style={styles.infoBody}>
                {selectedLanguage.nativeName}
              </Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </Pressable>

          {accessToken ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setIsSignInMethodsOpen(true)}
              style={styles.infoCard}
            >
              <View style={styles.infoIcon}>
                <Ionicons color={theme.colors.primary} name="key-outline" size={18} />
              </View>
              <View style={styles.infoCopy}>
                <Text style={styles.infoTitle}>Sign-in methods</Text>
                <Text style={styles.infoBody}>
                  Link your phone number, Apple, or Google to this account.
                </Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
            </Pressable>
          ) : null}

          {onEditOnboarding ? (
            <Pressable onPress={onEditOnboarding} style={styles.infoCard}>
              <View style={styles.infoIcon}>
                <Ionicons color={theme.colors.primary} name="body-outline" size={18} />
              </View>
              <View style={styles.infoCopy}>
                <Text style={styles.infoTitle}>Fitness profile</Text>
                <Text style={styles.infoBody}>
                  Update your birthday, height, weight, goals, and training days.
                </Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
            </Pressable>
          ) : null}

          <Pressable onPress={handleSuggestFeatures} style={styles.infoCard}>
            <View style={styles.infoIcon}>
              <Ionicons color={theme.colors.primary} name="mail-outline" size={18} />
            </View>
            <View style={styles.infoCopy}>
              <Text style={styles.infoTitle}>Suggest features</Text>
              <Text style={styles.infoBody}>
                Tell us what would make Fitfo feel more useful for your training.
              </Text>
            </View>
            <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
          </Pressable>

          {onManageSubscription ? (
            <Pressable
              onPress={() => {
                void onManageSubscription();
              }}
              style={styles.infoCard}
            >
              <View style={styles.infoIcon}>
                <Ionicons color={theme.colors.primary} name="card-outline" size={18} />
              </View>
              <View style={styles.infoCopy}>
                <Text style={styles.infoTitle}>Manage Fitfo Pro</Text>
                <Text style={styles.infoBody}>
                  Update your plan, apply a creator code, or cancel.
                </Text>
              </View>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
            </Pressable>
          ) : null}
        </View>

        <Pressable onPress={onLogout} style={styles.logoutButton}>
          <Ionicons color={theme.colors.error} name="log-out-outline" size={18} />
          <Text style={styles.logoutText}>Log Out</Text>
        </Pressable>

        <View style={styles.dangerZone}>
          <Text style={styles.dangerEyebrow}>Danger Zone</Text>
          <Pressable
            disabled={isDeletingAccount}
            onPress={handleDeletePressed}
            style={[
              styles.deleteButton,
              isDeletingAccount ? styles.deleteButtonDisabled : null,
            ]}
          >
            {isDeletingAccount ? (
              <>
                <ActivityIndicator color={theme.colors.error} size="small" />
                <Text style={styles.deleteText}>Deleting…</Text>
              </>
            ) : (
              <>
                <Ionicons color={theme.colors.error} name="trash-outline" size={18} />
                <Text style={styles.deleteText}>Delete Account</Text>
              </>
            )}
          </Pressable>
          <Text style={styles.dangerBody}>
            Permanently remove your profile, saved workouts, schedule, and history.
            This cannot be undone.
          </Text>
        </View>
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
      gap: 16,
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
    helpCard: {
      borderRadius: 18,
      padding: 14,
      gap: 10,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.08)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 130, 56, 0.55)"
          : "rgba(71, 88, 240, 0.28)",
      ...theme.shadows.primary,
    },
    helpCardPressed: {
      opacity: 0.94,
      transform: [{ scale: 0.985 }],
    },
    helpIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    helpCopy: {
      gap: 4,
    },
    helpEyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
    },
    helpTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    helpBody: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 13,
      lineHeight: 18,
    },
    helpCta: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    helpCtaText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.1,
    },
    helpCtaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    helpSecondaryCta: {
      alignSelf: "flex-start",
      minHeight: 32,
      justifyContent: "center",
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(20, 32, 85, 0.06)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(20, 32, 85, 0.12)",
    },
    helpSecondaryCtaPressed: {
      opacity: 0.7,
    },
    helpSecondaryCtaText: {
      color: theme.colors.textSecondary,
      fontSize: 12.5,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    infoList: {
      gap: 12,
    },
    infoCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      paddingVertical: 16,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    infoIcon: {
      width: 40,
      height: 40,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    infoCopy: {
      flex: 1,
      gap: 4,
    },
    infoTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    infoBody: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 13,
      lineHeight: 19,
    },
    logoutButton: {
      marginTop: 4,
      minHeight: 58,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: theme.colors.error,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 105, 60, 0.08)" : theme.colors.errorSoft,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    logoutText: {
      color: theme.colors.error,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.3,
    },
    dangerZone: {
      marginTop: 16,
      gap: 10,
    },
    dangerEyebrow: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.6,
      textTransform: "uppercase",
      paddingHorizontal: 4,
    },
    deleteButton: {
      minHeight: 54,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.error,
      backgroundColor: "transparent",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    deleteButtonDisabled: {
      opacity: 0.55,
    },
    deleteText: {
      color: theme.colors.error,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    dangerBody: {
      color: theme.colors.textMuted,
      fontFamily: "satoshi",
      fontSize: 12,
      lineHeight: 17,
      paddingHorizontal: 4,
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
