import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { getTheme, type ThemeMode } from "../../theme";

interface ProfileSectionProps {
  children: ReactNode;
  subtitle?: string | null;
  themeMode?: ThemeMode;
  title: string;
  /** Plain sections sit flush on the page background (no card chrome). */
  variant?: "card" | "plain" | "inset";
}

export function ProfileSection({
  children,
  subtitle,
  themeMode = "dark",
  title,
  variant = "card",
}: ProfileSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, variant);

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  variant: "card" | "plain" | "inset",
) =>
  StyleSheet.create({
    wrap: {
      ...(variant === "card"
        ? {
            borderRadius: 22,
            backgroundColor: theme.colors.surface,
            padding: 16,
            gap: 12,
            borderWidth: 1,
            borderColor:
              theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
            ...theme.shadows.softCard,
          }
        : variant === "inset"
          ? {
              borderRadius: 20,
              backgroundColor:
                theme.mode === "dark"
                  ? "rgba(0, 0, 0, 0.28)"
                  : "rgba(255, 255, 255, 0.82)",
              padding: 14,
              gap: 10,
              borderWidth: 1,
              borderColor: theme.colors.borderSoft,
            }
          : {
              gap: 0,
            }),
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: variant === "plain" ? 14 : 0,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: variant === "plain" ? 18 : 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
