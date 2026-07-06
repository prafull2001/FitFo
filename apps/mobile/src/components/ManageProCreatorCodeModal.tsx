import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { redeemCreatorCode } from "../lib/api";
import {
  isCreatorPassCode,
  normalizeCreatorPassCode,
  redeemCreatorPass,
} from "../lib/creatorCodePass";
import { getTheme, type ThemeMode } from "../theme";

type CreatorCodeState =
  | { kind: "idle" }
  | { kind: "validating" }
  | { kind: "success"; code: string; message: string }
  | { kind: "invalid"; code: string; message: string };

function creatorCodeMessage(reason: string | null | undefined): string {
  switch (reason) {
    case "expired":
      return "That creator code has expired.";
    case "not_configured":
      return "Creator code discounts are not active right now.";
    case "unknown":
      return "That creator code was not found.";
    default:
      return "Could not apply that creator code. Try again.";
  }
}

interface ManageProCreatorCodeModalProps {
  visible: boolean;
  accessToken?: string | null;
  onClose: () => void;
  onRedeemed?: () => void | Promise<void>;
  themeMode?: ThemeMode;
}

export function ManageProCreatorCodeModal({
  visible,
  accessToken = null,
  onClose,
  onRedeemed,
  themeMode = "dark",
}: ManageProCreatorCodeModalProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [codeInput, setCodeInput] = useState("");
  const [state, setState] = useState<CreatorCodeState>({ kind: "idle" });
  const busy = state.kind === "validating";

  const reset = useCallback(() => {
    setCodeInput("");
    setState({ kind: "idle" });
  }, []);

  const handleClose = useCallback(() => {
    if (busy) {
      return;
    }
    reset();
    onClose();
  }, [busy, onClose, reset]);

  const handleApply = useCallback(async () => {
    const code = codeInput.trim();
    if (!code || busy) {
      return;
    }

    const normalizedCode = normalizeCreatorPassCode(code);
    if (isCreatorPassCode(normalizedCode)) {
      if (!accessToken?.trim()) {
        setState({
          kind: "invalid",
          code: normalizedCode,
          message: "Sign in to redeem a creator pass.",
        });
        return;
      }

      setState({ kind: "validating" });
      try {
        const result = await redeemCreatorPass(accessToken, normalizedCode);
        if (!result.ok) {
          setState({
            kind: "invalid",
            code: result.code,
            message:
              result.reason === "not_configured"
                ? "Creator passes are not active right now."
                : "That creator pass was not found.",
          });
          return;
        }
        setCodeInput(result.code);
        setState({
          kind: "success",
          code: result.code,
          message: `${result.code} unlocked free Pro access.`,
        });
        posthog.capture("creator_pass_redeemed", { creator_code: result.code });
        await onRedeemed?.();
      } catch {
        setState({
          kind: "invalid",
          code: normalizedCode,
          message: "Could not redeem your creator pass. Try again.",
        });
      }
      return;
    }

    if (!accessToken?.trim()) {
      setState({
        kind: "invalid",
        code: normalizedCode,
        message: "Sign in to apply a creator code.",
      });
      return;
    }

    setState({ kind: "validating" });
    try {
      const result = await redeemCreatorCode(accessToken, { code });
      if (result.ok && result.trial_expires_at) {
        setCodeInput(result.code);
        setState({
          kind: "success",
          code: result.code,
          message: `${result.code} applied successfully.`,
        });
        posthog.capture("creator_code_redeemed", {
          creator_code: result.code,
          trial_expires_at: result.trial_expires_at,
        });
        await onRedeemed?.();
        return;
      }

      setState({
        kind: "invalid",
        code: result.code,
        message: creatorCodeMessage(result.reason),
      });
      posthog.capture("creator_code_rejected", {
        creator_code: result.code,
        reason: result.reason,
      });
    } catch {
      setState({
        kind: "invalid",
        code: normalizedCode,
        message: "Could not apply that creator code. Try again.",
      });
    }
  }, [accessToken, busy, codeInput, onRedeemed, posthog]);

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={handleClose}
    >
      <Pressable accessibilityLabel="Dismiss" onPress={handleClose} style={styles.backdrop}>
        <Pressable onPress={(event) => event.stopPropagation()} style={styles.card}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            hitSlop={8}
            onPress={handleClose}
            style={styles.closeButton}
          >
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>

          <Text accessibilityRole="header" style={styles.title}>
            Add creator code
          </Text>
          <Text style={styles.subtitle}>
            Enter a creator or promo code to apply to your account.
          </Text>

          <View style={styles.inputRow}>
            <TextInput
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!busy}
              onChangeText={(value) => {
                setCodeInput(value);
                if (state.kind === "invalid") {
                  setState({ kind: "idle" });
                }
              }}
              onSubmitEditing={() => {
                void handleApply();
              }}
              placeholder="Enter code"
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="done"
              style={styles.input}
              value={codeInput}
            />
            <Pressable
              accessibilityRole="button"
              disabled={busy || codeInput.trim().length === 0}
              onPress={() => {
                void handleApply();
              }}
              style={({ pressed }) => [
                styles.applyButton,
                (busy || codeInput.trim().length === 0) && styles.applyButtonDisabled,
                pressed ? styles.applyButtonPressed : null,
              ]}
            >
              {busy ? (
                <ActivityIndicator color={theme.colors.surface} size="small" />
              ) : (
                <Text style={styles.applyButtonText}>Apply</Text>
              )}
            </Pressable>
          </View>

          {state.kind === "success" ? (
            <Text style={[styles.feedback, styles.feedbackSuccess]}>{state.message}</Text>
          ) : null}
          {state.kind === "invalid" ? (
            <Text style={[styles.feedback, styles.feedbackError]}>{state.message}</Text>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.overlay,
      padding: 24,
    },
    card: {
      width: "100%",
      maxWidth: 400,
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      top: 14,
      right: 14,
      zIndex: 2,
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
      paddingRight: 28,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
    },
    inputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    input: {
      flex: 1,
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: Platform.OS === "ios" ? 14 : 10,
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      ...(Platform.OS === "android"
        ? { textAlignVertical: "center" as const, includeFontPadding: false }
        : null),
    },
    applyButton: {
      minWidth: 78,
      minHeight: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
      backgroundColor: theme.colors.primary,
    },
    applyButtonDisabled: {
      opacity: 0.45,
    },
    applyButtonPressed: {
      opacity: 0.9,
    },
    applyButtonText: {
      color: theme.mode === "dark" ? "#1A0A02" : theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
    },
    feedback: {
      fontSize: 13,
      lineHeight: 18,
    },
    feedbackSuccess: {
      color: theme.colors.success,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    feedbackError: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
