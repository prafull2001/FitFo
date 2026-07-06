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
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface InstagramHandleScreenProps {
  accessToken: string | null;
  error?: string | null;
  initialHandle?: string | null;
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
  initialHandle = null,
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
  const [handle, setHandle] = useState(() =>
    normalizeInstagramInput(initialHandle ?? ""),
  );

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

  const showHint = handle.length > 0 && !formatValid;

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
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [
              styles.headerSide,
              isSubmitting && styles.headerSideDisabled,
              pressed && styles.headerSidePressed,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={24} />
          </Pressable>
        ) : (
          <View style={styles.headerSide} />
        )}

        <Pressable
          accessibilityLabel="Skip Instagram setup"
          accessibilityRole="button"
          disabled={isSubmitting}
          hitSlop={8}
          onPress={onSkip}
          style={({ pressed }) => [
            styles.headerSide,
            styles.headerSideRight,
            isSubmitting && styles.headerSideDisabled,
            pressed && styles.headerSidePressed,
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
        <View style={styles.content}>
          <View style={styles.titleRow}>
            <Ionicons color="#E4405F" name="logo-instagram" size={24} />
            <Text style={styles.title}>Instagram</Text>
          </View>
          <Text style={styles.subtitle}>Optional. Add your handle to show on your profile.</Text>

          <View style={styles.inputShell}>
            <Text style={styles.atSign}>@</Text>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              editable={!isSubmitting}
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              onChangeText={handleChange}
              onSubmitEditing={handleSubmit}
              placeholder="username"
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="done"
              style={styles.input}
              textAlignVertical="center"
              value={handle}
            />
          </View>

          {showHint ? <Text style={styles.hint}>{hint}</Text> : null}

          {formatValid ? (
            <InstagramLookupPreview
              loading={loading}
              preview={preview}
              themeMode={themeMode}
            />
          ) : null}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Pressable
          accessibilityRole="button"
          disabled={!canContinue}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canContinue && styles.primaryButtonDisabled,
            pressed && canContinue && styles.primaryButtonPressed,
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>Continue</Text>
          )}
        </Pressable>
      </View>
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
      paddingHorizontal: 20,
      paddingBottom: 4,
    },
    headerSide: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      minWidth: 44,
    },
    headerSideRight: {
      alignItems: "flex-end",
    },
    headerSideDisabled: {
      opacity: 0.5,
    },
    headerSidePressed: {
      opacity: 0.65,
    },
    headerSkipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 16,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    content: {
      gap: 12,
    },
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 7,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 24,
      letterSpacing: -0.4,
      lineHeight: 28,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 21,
      marginBottom: 8,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 2,
      minHeight: 52,
      paddingHorizontal: 14,
    },
    atSign: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 18,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 18,
      minWidth: 0,
      paddingVertical: 12,
    },
    hint: {
      color: theme.colors.error,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    footer: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      justifyContent: "center",
      minHeight: 52,
    },
    primaryButtonDisabled: {
      opacity: 0.4,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
  });
