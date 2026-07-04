import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ApiError, checkUsernameAvailability } from "../../lib/api";
import { getTheme, type ThemeMode } from "../../theme";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
const USERNAME_DEBOUNCE_MS = 350;
const USERNAME_COOLDOWN_DAYS = 7;

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}

export function UsernameEditModal({
  currentUsername,
  onClose,
  onSave,
  themeMode = "dark",
  usernameChangedAt = null,
  visible,
}: {
  currentUsername: string | null | undefined;
  onClose: () => void;
  onSave: (username: string) => Promise<void>;
  themeMode?: ThemeMode;
  usernameChangedAt?: string | null;
  visible: boolean;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [draftUsername, setDraftUsername] = useState(currentUsername ?? "");
  const [usernameAvailability, setUsernameAvailability] = useState<
    "idle" | "checking" | "available" | "taken" | "error"
  >("idle");
  const [isSavingUsername, setIsSavingUsername] = useState(false);
  const usernameDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      setDraftUsername(currentUsername ?? "");
      setUsernameAvailability("idle");
    }
  }, [currentUsername, visible]);

  const cooldownDaysLeft = useMemo(() => {
    if (!usernameChangedAt) return 0;
    const ms =
      USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000 -
      (Date.now() - new Date(usernameChangedAt).getTime());
    return ms > 0 ? Math.ceil(ms / (24 * 60 * 60 * 1000)) : 0;
  }, [usernameChangedAt]);
  const isUsernameCooledDown = cooldownDaysLeft > 0;
  const usernameCooldownLabel =
    cooldownDaysLeft === 1 ? "1 day" : `${cooldownDaysLeft} days`;
  const usernameCooldownMessage = `You can change your username in ${usernameCooldownLabel}.`;

  const cleanDraftUsername = draftUsername.trim().toLowerCase();
  const isUsernameFormatValid = USERNAME_RE.test(cleanDraftUsername);
  const usernameIsUnchanged =
    cleanDraftUsername === (currentUsername ?? "").toLowerCase();
  const canSaveUsername =
    isUsernameFormatValid &&
    !usernameIsUnchanged &&
    usernameAvailability === "available" &&
    !isUsernameCooledDown;

  useEffect(() => {
    if (usernameDebounceRef.current) {
      clearTimeout(usernameDebounceRef.current);
    }
    if (!visible || !isUsernameFormatValid || usernameIsUnchanged) {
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
  }, [cleanDraftUsername, isUsernameFormatValid, usernameIsUnchanged, visible]);

  const handleSaveUsername = async () => {
    if (!canSaveUsername || isSavingUsername) return;
    setIsSavingUsername(true);
    try {
      await onSave(cleanDraftUsername);
      onClose();
    } catch (error) {
      Alert.alert("Could not update username", errorMessage(error));
    } finally {
      setIsSavingUsername(false);
    }
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={() => {
        if (!isSavingUsername) onClose();
      }}
      transparent
      visible={visible}
    >
      <View style={styles.modalOuter}>
        <Pressable
          disabled={isSavingUsername}
          onPress={onClose}
          style={styles.modalBackdrop}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalRoot}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Your username</Text>
            {isUsernameCooledDown ? (
              <Text style={styles.cooldownNotice}>{usernameCooldownMessage}</Text>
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
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                maxLength={20}
                onChangeText={(value) =>
                  setDraftUsername(value.toLowerCase().replace(/[^a-z0-9_]/g, ""))
                }
                placeholder="fitfo_lifter"
                placeholderTextColor={theme.colors.textMuted}
                selectionColor={theme.colors.primary}
                style={styles.usernameInput}
                translatePlaceholder={false}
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
                3-20 chars, letters, numbers, underscores. Must start and end with a letter or
                number.
              </Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                disabled={isSavingUsername}
                hitSlop={8}
                onPress={onClose}
                style={styles.modalButtonGhost}
              >
                <Text style={styles.modalButtonGhostText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={isSavingUsername || !canSaveUsername}
                hitSlop={8}
                onPress={() => {
                  void handleSaveUsername();
                }}
                style={[
                  styles.modalButtonPrimary,
                  !canSaveUsername || isSavingUsername
                    ? styles.modalButtonPrimaryDisabled
                    : null,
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
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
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
      minHeight: 52,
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
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textMuted,
    },
    usernameInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 18,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      paddingVertical: 0,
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
}
