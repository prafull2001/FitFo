import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../components/LocalizedText";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { OtpIntent } from "../types";

const RESEND_COOLDOWN_SECONDS = 60;

interface OtpVerificationScreenProps {
  /** SMS: the phone number. Email: the address the code was sent to. */
  phone: string;
  intent: OtpIntent;
  /** Transport that carried the code; defaults to "sms" (legacy behavior). */
  channel?: "sms" | "email";
  error?: string | null;
  notice?: string | null;
  isSubmitting?: boolean;
  isResending?: boolean;
  sentAt: number;
  onBack: () => void;
  onResend: () => void;
  onVerify: (code: string) => void;
  themeMode?: ThemeMode;
}

export function OtpVerificationScreen({
  phone,
  intent,
  channel = "sms",
  error,
  isSubmitting = false,
  isResending = false,
  sentAt,
  onBack,
  onResend,
  onVerify,
  themeMode = "dark",
}: OtpVerificationScreenProps) {
  const [code, setCode] = useState("");
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const inputRef = useRef<TextInput | null>(null);
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const buttonText = isDark ? "#080808" : "#FFFFFF";
  const styles = createStyles(theme, isDark, buttonText);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);

  useEffect(() => {
    setCode("");
    setSelection({ start: 0, end: 0 });
  }, [phone, intent]);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, Platform.OS === "ios" ? 400 : 150);

    return () => clearTimeout(timer);
  }, [phone, intent, sentAt]);

  useEffect(() => {
    const updateSecondsRemaining = () => {
      const secondsLeft = Math.max(
        0,
        Math.ceil((sentAt + RESEND_COOLDOWN_SECONDS * 1000 - Date.now()) / 1000),
      );
      setSecondsRemaining(secondsLeft);
    };

    updateSecondsRemaining();
    const timer = setInterval(updateSecondsRemaining, 1000);

    return () => clearInterval(timer);
  }, [sentAt]);

  // Telnyx Verify SMS uses 5-digit codes; email OTP stays 6-digit.
  const codeLength = channel === "email" ? 6 : 5;
  const trimmedCode = code.replace(/\D/g, "").slice(0, codeLength);
  const title =
    intent === "signup"
      ? channel === "email"
        ? "Verify Your Email"
        : "Verify Your Number"
      : "Enter Your Code";
  const canSubmit = trimmedCode.length === codeLength && !isSubmitting;

  const focusDigit = (index: number) => {
    const pos = Math.min(index, trimmedCode.length);
    setSelection({ start: pos, end: pos });
    inputRef.current?.focus();
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={0}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <ScrollView
          contentContainerStyle={[
            styles.page,
            {
              paddingTop: topInset,
              paddingBottom: Math.max(insets.bottom, 16) + 24,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
          style={styles.scroll}
        >
          <View style={styles.topBar}>
            <Pressable
              accessibilityLabel="Go back"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onBack}
              style={({ pressed }) => [styles.backBtn, pressed ? styles.pressed : null]}
            >
              <Ionicons color={theme.colors.textMuted} name="chevron-back" size={22} />
            </Pressable>

            <View pointerEvents="none" style={styles.wordmarkRow}>
              <Image
                resizeMode="contain"
                source={require("../../assets/vector-no-bg.png")}
                style={styles.wordmarkLogo}
              />
              <Text style={styles.wordmark}>
                Fit<Text style={styles.wordmarkAccent}>Fo</Text>
              </Text>
            </View>
          </View>

          <View style={styles.main}>
            <View style={styles.header}>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.9}
                numberOfLines={1}
                style={styles.title}
              >
                {title}
                <Text style={styles.titleDot}>.</Text>
              </Text>
              <Text adjustsFontSizeToFit minimumFontScale={0.85} numberOfLines={2} style={styles.sub}>
                {codeLength}-digit code sent to{" "}
                <Text style={styles.phone}>{phone}</Text>
              </Text>
            </View>

            <View style={styles.codeRow}>
              {Array.from({ length: codeLength }, (_, index) => {
                const digit = trimmedCode[index] || "";
                const cursor = selection.start;
                const isActive =
                  selection.start === selection.end && index === cursor;

                return (
                  <Pressable
                    key={`digit-${index}`}
                    accessibilityLabel={`Digit ${index + 1} of ${codeLength}`}
                    accessibilityRole="button"
                    onPress={() => focusDigit(index)}
                    style={({ pressed }) => [
                      styles.codeBox,
                      digit ? styles.codeBoxFilled : null,
                      isActive ? styles.codeBoxActive : null,
                      pressed ? styles.pressed : null,
                    ]}
                  >
                    <Text style={styles.codeDigit}>{digit}</Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              ref={inputRef}
              autoComplete={
                Platform.OS === "android"
                  ? channel === "email"
                    ? "off"
                    : "sms-otp"
                  : "one-time-code"
              }
              autoFocus
              keyboardType="number-pad"
              maxLength={codeLength}
              onChangeText={(value) =>
                setCode(value.replace(/\D/g, "").slice(0, codeLength))
              }
              onSelectionChange={(event) => {
                const { start, end } = event.nativeEvent.selection;
                setSelection({ start, end });
              }}
              selection={selection}
              showSoftInputOnFocus
              style={styles.hiddenInput}
              textContentType="oneTimeCode"
              value={trimmedCode}
            />

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <Pressable
              disabled={!canSubmit}
              onPress={() => onVerify(trimmedCode)}
              style={({ pressed }) => [
                styles.submitBtn,
                !canSubmit ? styles.submitBtnDisabled : null,
                pressed && canSubmit ? styles.pressed : null,
              ]}
            >
              {isSubmitting ? (
                <>
                  <ActivityIndicator color={buttonText} size="small" />
                  <Text style={styles.submitBtnText}>Confirming</Text>
                </>
              ) : (
                <>
                  <Text style={styles.submitBtnText}>Confirm</Text>
                  <Ionicons color={buttonText} name="arrow-forward" size={18} />
                </>
              )}
            </Pressable>

            <View style={styles.resendRow}>
              {isResending ? (
                <ActivityIndicator color={theme.colors.primary} size="small" />
              ) : (
                <Pressable
                  disabled={secondsRemaining > 0}
                  hitSlop={8}
                  onPress={onResend}
                >
                  <Text
                    style={[
                      styles.resendLink,
                      secondsRemaining > 0 ? styles.resendLinkDisabled : null,
                    ]}
                  >
                    {secondsRemaining > 0
                      ? `Resend in ${secondsRemaining}s`
                      : "Resend code"}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  isDark: boolean,
  buttonText: string,
) =>
  StyleSheet.create({
    container: {
      backgroundColor: isDark ? "#000000" : theme.colors.background,
      flex: 1,
    },
    scroll: {
      flex: 1,
    },
    page: {
      flexGrow: 1,
      paddingHorizontal: 28,
    },
    main: {
      flexGrow: 1,
      gap: 20,
      justifyContent: "center",
      paddingBottom: 12,
    },
    topBar: {
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 8,
      minHeight: 44,
      position: "relative",
    },
    wordmarkRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 9,
      justifyContent: "center",
    },
    wordmarkLogo: {
      height: 28,
      width: 28,
    },
    wordmark: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 24,
      letterSpacing: -0.5,
      lineHeight: 28,
    },
    wordmarkAccent: {
      color: theme.colors.primary,
      fontFamily: F.black,
    },
    backBtn: {
      alignItems: "center",
      backgroundColor: "transparent",
      borderColor: isDark ? "rgba(255,255,255,0.10)" : theme.colors.border,
      borderRadius: 4,
      borderWidth: 1,
      height: 44,
      justifyContent: "center",
      left: 0,
      position: "absolute",
      top: 0,
      width: 44,
      zIndex: 1,
    },
    header: {
      gap: 6,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 32,
      letterSpacing: -1.1,
      lineHeight: 36,
    },
    titleDot: {
      color: theme.colors.primary,
      fontFamily: F.display,
    },
    sub: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
    },
    phone: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
    },
    codeRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4,
    },
    codeBox: {
      alignItems: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.04)" : theme.colors.surfaceMuted,
      borderColor: isDark ? "rgba(255,255,255,0.08)" : theme.colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flex: 1,
      height: 52,
      justifyContent: "center",
    },
    codeBoxFilled: {
      borderColor: isDark ? "rgba(255,255,255,0.14)" : theme.colors.border,
    },
    codeBoxActive: {
      borderColor: theme.colors.primary,
    },
    codeDigit: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 22,
      letterSpacing: -0.5,
      lineHeight: 26,
    },
    hiddenInput: {
      height: 1,
      left: 0,
      opacity: 0,
      position: "absolute",
      top: 0,
      width: 1,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 20,
      marginTop: -8,
    },
    submitBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 4,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      marginTop: 4,
      minHeight: 56,
      paddingHorizontal: 16,
    },
    submitBtnDisabled: {
      opacity: 0.45,
    },
    submitBtnText: {
      color: buttonText,
      fontFamily: F.black,
      fontSize: 16,
    },
    resendRow: {
      alignItems: "center",
      marginTop: -4,
    },
    resendLink: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    resendLinkDisabled: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
    },
    pressed: {
      opacity: 0.88,
      transform: [{ scale: 0.98 }],
    },
  });
