import {
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { InstagramLookupPreview } from "../components/InstagramLookupPreview";
import { useInstagramLookup } from "../hooks/useInstagramLookup";
import {
  getInstagramHint,
  normalizeInstagramInput,
  type InstagramProfileStatus,
} from "../lib/instagramLookup";
import { useScreenTopInset } from "../lib/appInsets";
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
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);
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
      <View style={[styles.header, { paddingTop: topInset }]}>
        {onBack ? (
          <Pressable
            accessibilityLabel="Go back from Instagram setup"
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={onBack}
            style={({ pressed }) => [
              styles.headerButton,
              isSubmitting && styles.headerButtonDisabled,
              pressed && styles.headerButtonPressed,
            ]}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="chevron-back"
              size={22}
            />
          </Pressable>
        ) : (
          <View style={styles.headerButtonSpacer} />
        )}

        <Pressable
          accessibilityLabel="Skip Instagram setup"
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={onSkip}
          style={({ pressed }) => [
            styles.headerSkipButton,
            isSubmitting && styles.headerButtonDisabled,
            pressed && styles.headerButtonPressed,
          ]}
        >
          <Text style={styles.headerSkipText}>Skip</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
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
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingBottom: 8,
      paddingHorizontal: 24,
    },
    headerButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      height: 42,
      justifyContent: "center",
      width: 42,
    },
    headerButtonSpacer: {
      width: 42,
    },
    headerSkipButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 18,
    },
    headerButtonDisabled: {
      opacity: 0.5,
    },
    headerButtonPressed: {
      opacity: 0.72,
    },
    headerSkipText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingHorizontal: 24,
      paddingTop: 8,
    },
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 28,
      borderWidth: 1,
      gap: 14,
      overflow: "hidden",
      padding: 24,
    },
    iconShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 18,
      height: 56,
      justifyContent: "center",
      width: 56,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "ClashDisplay-Semibold",
      fontSize: 28,
      fontWeight: "800",
      letterSpacing: -0.8,
      lineHeight: 32,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "600",
      lineHeight: 22,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 18,
      borderWidth: 1,
      flexDirection: "row",
      gap: 4,
      minHeight: 58,
      paddingHorizontal: 16,
    },
    atSign: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 19,
      fontWeight: "800",
      lineHeight: 24,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 19,
      fontWeight: "800",
      lineHeight: 24,
      minWidth: 0,
      paddingVertical: 12,
    },
    hint: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "600",
      lineHeight: 18,
    },
    hintValid: {
      color: theme.colors.success,
    },
    errorCard: {
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "600",
      lineHeight: 20,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 18,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 54,
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
    },
  });
