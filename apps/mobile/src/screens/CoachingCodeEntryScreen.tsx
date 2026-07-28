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
      <View style={[styles.header, { paddingTop: topInset + 8 }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.headerSide,
            pressed && styles.headerSidePressed,
          ]}
        >
          <Ionicons
            color={theme.colors.textPrimary}
            name="chevron-back"
            size={26}
          />
        </Pressable>
        <View style={styles.headerSide} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.content}>
          <View style={styles.badge}>
            <Ionicons
              color={theme.colors.primary}
              name="ticket-outline"
              size={22}
            />
          </View>
          <Text style={styles.title}>Enter your coaching code</Text>
          <Text style={styles.subtitle}>
            Your coach sent you a code. Enter it to skip setup and go straight to
            your coach. You&apos;ll finish your intake once you&apos;re in.
          </Text>

          <View style={styles.codeInputShell}>
            <TextInput
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              maxLength={16}
              onChangeText={setCode}
              onSubmitEditing={handleSubmit}
              placeholder="ABCD-2345"
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="go"
              style={styles.codeInput}
              value={code}
            />
          </View>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canSubmit && styles.primaryButtonDisabled,
            pressed && canSubmit && styles.primaryButtonPressed,
          ]}
        >
          <Text style={styles.primaryButtonText}>Continue</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [
            styles.secondaryButton,
            pressed && styles.secondaryButtonPressed,
          ]}
        >
          <Text style={styles.secondaryButtonText}>
            I don&apos;t have a code
          </Text>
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
    headerSidePressed: {
      opacity: 0.65,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    content: {
      gap: 12,
    },
    badge: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceStrong,
      borderRadius: 24,
      height: 48,
      justifyContent: "center",
      width: 48,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 26,
      letterSpacing: -0.4,
      lineHeight: 30,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 21,
      marginBottom: 8,
    },
    codeInputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceStrong,
      borderColor: theme.colors.border,
      borderRadius: 14,
      borderWidth: 1.5,
      flexDirection: "row",
      minHeight: 56,
      paddingHorizontal: 16,
      ...theme.shadows.softCard,
    },
    codeInput: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: 1.2,
      minWidth: 0,
      paddingVertical: 12,
      textTransform: "uppercase",
    },
    footer: {
      gap: 10,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      justifyContent: "center",
      minHeight: 54,
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonPressed: {
      opacity: 0.85,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
    },
    secondaryButtonPressed: {
      opacity: 0.6,
    },
    secondaryButtonText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
  });
