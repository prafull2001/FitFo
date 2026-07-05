import { useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import {
  applyPhoneInputChange,
  countryByCode,
  phoneInputHint,
  phonePlaceholder,
  PHONE_COUNTRIES,
  type Country,
} from "../lib/phoneInput";
import { getTheme, type ThemeMode } from "../theme";

type PhoneNumberFieldProps = {
  countryCode: string;
  onCountryCodeChange: (code: string) => void;
  value: string;
  onChangeText: (value: string) => void;
  label?: string;
  themeMode?: ThemeMode;
  onFocus?: () => void;
};

export function PhoneNumberField({
  countryCode,
  onCountryCodeChange,
  value,
  onChangeText,
  label = "Phone Number",
  themeMode = "light",
  onFocus,
}: PhoneNumberFieldProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const country = countryByCode(countryCode);

  const handleChange = (text: string) => {
    const next = applyPhoneInputChange(text, countryCode);
    if (next.countryCode !== countryCode) {
      onCountryCodeChange(next.countryCode);
    }
    onChangeText(next.localNumber);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return PHONE_COUNTRIES;
    }
    return PHONE_COUNTRIES.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.dial.includes(q.replace("+", "")) ||
        entry.code.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setPickerOpen(true)}
          style={({ pressed }) => [styles.countryBtn, pressed && styles.pressed]}
        >
          <Text translate={false} style={styles.countryFlag}>
            {country.flag}
          </Text>
          <Text translate={false} style={styles.countryDial}>
            +{country.dial}
          </Text>
          <Ionicons color={theme.colors.textSecondary} name="chevron-down" size={14} />
        </Pressable>
        <View style={styles.inputShell}>
          <Ionicons color={theme.colors.primary} name="call-outline" size={18} />
          <TextInput
            autoCapitalize="none"
            keyboardType="phone-pad"
            onChangeText={handleChange}
            onFocus={onFocus}
            placeholder={phonePlaceholder(countryCode)}
            placeholderTextColor={theme.colors.textMuted}
            style={styles.input}
            textContentType="telephoneNumber"
            value={value}
          />
        </View>
      </View>
      <Text style={styles.hint}>{phoneInputHint(countryCode)}</Text>

      <Modal animationType="slide" transparent visible={pickerOpen}>
        <Pressable style={styles.modalBackdrop} onPress={() => setPickerOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            <Text style={styles.modalTitle}>Country code</Text>
            <TextInput
              autoCapitalize="none"
              onChangeText={setQuery}
              placeholder="Search country"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.searchInput}
              value={query}
            />
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.code}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }: { item: Country }) => (
                <Pressable
                  onPress={() => {
                    onCountryCodeChange(item.code);
                    setPickerOpen(false);
                    setQuery("");
                  }}
                  style={({ pressed }) => [
                    styles.countryRow,
                    item.code === countryCode && styles.countryRowSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text translate={false} style={styles.countryRowFlag}>
                    {item.flag}
                  </Text>
                  <Text style={styles.countryRowName}>{item.name}</Text>
                  <Text translate={false} style={styles.countryRowDial}>
                    +{item.dial}
                  </Text>
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    fieldGroup: {
      gap: 8,
    },
    fieldLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
    },
    row: {
      flexDirection: "row",
      gap: 10,
    },
    countryBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 4,
      minWidth: 96,
      paddingHorizontal: 10,
      paddingVertical: 14,
    },
    countryFlag: {
      fontSize: 18,
    },
    countryDial: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "600",
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      flex: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontSize: 16,
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 15,
    },
    modalBackdrop: {
      backgroundColor: "rgba(0,0,0,0.45)",
      flex: 1,
      justifyContent: "flex-end",
    },
    modalSheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      maxHeight: "70%",
      paddingBottom: 24,
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontWeight: "700",
      marginBottom: 12,
    },
    searchInput: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      marginBottom: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    countryRow: {
      alignItems: "center",
      borderRadius: 12,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 8,
      paddingVertical: 12,
    },
    countryRowSelected: {
      backgroundColor: theme.colors.surfaceStrong,
    },
    countryRowFlag: {
      fontSize: 20,
      width: 28,
    },
    countryRowName: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontSize: 15,
    },
    countryRowDial: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontWeight: "600",
    },
    pressed: {
      opacity: 0.85,
    },
  });
}
