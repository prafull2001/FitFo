import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

interface CoachingClaimCodeFormProps {
  onClaimCode: (code: string) => Promise<void>;
  themeMode?: ThemeMode;
  /** Compact layout for discover header. */
  compact?: boolean;
}

export function CoachingClaimCodeForm({
  onClaimCode,
  themeMode = "dark",
  compact = false,
}: CoachingClaimCodeFormProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, compact);
  const [claimCode, setClaimCode] = useState("");
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const submitClaim = async () => {
    const code = claimCode.trim();
    if (!code || claimBusy) return;
    setClaimBusy(true);
    setClaimError(null);
    try {
      await onClaimCode(code);
      setClaimCode("");
    } catch (error) {
      setClaimError(
        error instanceof Error && error.message
          ? error.message
          : "That code didn't work. Check and retry.",
      );
    } finally {
      setClaimBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      {!compact ? (
        <View style={styles.copy}>
          <Text style={styles.label}>Access code</Text>
          <Text style={styles.hint}>From your coaching purchase</Text>
        </View>
      ) : null}

      <TextInput
        value={claimCode}
        onChangeText={(value) => setClaimCode(value.toUpperCase())}
        placeholder="XXXX-XXXX"
        placeholderTextColor={
          theme.mode === "dark" ? "rgba(255, 248, 245, 0.22)" : "rgba(22, 40, 103, 0.28)"
        }
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!claimBusy}
        style={styles.input}
        onSubmitEditing={() => void submitClaim()}
        returnKeyType="done"
      />

      <Pressable
        disabled={claimBusy || !claimCode.trim()}
        onPress={() => void submitClaim()}
        style={({ pressed }) => [
          styles.button,
          claimBusy || !claimCode.trim() ? styles.buttonDisabled : null,
          pressed && claimCode.trim() && !claimBusy ? styles.buttonPressed : null,
        ]}
      >
        {claimBusy ? (
          <ActivityIndicator
            color={theme.mode === "dark" ? "#150803" : "#FFFFFF"}
            size="small"
          />
        ) : (
          <Text style={styles.buttonText}>Unlock</Text>
        )}
      </Pressable>

      {claimError ? <Text style={styles.error}>{claimError}</Text> : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, compact: boolean) {
  return StyleSheet.create({
    root: {
      gap: compact ? 12 : 20,
    },
    copy: {
      gap: 6,
    },
    label: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: F.medium,
      letterSpacing: -0.2,
    },
    hint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    input: {
      height: compact ? 52 : 58,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(22, 40, 103, 0.14)",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.03)" : "rgba(255, 255, 255, 0.72)",
      paddingHorizontal: 18,
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: compact ? 20 : 22,
      letterSpacing: 5,
      textAlign: "center",
    },
    button: {
      height: compact ? 48 : 52,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    buttonPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.992 }],
    },
    buttonDisabled: { opacity: 0.34 },
    buttonText: {
      color: theme.mode === "dark" ? "#150803" : "#FFFFFF",
      fontSize: 15,
      fontFamily: F.bold,
      letterSpacing: 0.2,
    },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12,
      textAlign: "center",
      lineHeight: 17,
    },
  });
}
