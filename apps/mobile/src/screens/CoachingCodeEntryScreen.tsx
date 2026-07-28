import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../components/LocalizedText";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CoachingCodeEntryScreenProps {
  onBack: () => void;
  /** Proceeds to sign up with the entered code. The code is validated after
   * auth (the preview/redeem endpoints require a signed-in user). */
  onContinue: (code: string) => void;
  themeMode?: ThemeMode;
}

/** Access codes are uppercase, no spaces/dashes (e.g. "ABCD2345", "JN-XXXXXX"). */
function normalizeCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
}

export function CoachingCodeEntryScreen({
  onBack,
  onContinue,
  themeMode = "dark",
}: CoachingCodeEntryScreenProps) {
  const theme = useMemo(() => getTheme(themeMode), [themeMode]);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset();

  const [code, setCode] = useState("");
  const [focused, setFocused] = useState(false);
  const normalized = normalizeCode(code);
  const canSubmit = normalized.length >= 4;

  const handleSubmit = () => {
    if (!canSubmit) {
      return;
    }
    onContinue(normalized);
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
          style={({ pressed }) => [
            styles.backHit,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={theme.colors.textSecondary}
            name="chevron-back"
            size={24}
          />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.content}>
          <Text style={styles.eyebrow}>COACHING</Text>
          <Text style={styles.title}>Enter your code</Text>
          <Text style={styles.subtitle}>
            Skip setup and go straight to your coach.
          </Text>

          <TextInput
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            maxLength={16}
            onBlur={() => setFocused(false)}
            onChangeText={setCode}
            onFocus={() => setFocused(true)}
            onSubmitEditing={handleSubmit}
            placeholder="ABCD2345"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="go"
            style={[styles.codeInput, focused && styles.codeInputFocused]}
            value={code}
          />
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
          <Text style={styles.primaryButtonText}>Continue</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [
            styles.textLink,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.textLinkLabel}>I don&apos;t have a code</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  return StyleSheet.create({
    root: {
      backgroundColor: isDark ? "#000000" : theme.colors.background,
      flex: 1,
    },
    header: {
      paddingHorizontal: 16,
      paddingBottom: 8,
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
      paddingTop: 28,
    },
    content: {
      gap: 10,
      maxWidth: 400,
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.6,
      marginBottom: 4,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.display ?? F.bold,
      fontSize: 32,
      letterSpacing: -0.8,
      lineHeight: 36,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
      marginBottom: 28,
      maxWidth: 280,
    },
    codeInput: {
      borderBottomColor: isDark ? "rgba(255,255,255,0.14)" : theme.colors.border,
      borderBottomWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 28,
      letterSpacing: 4,
      paddingBottom: 14,
      paddingTop: 4,
      textTransform: "uppercase",
    },
    codeInputFocused: {
      borderBottomColor: isDark ? "rgba(255,255,255,0.45)" : theme.colors.textPrimary,
    },
    footerSheet: {
      backgroundColor: isDark ? "#151517" : theme.colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      gap: 12,
      paddingHorizontal: 28,
      paddingTop: 18,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: "#FFFFFF",
      borderRadius: 4,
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
    textLink: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 40,
    },
    textLinkLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
    pressed: {
      opacity: 0.85,
    },
  });
};
