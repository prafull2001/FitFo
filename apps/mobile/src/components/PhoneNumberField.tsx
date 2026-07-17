import { useMemo, useState } from "react";
import { FitFoModal } from "../lib/appInsets";
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "./LocalizedText";
import {
  applyPhoneInputChange,
  countryByCode,
  phonePlaceholder,
  PHONE_COUNTRIES,
  type Country,
} from "../lib/phoneInput";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

type PhoneNumberFieldProps = {
  countryCode: string;
  onCountryCodeChange: (code: string) => void;
  value: string;
  onChangeText: (value: string) => void;
  label?: string;
  themeMode?: ThemeMode;
  variant?: "default" | "auth";
  onFocus?: () => void;
};

export function PhoneNumberField({
  countryCode,
  onCountryCodeChange,
  value,
  onChangeText,
  label = "Phone Number",
  themeMode = "light",
  variant = "default",
  onFocus,
}: PhoneNumberFieldProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme, variant), [theme, variant]);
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

      <FitFoModal animationType="slide" transparent visible={pickerOpen}>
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
      </FitFoModal>
    </View>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  variant: "default" | "auth",
) {
  const isAuth = variant === "auth";
  const shellRadius = isAuth ? 4 : 16;
  const shellBorderWidth = isAuth ? 0 : 1;
  const shellMinHeight = isAuth ? 56 : undefined;
  const shellPaddingVertical = isAuth ? 0 : 14;

  return StyleSheet.create({
    fieldGroup: {
      gap: isAuth ? 7 : 8,
    },
    fieldLabel: isAuth
      ? {
          color: theme.colors.textMuted,
          fontFamily: F.bold,
          fontSize: 11,
          letterSpacing: 1.6,
          textTransform: "uppercase",
        }
      : {
          color: theme.colors.textSecondary,
          fontFamily: F.bold,
          fontSize: 13,
        },
    row: {
      flexDirection: "row",
      gap: 10,
    },
    countryBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: shellRadius,
      borderWidth: shellBorderWidth,
      flexDirection: "row",
      gap: 4,
      minHeight: shellMinHeight,
      minWidth: 96,
      paddingHorizontal: isAuth ? 12 : 10,
      paddingVertical: shellPaddingVertical,
    },
    countryFlag: {
      fontSize: 18,
    },
    countryDial: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: shellRadius,
      borderWidth: shellBorderWidth,
      flex: 1,
      flexDirection: "row",
      gap: 10,
      minHeight: shellMinHeight,
      paddingHorizontal: isAuth ? 16 : 14,
      paddingVertical: shellPaddingVertical,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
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
      fontFamily: F.bold,
      fontSize: 17,
      marginBottom: 12,
    },
    searchInput: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 16,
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
      fontFamily: F.regular,
      fontSize: 15,
    },
    countryRowDial: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    pressed: {
      opacity: 0.85,
    },
  });
}
