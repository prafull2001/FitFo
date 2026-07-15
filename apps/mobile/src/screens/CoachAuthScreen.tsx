import { useState } from "react";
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
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);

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
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={[
          styles.shell,
          { paddingTop: topInset, paddingBottom: 28 + insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <Pressable onPress={onBack} style={styles.backButton} hitSlop={8}>
          <Ionicons color={theme.colors.textMuted} name="chevron-back" size={18} />
          <Text style={styles.backText}>Back</Text>
        </Pressable>

        <View style={styles.hero}>
          <Text style={styles.title}>
            Coach{"\n"}sign in<Text style={styles.titleDot}>.</Text>
          </Text>
          <Text style={styles.heroCopy}>Manage your roster, programs, and check-ins.</Text>
        </View>

        <View style={styles.card}>
          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.field}>
            <Text translate={false} style={styles.fieldLabel}>
              Email or username
            </Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="username"
              autoCorrect={false}
              keyboardAppearance={themeMode === "dark" ? "dark" : "light"}
              keyboardType="default"
              onChangeText={setIdentifier}
              placeholder="you@example.com or jesse"
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="next"
              style={styles.input}
              textContentType="username"
              value={identifier}
            />
          </View>

          <View style={styles.field}>
            <Text translate={false} style={styles.fieldLabel}>
              Password
            </Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="password"
              autoCorrect={false}
              keyboardAppearance={themeMode === "dark" ? "dark" : "light"}
              onChangeText={setPassword}
              onSubmitEditing={handleSubmit}
              placeholder="••••••••"
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="go"
              secureTextEntry
              style={styles.input}
              textContentType="password"
              value={password}
            />
          </View>

          <Pressable
            disabled={!canSubmit}
            onPress={handleSubmit}
            style={({ pressed }) => [
              styles.primaryButton,
              !canSubmit ? styles.primaryButtonDisabled : null,
              pressed ? styles.primaryButtonPressed : null,
            ]}
          >
            {submitting ? (
              <ActivityIndicator color={theme.colors.background} size="small" />
            ) : (
              <>
                <Text style={styles.primaryButtonText}>Sign in</Text>
                <Ionicons color={theme.colors.background} name="arrow-forward" size={18} />
              </>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
    },
    shell: {
      flexGrow: 1,
      paddingHorizontal: 22,
    },
    backButton: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 2,
      paddingVertical: 8,
    },
    backText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
    hero: {
      gap: 10,
      marginTop: 24,
      marginBottom: 28,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 40,
      letterSpacing: -1,
      lineHeight: 42,
    },
    titleDot: {
      color: colors.primary,
    },
    heroCopy: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
    },
    card: {
      gap: 16,
    },
    field: {
      gap: 8,
    },
    fieldLabel: {
      color: colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    input: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      minHeight: 52,
      paddingHorizontal: 16,
    },
    errorCard: {
      backgroundColor: colors.error + "1A",
      borderRadius: 4,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      marginTop: 4,
      minHeight: 54,
    },
    primaryButtonDisabled: {
      opacity: 0.4,
    },
    primaryButtonPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.99 }],
    },
    primaryButtonText: {
      color: colors.background,
      fontFamily: F.black,
      fontSize: 16,
    },
  });
}
