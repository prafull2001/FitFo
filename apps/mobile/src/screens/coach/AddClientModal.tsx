import { useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { CoachApiError, addClient } from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;

interface AddClientModalProps {
  token: string;
  visible: boolean;
  onClose: () => void;
  onAdded: () => void;
  themeMode?: ThemeMode;
}

/** Manually add a client to the roster (`POST /coaching/clients`). */
export function AddClientModal({ token, visible, onClose, onAdded, themeMode = "dark" }: AddClientModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setEmail("");
    setPhone("");
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await addClient(token, {
        name: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      });
      reset();
      onAdded();
      onClose();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t add the client.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FitFoModal animationType="slide" transparent visible={visible} onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.backdropFill} onPress={close} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Add client</Text>
            <Pressable onPress={close} hitSlop={8}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <Field label="Name" value={name} onChange={setName} theme={theme} autoFocus />
          <Field label="Email" value={email} onChange={setEmail} theme={theme} keyboardType="email-address" />
          <Field label="Phone" value={phone} onChange={setPhone} theme={theme} keyboardType="phone-pad" />

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Pressable
            disabled={saving || !name.trim()}
            onPress={submit}
            style={({ pressed }) => [
              styles.submit,
              saving || !name.trim() ? styles.submitDisabled : null,
              pressed ? styles.pressed : null,
            ]}
          >
            {saving ? (
              <ActivityIndicator color={theme.colors.background} size="small" />
            ) : (
              <Text style={styles.submitText}>Add to roster</Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

function Field({
  label,
  value,
  onChange,
  theme,
  keyboardType,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  theme: Theme;
  keyboardType?: "default" | "email-address" | "phone-pad";
  autoFocus?: boolean;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        autoCapitalize={keyboardType === "email-address" ? "none" : "words"}
        autoFocus={autoFocus}
        keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
        keyboardType={keyboardType ?? "default"}
        onChangeText={onChange}
        placeholderTextColor={theme.colors.textMuted}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: "flex-end" },
    backdropFill: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.55)" },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      gap: 14,
      paddingBottom: 36,
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      backgroundColor: colors.borderSoft,
      borderRadius: 2,
      height: 4,
      marginBottom: 6,
      width: 40,
    },
    headerRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
    title: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 22, letterSpacing: -0.4 },
    field: { gap: 6 },
    fieldLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12, letterSpacing: 0.3 },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      minHeight: 48,
      paddingHorizontal: 12,
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    submit: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      justifyContent: "center",
      marginTop: 4,
      minHeight: 52,
    },
    submitDisabled: { opacity: 0.5 },
    submitText: { color: colors.background, fontFamily: F.black, fontSize: 16 },
    pressed: { opacity: 0.88 },
  });
}
