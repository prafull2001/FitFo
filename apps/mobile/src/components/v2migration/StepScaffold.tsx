import type { ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useScreenTopInset } from "../../lib/appInsets";
import { getTheme, type ThemeMode } from "../../theme";

type IoniconName = React.ComponentProps<typeof Ionicons>["name"];

/** Segmented progress indicator: `current` of `total` segments filled. */
export function WizardProgress({
  current,
  themeMode = "dark",
  total,
}: {
  current: number;
  themeMode?: ThemeMode;
  total: number;
}) {
  const theme = getTheme(themeMode);
  return (
    <View style={progressStyles.row} accessibilityRole="progressbar">
      {Array.from({ length: total }).map((_, index) => (
        <View
          key={index}
          style={[
            progressStyles.segment,
            {
              backgroundColor:
                index < current ? theme.colors.primary : theme.colors.surfaceMuted,
            },
          ]}
        />
      ))}
    </View>
  );
}

const progressStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  segment: {
    flex: 1,
    height: 4,
    borderRadius: 999,
  },
});

/** Labeled numeric input used by the birthday and measurements steps. */
export function StatField({
  decimal = false,
  label,
  onChange,
  placeholder,
  suffix,
  themeMode = "dark",
  value,
}: {
  decimal?: boolean;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  suffix?: string;
  themeMode?: ThemeMode;
  value: string;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const sanitize = (raw: string) => {
    if (decimal) {
      const cleaned = raw.replace(/[^0-9.]/g, "");
      const firstDot = cleaned.indexOf(".");
      if (firstDot === -1) {
        return cleaned;
      }
      // Keep only the first decimal point.
      return (
        cleaned.slice(0, firstDot + 1) +
        cleaned.slice(firstDot + 1).replace(/\./g, "")
      );
    }
    return raw.replace(/[^0-9]/g, "");
  };

  return (
    <View style={styles.statField}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statInputShell}>
        <TextInput
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          keyboardType={decimal ? "decimal-pad" : "number-pad"}
          onChangeText={(raw) => onChange(sanitize(raw))}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.textMuted}
          style={styles.statInput}
          value={value}
        />
        {suffix ? <Text style={styles.statSuffix}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

interface StepScaffoldProps {
  cardStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  current: number;
  error?: string | null;
  eyebrow?: string;
  icon?: IoniconName;
  isSubmitting?: boolean;
  onBack?: () => void;
  onPrimary: () => void;
  onSkip?: () => void;
  primaryDisabled?: boolean;
  primaryLabel?: string;
  skipLabel?: string;
  subtitle?: string;
  subtitleStyle?: StyleProp<TextStyle>;
  headerStyle?: StyleProp<ViewStyle>;
  themeMode?: ThemeMode;
  title: string;
  titleStyle?: StyleProp<TextStyle>;
  total: number;
}

/** Shared chrome for every wizard step: progress + back/skip + card + CTA. */
export function StepScaffold({
  cardStyle,
  children,
  contentContainerStyle,
  current,
  error,
  eyebrow,
  icon,
  isSubmitting = false,
  onBack,
  onPrimary,
  onSkip,
  primaryDisabled = false,
  primaryLabel = "Continue",
  skipLabel = "Skip",
  subtitle,
  subtitleStyle,
  headerStyle,
  themeMode = "dark",
  title,
  titleStyle,
  total,
}: StepScaffoldProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(Platform.OS === "ios" ? 16 : 24);
  const disabled = primaryDisabled || isSubmitting;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      <View style={[styles.headerRow, { paddingTop: topInset }]}>
        <Pressable
          accessibilityLabel="Go back"
          accessibilityRole="button"
          disabled={!onBack || isSubmitting}
          hitSlop={10}
          onPress={onBack}
          style={[styles.headerButton, !onBack && styles.headerButtonHidden]}
        >
          <Ionicons color={theme.colors.textSecondary} name="chevron-back" size={22} />
        </Pressable>
        <WizardProgress current={current} themeMode={themeMode} total={total} />
        {onSkip ? (
          <Pressable
            accessibilityLabel={skipLabel}
            accessibilityRole="button"
            disabled={isSubmitting}
            hitSlop={10}
            onPress={onSkip}
            style={({ pressed }) => [
              styles.skipButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.skipText}>{skipLabel}</Text>
          </Pressable>
        ) : (
          <View style={styles.headerButton} />
        )}
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, cardStyle]}>
          {icon ? (
            <View style={styles.iconShell}>
              <Ionicons color={theme.colors.primary} name={icon} size={28} />
            </View>
          ) : null}
          <View style={[styles.headerCopy, headerStyle]}>
            {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
            <Text style={[styles.title, titleStyle]}>{title}</Text>
            {subtitle ? <Text style={[styles.subtitle, subtitleStyle]}>{subtitle}</Text> : null}
          </View>

          {children}

          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            onPress={onPrimary}
            style={({ pressed }) => [
              styles.button,
              disabled && styles.buttonDisabled,
              pressed && !disabled && styles.pressed,
            ]}
          >
            {isSubmitting ? (
              <ActivityIndicator color={theme.colors.surface} size="small" />
            ) : (
              <>
                <Text style={styles.buttonText}>{primaryLabel}</Text>
                <Ionicons
                  color={theme.colors.surface}
                  name="arrow-forward"
                  size={18}
                />
              </>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 20,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingBottom: 8,
    },
    headerButton: {
      width: 42,
      height: 42,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    headerButtonHidden: {
      opacity: 0,
    },
    skipButton: {
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    skipText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    pressed: {
      opacity: 0.85,
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingVertical: 16,
    },
    card: {
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 24,
      gap: 14,
      ...theme.shadows.card,
    },
    iconShell: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    headerCopy: {
      gap: 8,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.6,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 34,
      fontFamily: "ClashDisplay-Semibold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    statField: {
      flex: 1,
      gap: 6,
    },
    statLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
      letterSpacing: 0.6,
    },
    statInputShell: {
      minHeight: 54,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      gap: 6,
    },
    statInput: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      paddingVertical: 10,
    },
    statSuffix: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    errorCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.errorSoft,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    button: {
      minHeight: 54,
      borderRadius: 18,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      ...theme.shadows.primary,
    },
    buttonDisabled: {
      opacity: 0.5,
    },
    buttonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
