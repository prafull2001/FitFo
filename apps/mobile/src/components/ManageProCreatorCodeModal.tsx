import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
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
  /** Settings / admin Pro redeem copy. Default keeps Manage Pro wording. */
  variant?: "creator" | "pro";
  /** Pre-fill the input when opened from a push deep link. */
  initialCode?: string | null;
  /** When true, attempt redemption as soon as the modal opens with initialCode. */
  autoApplyInitialCode?: boolean;
}

export function ManageProCreatorCodeModal({
  visible,
  accessToken = null,
  onClose,
  onRedeemed,
  themeMode = "dark",
  variant = "creator",
  initialCode = null,
  autoApplyInitialCode = false,
}: ManageProCreatorCodeModalProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useScreenInsets();
  const [codeInput, setCodeInput] = useState("");
  const [state, setState] = useState<CreatorCodeState>({ kind: "idle" });
  const busy = state.kind === "validating";
  const autoAppliedRef = useRef<string | null>(null);

  const reset = useCallback(() => {
    setCodeInput("");
    setState({ kind: "idle" });
    autoAppliedRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    if (busy) {
      return;
    }
    reset();
    onClose();
  }, [busy, onClose, reset]);

  const handleApply = useCallback(async () => {
    const code = (codeInput.trim() || (initialCode || "").trim());
    if (!code || busy) {
      return;
    }

    const normalizedCode = normalizeCreatorPassCode(code);
    if (!accessToken?.trim()) {
      setState({
        kind: "invalid",
        code: normalizedCode,
        message:
          variant === "pro"
            ? "Sign in to redeem a Pro code."
            : "Sign in to apply a creator code.",
      });
      return;
    }

    setState({ kind: "validating" });

    try {
      const preferPass =
        isCreatorPassCode(normalizedCode) || normalizedCode.startsWith("PASS-");
      const attempts: Array<"pass" | "trial"> = preferPass
        ? ["pass", "trial"]
        : ["trial", "pass"];

      let lastTrialReason: string | null | undefined;

      for (const kind of attempts) {
        if (kind === "pass") {
          const result = await redeemCreatorPass(accessToken, normalizedCode);
          if (result.ok) {
            setCodeInput(result.code);
            setState({
              kind: "success",
              code: result.code,
              message: `${result.code} unlocked FitFo Pro.`,
            });
            posthog.capture("creator_pass_redeemed", { creator_code: result.code });
            await onRedeemed?.();
            return;
          }
          continue;
        }

        const result = await redeemCreatorCode(accessToken, { code: normalizedCode });
        if (result.ok && result.trial_expires_at) {
          setCodeInput(result.code);
          setState({
            kind: "success",
            code: result.code,
            message: `${result.code} applied — Pro trial unlocked.`,
          });
          posthog.capture("creator_code_redeemed", {
            creator_code: result.code,
            trial_expires_at: result.trial_expires_at,
          });
          await onRedeemed?.();
          return;
        }
        lastTrialReason = result.reason;
        posthog.capture("creator_code_rejected", {
          creator_code: result.code,
          reason: result.reason,
        });
      }

      setState({
        kind: "invalid",
        code: normalizedCode,
        message:
          variant === "pro"
            ? "That Pro code was not found or is inactive."
            : preferPass
              ? "That creator pass was not found."
              : creatorCodeMessage(lastTrialReason),
      });
    } catch {
      setState({
        kind: "invalid",
        code: normalizedCode,
        message:
          variant === "pro"
            ? "Could not redeem that Pro code. Try again."
            : "Could not apply that creator code. Try again.",
      });
    }
  }, [accessToken, busy, codeInput, initialCode, onRedeemed, posthog, variant]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const prefill = (initialCode || "").trim();
    if (prefill) {
      setCodeInput(prefill);
      setState({ kind: "idle" });
    }
  }, [initialCode, visible]);

  useEffect(() => {
    if (!visible || !autoApplyInitialCode || busy) {
      return;
    }
    const prefill = (initialCode || "").trim();
    if (!prefill || autoAppliedRef.current === prefill) {
      return;
    }
    autoAppliedRef.current = prefill;
    void handleApply();
  }, [autoApplyInitialCode, busy, handleApply, initialCode, visible]);

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
      >
        <Pressable accessibilityLabel="Dismiss" onPress={handleClose} style={styles.backdrop}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.card,
              Platform.OS === "android"
                ? { paddingBottom: 22 + insets.bottom }
                : null,
            ]}
          >
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>
                {variant === "pro" ? "Redeem Pro" : "Add creator code"}
              </Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={8}
                onPress={handleClose}
                style={styles.closeButton}
              >
                <Ionicons color={theme.colors.textMuted} name="close" size={20} />
              </Pressable>
            </View>
            <Text style={styles.subtitle}>
              {variant === "pro"
                ? "Enter the Pro access code from FitFo admin to unlock FitFo Pro."
                : "Enter a creator or promo code to apply to your account."}
            </Text>

            <TextInput
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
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

            {state.kind === "success" ? (
              <Text style={[styles.feedback, styles.feedbackSuccess]}>{state.message}</Text>
            ) : null}
            {state.kind === "invalid" ? (
              <Text style={[styles.feedback, styles.feedbackError]}>{state.message}</Text>
            ) : null}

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
                <ActivityIndicator color={theme.mode === "dark" ? "#1A0A02" : theme.colors.surface} size="small" />
              ) : (
                <Text style={styles.applyButtonText}>
                  {variant === "pro" ? "Redeem" : "Apply"}
                </Text>
              )}
            </Pressable>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
      padding: 20,
    },
    card: {
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    closeButton: {
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
    },
    input: {
      height: 50,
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
      height: 50,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      marginTop: 2,
    },
    applyButtonDisabled: {
      opacity: 0.45,
    },
    applyButtonPressed: {
      opacity: 0.9,
    },
    applyButtonText: {
      color: theme.mode === "dark" ? "#1A0A02" : theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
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
