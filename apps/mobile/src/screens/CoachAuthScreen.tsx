import { useMemo, useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import { CoachApiError, coachLogin, type CoachSession } from "../lib/coachApi";

interface CoachAuthScreenProps {
  onBack: () => void;
  onAuthed: (session: CoachSession) => void;
  themeMode?: ThemeMode;
}

/**
 * The coach sign-in screen — the entry to the coach track, reached from the
 * "I’m a coach" button on the welcome slide. Coaches authenticate with email or
 * username + password against `/coaching/coach-login`, which is a separate auth
 * model from the athlete phone/OTP flow. Owns its own submit + error state so
 * App.tsx only needs to know when a coach is authenticated.
 */
export function CoachAuthScreen({ onBack, onAuthed, themeMode = "dark" }: CoachAuthScreenProps) {
  const theme = useMemo(() => getTheme(themeMode), [themeMode]);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset();
  const isDark = themeMode === "dark";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = identifier.trim().length > 0 && password.length > 0 && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const session = await coachLogin(identifier, password);
      onAuthed(session);
    } catch (err) {
      setError(
        err instanceof CoachApiError ? err.message : "Something went wrong. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={[styles.header, { paddingTop: topInset + 4 }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={12}
          onPress={onBack}
          style={({ pressed }) => [styles.backHit, pressed && styles.pressed]}
        >
          <Ionicons color={theme.colors.textSecondary} name="chevron-back" size={24} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={styles.content}>
          <Text style={styles.title}>
            Coach sign in<Text style={styles.titleDot}>.</Text>
          </Text>
          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.85}
            numberOfLines={1}
            style={styles.subtitle}
          >
            Manage your roster, programs, and check-ins.
          </Text>

          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.fields}>
            <View style={styles.field}>
              <Text translate={false} style={styles.fieldLabel}>
                Email or username
              </Text>
              <View style={styles.fieldShell}>
                <Ionicons color={theme.colors.primary} name="person-outline" size={18} />
                <TextInput
                  autoCapitalize="none"
                  autoComplete="username"
                  autoCorrect={false}
                  keyboardAppearance={isDark ? "dark" : "light"}
                  keyboardType="default"
                  onChangeText={setIdentifier}
                  placeholder="you@example.com"
                  placeholderTextColor={theme.colors.textMuted}
                  returnKeyType="next"
                  style={styles.fieldInput}
                  textContentType="username"
                  translatePlaceholder={false}
                  value={identifier}
                />
              </View>
            </View>

            <View style={styles.field}>
              <Text translate={false} style={styles.fieldLabel}>
                Password
              </Text>
              <View style={styles.fieldShell}>
                <Ionicons color={theme.colors.primary} name="lock-closed-outline" size={18} />
                <TextInput
                  autoCapitalize="none"
                  autoComplete="password"
                  autoCorrect={false}
                  keyboardAppearance={isDark ? "dark" : "light"}
                  onChangeText={setPassword}
                  onSubmitEditing={handleSubmit}
                  placeholder="Your password"
                  placeholderTextColor={theme.colors.textMuted}
                  returnKeyType="go"
                  secureTextEntry
                  style={styles.fieldInput}
                  textContentType="password"
                  translatePlaceholder={false}
                  value={password}
                />
              </View>
            </View>
          </View>
        </View>
      </ScrollView>

      <View
        style={[
          styles.footerSheet,
          { paddingBottom: Math.max(insets.bottom, 12) + 14 },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canSubmit && styles.primaryButtonDisabled,
            pressed && canSubmit && styles.pressed,
          ]}
        >
          {submitting ? (
            <ActivityIndicator color="#0A0A0A" size="small" />
          ) : (
            <>
              <Text style={styles.primaryButtonText}>Sign in</Text>
              <Ionicons color="#0A0A0A" name="arrow-forward" size={18} />
            </>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";
  const { colors } = theme;

  return StyleSheet.create({
    root: {
      backgroundColor: isDark ? "#000000" : colors.background,
      flex: 1,
    },
    header: {
      paddingBottom: 8,
      paddingHorizontal: 16,
    },
    backHit: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 28,
      paddingTop: 12,
    },
    content: {
      maxWidth: 400,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display ?? F.bold,
      fontSize: 32,
      letterSpacing: -0.8,
      lineHeight: 36,
    },
    titleDot: {
      color: colors.primary,
    },
    subtitle: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 20,
      marginBottom: 28,
      marginTop: 10,
      width: "100%",
    },
    fields: {
      gap: 16,
    },
    field: {
      gap: 7,
    },
    fieldLabel: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.6,
      textTransform: "uppercase",
    },
    fieldShell: {
      alignItems: "center",
      backgroundColor: isDark ? "#1A1A1A" : colors.surfaceMuted,
      borderRadius: 4,
      flexDirection: "row",
      gap: 10,
      minHeight: 56,
      paddingHorizontal: 16,
    },
    fieldInput: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: 0,
      paddingVertical: 14,
    },
    errorCard: {
      backgroundColor: colors.errorSoft,
      borderRadius: 4,
      marginBottom: 16,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
    },
    footerSheet: {
      backgroundColor: isDark ? "#151517" : colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingHorizontal: 28,
      paddingTop: 18,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: "#FFFFFF",
      borderRadius: 4,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      minHeight: 52,
    },
    primaryButtonDisabled: {
      opacity: 0.35,
    },
    primaryButtonText: {
      color: "#0A0A0A",
      fontFamily: F.bold,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.85,
    },
  });
}
