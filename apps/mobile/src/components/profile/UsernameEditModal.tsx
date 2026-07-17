import { useEffect, useMemo, useRef, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ApiError, checkUsernameAvailability } from "../../lib/api";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
const USERNAME_DEBOUNCE_MS = 350;
const USERNAME_COOLDOWN_DAYS = 7;
const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}

function usernameHintText(
  draftUsername: string,
  cleanDraftUsername: string,
  isUsernameFormatValid: boolean,
  usernameAvailability: "idle" | "checking" | "available" | "taken" | "error",
): string | null {
  if (usernameAvailability === "checking") {
    return "Checking availability…";
  }
  if (usernameAvailability === "taken") {
    return "Already taken";
  }
  if (usernameAvailability === "available") {
    return "Available";
  }
  if (usernameAvailability === "error") {
    return "Couldn't verify right now";
  }
  if (!isUsernameFormatValid && draftUsername.length > 0) {
    return "3–20 characters, letters, numbers, underscores";
  }
  if (cleanDraftUsername.length > 0) {
    return null;
  }
  return null;
}

export function UsernameEditModal({
  caption,
  currentUsername,
  onClose,
  onSave,
  themeMode = "dark",
  usernameChangedAt = null,
  visible,
}: {
  /** Overrides the default “Unique · change once every 7 days” helper. */
  caption?: string | null;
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
  const usernameCooldownMessage = `Available again in ${usernameCooldownLabel}`;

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
    let cancelled = false;
    usernameDebounceRef.current = setTimeout(async () => {
      try {
        const res = await checkUsernameAvailability(cleanDraftUsername);
        if (cancelled) return;
        setUsernameAvailability(res.available ? "available" : "taken");
      } catch {
        if (cancelled) return;
        setUsernameAvailability("error");
      }
    }, USERNAME_DEBOUNCE_MS);
    return () => {
      cancelled = true;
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

  const hintText = usernameHintText(
    draftUsername,
    cleanDraftUsername,
    isUsernameFormatValid,
    usernameAvailability,
  );
  const hintIsPositive = usernameAvailability === "available";
  const hintIsNegative =
    usernameAvailability === "taken" ||
    usernameAvailability === "error" ||
    (!isUsernameFormatValid && draftUsername.length > 0);

  return (
    <FitFoModal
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
            <View style={styles.modalHeader}>
              <Text style={styles.modalEyebrow}>Profile</Text>
              <Text style={styles.modalTitle}>Username</Text>
              <Text style={styles.modalCaption}>
                {isUsernameCooledDown
                  ? usernameCooldownMessage
                  : caption?.trim() || "Unique · change once every 7 days"}
              </Text>
            </View>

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
                placeholder="username"
                placeholderTextColor={
                  theme.mode === "dark" ? "rgba(255, 248, 245, 0.22)" : "rgba(22, 40, 103, 0.28)"
                }
                selectionColor={theme.colors.primary}
                style={styles.usernameInput}
                translatePlaceholder={false}
                value={draftUsername}
              />
              {usernameAvailability === "checking" ? (
                <ActivityIndicator color={theme.colors.textMuted} size="small" />
              ) : usernameAvailability === "available" ? (
                <Ionicons color={theme.colors.success} name="checkmark" size={18} />
              ) : usernameAvailability === "taken" ? (
                <Ionicons color={theme.colors.error} name="close" size={18} />
              ) : null}
            </View>

            {hintText ? (
              <Text
                style={[
                  styles.usernameHint,
                  hintIsPositive ? styles.usernameHintOk : null,
                  hintIsNegative ? styles.usernameHintError : null,
                ]}
              >
                {hintText}
              </Text>
            ) : (
              <View style={styles.usernameHintSpacer} />
            )}

            <View style={styles.modalActions}>
              <Pressable
                disabled={isSavingUsername || !canSaveUsername}
                onPress={() => {
                  void handleSaveUsername();
                }}
                style={({ pressed }) => [
                  styles.modalButtonPrimary,
                  !canSaveUsername || isSavingUsername
                    ? styles.modalButtonPrimaryDisabled
                    : null,
                  isUsernameCooledDown ? styles.modalButtonCooldown : null,
                  pressed && canSaveUsername && !isSavingUsername
                    ? styles.modalButtonPressed
                    : null,
                ]}
              >
                {isSavingUsername ? (
                  <ActivityIndicator
                    color={theme.mode === "dark" ? "#150803" : "#FFFFFF"}
                    size="small"
                  />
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

              <Pressable
                disabled={isSavingUsername}
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.modalButtonGhost,
                  pressed ? styles.modalButtonGhostPressed : null,
                ]}
              >
                <Text style={styles.modalButtonGhostText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </FitFoModal>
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
      paddingHorizontal: 28,
    },
    modalBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.mode === "dark" ? "rgba(0, 0, 0, 0.72)" : "rgba(18, 25, 48, 0.32)",
    },
    modalCard: {
      borderRadius: 28,
      backgroundColor: theme.mode === "dark" ? "#111111" : theme.colors.surface,
      paddingHorizontal: 24,
      paddingTop: 28,
      paddingBottom: 22,
      gap: 22,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(22, 40, 103, 0.08)",
    },
    modalHeader: {
      gap: 8,
    },
    modalEyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: MONO,
      letterSpacing: 2.2,
      textTransform: "uppercase",
      opacity: 0.8,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      lineHeight: 36,
      fontFamily: F.display,
      letterSpacing: -1.1,
    },
    modalCaption: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: F.regular,
      lineHeight: 18,
    },
    usernameInputShell: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 54,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(22, 40, 103, 0.14)",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.03)" : "rgba(255, 255, 255, 0.72)",
      paddingHorizontal: 16,
    },
    usernameAt: {
      fontSize: 20,
      lineHeight: 24,
      fontFamily: F.display,
      color: theme.colors.textMuted,
    },
    usernameInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: F.display,
      color: theme.colors.textPrimary,
      paddingVertical: 0,
      letterSpacing: -0.3,
    },
    usernameHint: {
      fontSize: 12,
      fontFamily: F.medium,
      color: theme.colors.textMuted,
      textAlign: "center",
      marginTop: -10,
    },
    usernameHintSpacer: {
      height: 2,
      marginTop: -10,
    },
    usernameHintOk: {
      color: theme.colors.success,
    },
    usernameHintError: {
      color: theme.colors.error,
    },
    modalActions: {
      gap: 10,
    },
    modalButtonPrimary: {
      minHeight: 50,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    modalButtonPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.992 }],
    },
    modalButtonPrimaryDisabled: {
      opacity: 0.34,
    },
    modalButtonCooldown: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    modalButtonPrimaryText: {
      color: theme.mode === "dark" ? "#150803" : "#FFFFFF",
      fontSize: 15,
      fontFamily: F.bold,
      letterSpacing: 0.1,
    },
    modalButtonCooldownText: {
      color: theme.colors.textMuted,
    },
    modalButtonGhost: {
      minHeight: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    modalButtonGhostPressed: {
      opacity: 0.65,
    },
    modalButtonGhostText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: F.medium,
    },
  });
}
