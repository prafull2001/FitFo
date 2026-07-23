import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { getTheme, type ThemeMode } from "../theme";

/** TCPA / carrier registration consent copy — keep in sync with API audit logs. */
export const SMS_MARKETING_CONSENT_TEXT =
  "I agree to receive SMS authentication codes, account notifications, and promotional updates from FitFo. Message and data rates may apply. Reply STOP to opt out.";

export function SmsMarketingConsentCheckbox({
  checked,
  onToggle,
  disabled = false,
  themeMode = "dark",
}: {
  checked: boolean;
  onToggle: (next: boolean) => void;
  disabled?: boolean;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onToggle(!checked)}
      style={styles.row}
    >
      <View style={[styles.box, checked ? styles.boxChecked : null]}>
        {checked ? (
          <Ionicons color={theme.colors.surface} name="checkmark" size={14} />
        ) : null}
      </View>
      <Text style={styles.label}>{SMS_MARKETING_CONSENT_TEXT}</Text>
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
    },
    box: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 2,
      flexShrink: 0,
    },
    boxChecked: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    label: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
    },
  });
