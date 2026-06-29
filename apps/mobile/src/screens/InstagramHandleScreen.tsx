import {
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { InstagramLookupPreview } from "../components/InstagramLookupPreview";
import { useInstagramLookup } from "../hooks/useInstagramLookup";
import {
  getInstagramHint,
  normalizeInstagramInput,
  type InstagramProfileStatus,
} from "../lib/instagramLookup";
import { getTheme, type ThemeMode } from "../theme";

interface InstagramHandleScreenProps {
  accessToken: string | null;
  error?: string | null;
  isSubmitting?: boolean;
  onBack?: () => void;
  onContinue: (handle: string, instagramStatus?: InstagramProfileStatus) => void;
  onSkip: () => void;
  themeMode?: ThemeMode;
}

function resolveInstagramStatus(
  preview: ReturnType<typeof useInstagramLookup>["preview"],
): InstagramProfileStatus | undefined {
  if (!preview) return undefined;
  if (preview.status === "valid") return "valid";
  if (preview.status === "unavailable") return "unavailable";
  if (preview.status === "invalid") return "invalid";
  return undefined;
}

export function InstagramHandleScreen({
  accessToken,
  error,
  isSubmitting = false,
  onBack,
  onContinue,
  onSkip,
  themeMode = "dark",
}: InstagramHandleScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [handle, setHandle] = useState("");

  const { cleanHandle, formatValid, preview, loading } = useInstagramLookup(
    accessToken,
    handle,
  );
  const hint = getInstagramHint(cleanHandle);
  const instagramStatus = resolveInstagramStatus(preview);

  const canContinue = useMemo(() => {
    if (!formatValid || isSubmitting || loading) {
      return false;
    }
    if (preview?.status === "valid" || preview?.status === "unavailable") {
      return true;
    }
    return false;
  }, [formatValid, isSubmitting, loading, preview?.status]);

  const handleChange = (value: string) => {
    setHandle(normalizeInstagramInput(value));
  };

  const handleSubmit = () => {
    if (!canContinue) {
      return;
    }
    onContinue(cleanHandle, instagramStatus);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      {onBack ? (
        <Pressable
          accessibilityLabel="Go back from Instagram setup"
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={onBack}
          style={({ pressed }) => [
            styles.topBackButton,
            isSubmitting && styles.topSkipButtonDisabled,
            pressed && styles.topSkipButtonPressed,
          ]}
        >
          <Ionicons
            color={theme.colors.textSecondary}
            name="chevron-back"
            size={22}
          />
        </Pressable>
      ) : null}

      <Pressable
        accessibilityLabel="Skip Instagram setup"
        accessibilityRole="button"
        disabled={isSubmitting}
        onPress={onSkip}
        style={({ pressed }) => [
          styles.topSkipButton,
          isSubmitting && styles.topSkipButtonDisabled,
          pressed && styles.topSkipButtonPressed,
        ]}
      >
        <Text style={styles.topSkipButtonText}>Skip</Text>
      </Pressable>

      <View style={styles.card}>
        <View style={styles.iconShell}>
          <Ionicons color={theme.colors.primary} name="logo-instagram" size={28} />
        </View>
        <Text style={styles.title}>Add your Instagram?</Text>
        <Text style={styles.subtitle}>
          We&apos;ll check that the account exists and show a preview. This does not
          verify that you own the account.
        </Text>

        <View style={styles.inputShell}>
          <Text style={styles.atSign}>@</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isSubmitting}
            keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
            onChangeText={handleChange}
            onSubmitEditing={handleSubmit}
            placeholder="yourhandle"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="done"
            style={styles.input}
            textAlignVertical="center"
            value={handle}
          />
        </View>

        <Text style={[styles.hint, formatValid ? styles.hintValid : null]}>{hint}</Text>

        {formatValid ? (
          <InstagramLookupPreview
            loading={loading}
            preview={preview}
            themeMode={themeMode}
          />
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          disabled={!canContinue}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canContinue && styles.primaryButtonDisabled,
            pressed && styles.primaryButtonPressed,
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <>
              <Text style={styles.primaryButtonText}>
                {preview?.status === "valid" ? "Use this Instagram" : "Continue"}
              </Text>
              <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
            </>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "center",
      backgroundColor: theme.colors.background,
      paddingHorizontal: 24,
    },
    topBackButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      height: 42,
      justifyContent: "center",
      left: 24,
      position: "absolute",
      top: Platform.OS === "ios" ? 58 : 34,
      width: 42,
      zIndex: 2,
    },
    topSkipButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      minHeight: 42,
      justifyContent: "center",
      paddingHorizontal: 18,
      position: "absolute",
      right: 24,
      top: Platform.OS === "ios" ? 58 : 34,
      zIndex: 2,
    },
    topSkipButtonDisabled: {
      opacity: 0.5,
    },
    topSkipButtonPressed: {
      opacity: 0.72,
    },
    topSkipButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    card: {
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 24,
      gap: 14,
      ...theme.shadows.card,
    },
    iconShell: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "ClashDisplay-Semibold",
      fontWeight: "800",
      letterSpacing: -1,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    inputShell: {
      minHeight: 58,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      gap: 4,
    },
    atSign: {
      color: theme.colors.textMuted,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    input: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      paddingVertical: 12,
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    hintValid: {
      color: theme.colors.success,
    },
    errorCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.errorSoft,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    primaryButton: {
      minHeight: 54,
      borderRadius: 18,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
