import {
  useEffect,
  useMemo,
  useState } from "react";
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

import { checkUsername } from "../lib/api";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface UsernameScreenProps {
  /**
   * Bearer token used for the live availability lookup. When omitted, the
   * screen still works — it just skips the live check and relies on the
   * server's 409 response when the user submits.
   */
  accessToken?: string | null;
  error?: string | null;
  isSubmitting?: boolean;
  onSubmit: (username: string) => void;
  themeMode?: ThemeMode;
}

const AVAILABILITY_DEBOUNCE_MS = 350;

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;

function normalizeUsernameInput(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
}

function getResolvedHint(
  username: string,
  isFormatValid: boolean,
  availability: "checking" | "available" | "taken" | "error" | null,
): string | null {
  if (!username) {
    return "3-20 characters. Letters, numbers, underscores.";
  }
  if (username.length < 3) {
    return "Too short.";
  }
  if (username.length > 20) {
    return "Too long.";
  }
  if (username.startsWith("_") || username.endsWith("_")) {
    return "Can't start or end with an underscore.";
  }
  if (!isFormatValid) {
    return "Letters, numbers, and underscores only.";
  }
  if (availability === "checking") {
    return "Checking…";
  }
  if (availability === "taken") {
    return "Taken. Try another.";
  }
  if (availability === "error") {
    return "Couldn't verify. We'll check on continue.";
  }
  if (availability === "available") {
    return "Available.";
  }
  return null;
}

export function UsernameScreen({
  accessToken,
  error,
  isSubmitting = false,
  onSubmit,
  themeMode = "dark",
}: UsernameScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(12);
  const [username, setUsername] = useState("");
  const [availability, setAvailability] = useState<
    "checking" | "available" | "taken" | "error" | null
  >(null);

  const cleanUsername = useMemo(() => normalizeUsernameInput(username), [username]);
  const isFormatValid = USERNAME_RE.test(cleanUsername);
  // We allow submit when the format is valid even if the live check failed
  // (network blip, etc) — the server's unique index is the source of truth.
  const canSubmit = isFormatValid && availability !== "taken" && !isSubmitting;
  const hint = getResolvedHint(cleanUsername, isFormatValid, availability);

  useEffect(() => {
    if (!isFormatValid || !accessToken) {
      setAvailability(null);
      return;
    }
    setAvailability("checking");
    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const response = await checkUsername(accessToken, cleanUsername);
        if (cancelled) {
          return;
        }
        setAvailability(response.available ? "available" : "taken");
      } catch {
        if (!cancelled) {
          setAvailability("error");
        }
      }
    }, AVAILABILITY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [accessToken, cleanUsername, isFormatValid]);

  const handleChange = (value: string) => {
    setUsername(normalizeUsernameInput(value));
  };

  const handleSubmit = () => {
    if (!canSubmit) {
      return;
    }
    onSubmit(cleanUsername);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[styles.root, { paddingTop: topInset }]}
    >
      <View style={styles.content}>
        <Text style={styles.title}>Username</Text>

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
            placeholder="yourname"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="done"
            style={styles.input}
            value={username}
          />
          {availability === "checking" ? (
            <ActivityIndicator color={theme.colors.primary} size="small" />
          ) : availability === "available" ? (
            <Ionicons
              color={theme.colors.success}
              name="checkmark-circle"
              size={20}
            />
          ) : availability === "taken" ? (
            <Ionicons color={theme.colors.error} name="close-circle" size={20} />
          ) : null}
        </View>

        {hint ? (
          <Text
            style={[
              styles.hint,
              availability === "available" && styles.hintValid,
              availability === "taken" && styles.hintError,
            ]}
          >
            {hint}
          </Text>
        ) : (
          <View style={styles.hintSpacer} />
        )}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.button,
            !canSubmit && styles.buttonDisabled,
            pressed && styles.buttonPressed,
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <Text style={styles.buttonText}>Continue</Text>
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
      paddingHorizontal: 28,
    },
    content: {
      gap: 12,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 34,
      fontFamily: "ClashDisplay-Semibold",
      fontWeight: "700",
      letterSpacing: -0.4,
      marginBottom: 8,
    },
    inputShell: {
      minHeight: 52,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      gap: 2,
    },
    atSign: {
      color: theme.colors.textMuted,
      fontSize: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      marginRight: 2,
    },
    input: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 18,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      paddingVertical: 12,
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      minHeight: 18,
    },
    hintSpacer: {
      minHeight: 18,
    },
    hintValid: {
      color: theme.colors.success,
    },
    hintError: {
      color: theme.colors.error,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    button: {
      marginTop: 8,
      minHeight: 52,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    buttonDisabled: {
      opacity: 0.45,
    },
    buttonPressed: {
      opacity: 0.9,
    },
    buttonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
