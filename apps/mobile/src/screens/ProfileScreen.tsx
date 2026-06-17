import {
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { ApiError, checkUsernameAvailability } from "../lib/api";
import { openFeatureSuggestion } from "../lib/featureSuggestion";
import { openHelpEmail } from "../lib/helpEmail";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { ProfileAvatarCircle } from "../components/ProfileAvatarCircle";
import { getTheme, type ThemeMode } from "../theme";
import type { UserProfile } from "../types";
import {
  SUPPORTED_LANGUAGES,
  useLocalization,
} from "../lib/localization";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
const USERNAME_DEBOUNCE_MS = 350;
const USERNAME_COOLDOWN_DAYS = 7;
const GENERIC_NAME_PATTERNS = ["fitfo user", "apple user", "icloud user"];

function isGenericAppleName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return GENERIC_NAME_PATTERNS.some((p) => lower.includes(p));
}

interface ProfileScreenProps {
  onClose?: () => void;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
  onManageSubscription?: () => Promise<boolean>;
  /** When set, the Settings dark-mode toggle persists via App and updates the shell. */
  onThemeModeChange?: (mode: ThemeMode) => void;
  onUpdateFullName: (fullName: string) => Promise<void>;
  onUpdateUsername?: (username: string) => Promise<void>;
  /** Opens signed-in fitness profile editing for onboarding-derived details. */
  onEditOnboarding?: () => void;
  /** ISO timestamp of the last successful username change, for the 7-day cooldown. */
  usernameChangedAt?: string | null;
  /** Opens photo options (library / camera / remove). Optional so older shells keep working during rollout. */
  onManageProfilePhoto?: () => void;
  /** True while uploading or deleting the profile photo. */
  isProfilePhotoBusy?: boolean;
  isDeletingAccount?: boolean;
  profile: UserProfile;
  themeMode?: ThemeMode;
}

export function ProfileScreen({
  onClose,
  onLogout,
  onDeleteAccount,
  onManageSubscription,
  onThemeModeChange,
  onUpdateFullName,
  onUpdateUsername,
  usernameChangedAt,
  onEditOnboarding,
  onManageProfilePhoto,
  isProfilePhotoBusy = false,
  isDeletingAccount = false,
  profile,
  themeMode = "dark",
}: ProfileScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const posthog = usePostHog();
  const { language, setLanguage } = useLocalization();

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
  // users from accidentally wiping their account. First Alert explains the
  // consequences; second Alert is the "really really?" confirm.
  const handleDeletePressed = () => {
    if (isDeletingAccount) {
      return;
    }
    Alert.alert(
      "Delete your account?",
      "This permanently removes your profile, saved workouts, schedule, completed sessions, and all body-weight history. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Continue",
          style: "destructive",
          onPress: () => {
            Alert.alert(
              "Are you sure?",
              "Once you confirm, all of your Fitfo data will be deleted and you'll be signed out. For Sign in with Apple, Fitfo will also be unlinked from your Apple ID.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete Account",
                  style: "destructive",
                  onPress: () => {
                    void onDeleteAccount();
                  },
                },
              ],
            );
          },
        },
      ],
    );
  };

  function errorMessage(error: unknown): string {
    if (error instanceof ApiError) {
      return error.message;
    }
    if (error instanceof Error) {
      return error.message;
    }
    return "Something went wrong. Try again.";
  }

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  // Username modal state
  const [isUsernameModalOpen, setIsUsernameModalOpen] = useState(false);
  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
  const [draftUsername, setDraftUsername] = useState(profile.username ?? "");
  const [usernameAvailability, setUsernameAvailability] = useState<
    "idle" | "checking" | "available" | "taken" | "error"
  >("idle");
  const [isSavingUsername, setIsSavingUsername] = useState(false);
  const usernameDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isUsernameModalOpen) {
      setDraftUsername(profile.username ?? "");
      setUsernameAvailability("idle");
    }
  }, [isUsernameModalOpen, profile.username]);

  // Cooldown: username can only be changed once every 7 days
  const cooldownDaysLeft = useMemo(() => {
    if (!usernameChangedAt) return 0;
    const ms = USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000 - (Date.now() - new Date(usernameChangedAt).getTime());
    return ms > 0 ? Math.ceil(ms / (24 * 60 * 60 * 1000)) : 0;
  }, [usernameChangedAt]);
  const isUsernameCooledDown = cooldownDaysLeft > 0;
  const usernameCooldownLabel =
    cooldownDaysLeft === 1 ? "1 day" : `${cooldownDaysLeft} days`;
  const usernameCooldownMessage = `You can change your username in ${usernameCooldownLabel}.`;

  const cleanDraftUsername = draftUsername.trim().toLowerCase();
  const isUsernameFormatValid = USERNAME_RE.test(cleanDraftUsername);
  const usernameIsUnchanged = cleanDraftUsername === (profile.username ?? "").toLowerCase();
  const canSaveUsername =
    isUsernameFormatValid &&
    !usernameIsUnchanged &&
    usernameAvailability === "available" &&
    !isUsernameCooledDown;

  useEffect(() => {
    if (usernameDebounceRef.current) {
      clearTimeout(usernameDebounceRef.current);
    }
    if (!isUsernameFormatValid || usernameIsUnchanged) {
      setUsernameAvailability("idle");
      return;
    }
    setUsernameAvailability("checking");
    usernameDebounceRef.current = setTimeout(async () => {
      try {
        const res = await checkUsernameAvailability(cleanDraftUsername);
        setUsernameAvailability(res.available ? "available" : "taken");
      } catch {
        setUsernameAvailability("error");
      }
    }, USERNAME_DEBOUNCE_MS);
    return () => {
      if (usernameDebounceRef.current) clearTimeout(usernameDebounceRef.current);
    };
  }, [cleanDraftUsername, isUsernameFormatValid, usernameIsUnchanged]);

  const handleSaveUsername = async () => {
    if (!canSaveUsername || isSavingUsername || !onUpdateUsername) return;
    setIsSavingUsername(true);
    try {
      await onUpdateUsername(cleanDraftUsername);
      setIsUsernameModalOpen(false);
    } catch (error) {
      Alert.alert("Could not update username", errorMessage(error));
    } finally {
      setIsSavingUsername(false);
    }
  };

  const hasGenericName = isGenericAppleName(profile.full_name);
  const displayName = hasGenericName && profile.username
    ? `@${profile.username}`
    : profile.full_name;
  const selectedLanguage =
    SUPPORTED_LANGUAGES.find((option) => option.code === language) ??
    SUPPORTED_LANGUAGES[0];

  const initials = profile.full_name
    .split(" ")
    .map((part) => part[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: tabBarScrollPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
      <View style={styles.header}>
        {onClose ? (
          <Pressable onPress={onClose} style={styles.backButton} hitSlop={10}>
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
            <Text style={styles.backButtonText}>Back</Text>
          </Pressable>
        ) : (
          <View style={styles.titleBlock}>
            <Text style={styles.eyebrow}>YOUR ACCOUNT</Text>
            <Text style={styles.title}>Profile</Text>
          </View>
        )}
      </View>

      <View style={styles.profileHero}>
          <View style={styles.profileIdentity}>
            <View style={styles.avatarRing}>
              <Pressable
                accessibilityHint={
                  onManageProfilePhoto
                    ? "Choose a photo from your library or camera."
                    : undefined
                }
                accessibilityLabel="Profile photo"
                accessibilityRole={onManageProfilePhoto ? "button" : "image"}
                disabled={isProfilePhotoBusy || !onManageProfilePhoto}
                hitSlop={8}
                onPress={onManageProfilePhoto}
                style={({ pressed }) => [
                  styles.avatar,
                  pressed && onManageProfilePhoto ? styles.avatarPressed : null,
                  isProfilePhotoBusy ? styles.avatarMuted : null,
                ]}
              >
                <ProfileAvatarCircle
                  diameter={62}
                  fallbackInitials={initials || "F"}
                  initialsBackgroundColor={theme.colors.surface}
                  initialsColor={theme.colors.primary}
                  revision={profile.updated_at}
                  uri={profile.avatar_url}
                />
                {isProfilePhotoBusy ? (
                  <View style={styles.avatarBusyOverlay}>
                    <ActivityIndicator color={theme.colors.surface} />
                  </View>
                ) : null}
              </Pressable>
            </View>

            <View style={styles.profileCopy}>
              <View style={styles.nameRow}>
                <Text style={styles.profileName} numberOfLines={2}>
                  {displayName}
                </Text>
              </View>
              {/* Username row — show @handle, or prompt to set one */}
              {onUpdateUsername ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setIsUsernameModalOpen(true)}
                  style={styles.usernameRow}
                >
                  <Text style={[
                    styles.usernameHandle,
                    !profile.username && styles.usernameHandlePlaceholder,
                  ]}>
                    {profile.username ? `@${profile.username}` : "Set username"}
                  </Text>
                  <Ionicons
                    color={isUsernameCooledDown ? theme.colors.textMuted : theme.colors.primary}
                    name={isUsernameCooledDown ? "lock-closed-outline" : "pencil"}
                    size={13}
                  />
                </Pressable>
              ) : profile.username ? (
                <Text style={styles.usernameHandle}>@{profile.username}</Text>
              ) : null}
              {isUsernameCooledDown ? (
                <Text style={styles.usernameCooldownInline}>
                  Change in {usernameCooldownLabel}
                </Text>
              ) : null}
              <Text style={styles.profilePhone}>{profile.phone ?? ""}</Text>
            </View>
          </View>
      </View>

      <Pressable
        accessibilityHint="Opens your email app to contact the Fitfo team"
        accessibilityRole="button"
        onPress={handleGetHelp}
        style={({ pressed }) => [
          styles.helpCard,
          pressed ? styles.helpCardPressed : null,
        ]}
      >
        <View style={styles.helpIconWrap}>
          <Ionicons color={theme.colors.surface} name="chatbubbles" size={18} />
        </View>
        <View style={styles.helpCopy}>
          <Text style={styles.helpEyebrow}>WE&apos;RE HERE FOR YOU</Text>
          <Text style={styles.helpTitle}>Need help?</Text>
          <Text style={styles.helpBody}>
            Questions, bugs, or feedback? Email us anytime. A real person on
            the Fitfo team will reply.
          </Text>
        </View>
        <View style={styles.helpCta}>
          <Text style={styles.helpCtaText}>Email us</Text>
          <Ionicons color={theme.colors.surface} name="arrow-forward" size={14} />
        </View>
      </Pressable>

      <View style={styles.infoList}>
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
                View, restore, cancel, or update your Apple subscription.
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
              <Ionicons
                color={theme.colors.error}
                name="trash-outline"
                size={18}
              />
              <Text style={styles.deleteText}>Delete Account</Text>
            </>
          )}
        </Pressable>
        <Text style={styles.dangerBody}>
          Permanently remove your profile, saved workouts, schedule, and
          history. This cannot be undone.
        </Text>
      </View>
    </ScrollView>

      {/* Username edit modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => { if (!isSavingUsername) setIsUsernameModalOpen(false); }}
        transparent
        visible={isUsernameModalOpen}
      >
        <View style={styles.modalOuter}>
          <Pressable
            disabled={isSavingUsername}
            onPress={() => setIsUsernameModalOpen(false)}
            style={styles.modalBackdrop}
          />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalRoot}
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Your username</Text>
              {isUsernameCooledDown ? (
                <Text style={styles.cooldownNotice}>
                  {usernameCooldownMessage}
                </Text>
              ) : (
                <Text style={styles.modalCaption}>
                  Usernames must be unique. You can change yours once every 7 days.
                </Text>
              )}
              <View style={styles.usernameInputShell}>
                <Text style={styles.usernameAt}>@</Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  editable={!isSavingUsername && !isUsernameCooledDown}
                  maxLength={20}
                  onChangeText={(v) => setDraftUsername(v.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                  placeholder="your_handle"
                  placeholderTextColor={theme.colors.textMuted}
                  selectionColor={theme.colors.primary}
                  style={styles.usernameInput}
                  value={draftUsername}
                />
                {usernameAvailability === "checking" ? (
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                ) : usernameAvailability === "available" ? (
                  <Ionicons color={theme.colors.success} name="checkmark-circle" size={20} />
                ) : usernameAvailability === "taken" ? (
                  <Ionicons color={theme.colors.error} name="close-circle" size={20} />
                ) : null}
              </View>
              {usernameAvailability === "taken" ? (
                <Text style={styles.usernameHintError}>That username is already taken.</Text>
              ) : usernameAvailability === "available" ? (
                <Text style={styles.usernameHintOk}>@{cleanDraftUsername} is available!</Text>
              ) : !isUsernameFormatValid && draftUsername.length > 0 ? (
                <Text style={styles.usernameHintError}>
                  3–20 chars, letters, numbers, underscores. Must start and end with a letter or number.
                </Text>
              ) : null}
              <View style={styles.modalActions}>
                <Pressable
                  disabled={isSavingUsername}
                  hitSlop={8}
                  onPress={() => setIsUsernameModalOpen(false)}
                  style={styles.modalButtonGhost}
                >
                  <Text style={styles.modalButtonGhostText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={isSavingUsername || !canSaveUsername}
                  hitSlop={8}
                  onPress={() => { void handleSaveUsername(); }}
                  style={[
                    styles.modalButtonPrimary,
                    (!canSaveUsername || isSavingUsername) ? styles.modalButtonPrimaryDisabled : null,
                    isUsernameCooledDown ? styles.modalButtonCooldown : null,
                  ]}
                >
                  {isSavingUsername ? (
                    <ActivityIndicator color={theme.colors.surface} size="small" />
                  ) : (
                    <Text
                      style={[
                        styles.modalButtonPrimaryText,
                        isUsernameCooledDown ? styles.modalButtonCooldownText : null,
                      ]}
                    >
                      {isUsernameCooledDown ? `Wait ${usernameCooldownLabel}` : "Save"}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal
        animationType="fade"
        onRequestClose={() => setIsLanguageModalOpen(false)}
        transparent
        visible={isLanguageModalOpen}
      >
        <View style={styles.modalOuter}>
          <Pressable
            onPress={() => setIsLanguageModalOpen(false)}
            style={styles.modalBackdrop}
          />
          <View style={styles.modalRoot}>
            <View style={[styles.modalCard, styles.languageModalCard]}>
              <Text style={styles.modalTitle}>App language</Text>
              <Text style={styles.modalCaption}>
                Fitfo will keep using this language across the app.
              </Text>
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
                      key={option.code}
                      onPress={() => {
                        void setLanguage(option.code);
                        setIsLanguageModalOpen(false);
                      }}
                      style={({ pressed }) => [
                        styles.languageOptionRow,
                        active ? styles.languageOptionRowActive : null,
                        pressed ? styles.languageOptionRowPressed : null,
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
            </View>
          </View>
        </View>
      </Modal>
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
      paddingTop: 24,
      gap: 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 2,
      marginTop: 4,
      marginBottom: 4,
    },
    backButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 6,
      paddingRight: 10,
      marginLeft: -4,
    },
    backButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    titleBlock: {
      gap: 2,
      flex: 1,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 40,
      lineHeight: 44,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.6,
    },
    brandBadge: {
      width: 42,
      height: 42,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    brandBadgeText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    profileHero: {
      borderRadius: 26,
      backgroundColor: theme.colors.surface,
      paddingTop: 20,
      paddingBottom: 18,
      paddingHorizontal: 16,
      gap: 16,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    profileIdentity: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    avatarRing: {
      width: 72,
      height: 72,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    avatar: {
      width: 62,
      height: 62,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      overflow: "hidden",
    },
    avatarPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.98 }],
    },
    avatarMuted: {
      opacity: 0.82,
    },
    avatarBusyOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.38)",
      borderRadius: 999,
    },
    profileNamePress: {
      flex: 1,
    },
    profileCopy: {
      flex: 1,
      gap: 2,
    },
    nameRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    profileHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    profileName: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 22,
      lineHeight: 26,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    profilePhone: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    usernameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      alignSelf: "flex-start",
    },
    usernameHandle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    usernameHandlePlaceholder: {
      color: theme.colors.primary,
    },
    usernameCooldownInline: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    cooldownNotice: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 4,
    },
    usernameInputShell: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginBottom: 6,
    },
    usernameAt: {
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textMuted,
    },
    usernameInput: {
      flex: 1,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      padding: 0,
    },
    usernameHintOk: {
      fontSize: 12,
      color: theme.colors.success,
      fontFamily: "Satoshi-Medium",
      marginBottom: 4,
    },
    usernameHintError: {
      fontSize: 12,
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      marginBottom: 4,
    },
    profileBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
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
      backgroundColor: theme.mode === "dark" ? "rgba(255, 105, 60, 0.08)" : theme.colors.errorSoft,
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
    modalInput: {
      marginTop: 4,
      minHeight: 52,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 16,
      paddingVertical: 14,
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    modalActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 10,
      marginTop: 6,
    },
    modalButtonGhost: {
      minHeight: 48,
      paddingHorizontal: 18,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    modalButtonGhostPressed: {
      opacity: 0.72,
    },
    modalButtonGhostText: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    modalButtonPrimary: {
      minHeight: 48,
      minWidth: 100,
      paddingHorizontal: 20,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    modalButtonPrimaryDisabled: {
      opacity: 0.45,
    },
    modalButtonCooldown: {
      backgroundColor: theme.colors.surfaceMuted,
      shadowOpacity: 0,
      elevation: 0,
      opacity: 1,
    },
    modalButtonPrimaryPressed: {
      opacity: 0.92,
    },
    modalButtonPrimaryText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    modalButtonCooldownText: {
      color: theme.colors.textMuted,
    },
  });
