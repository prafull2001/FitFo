import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { getTheme, type ThemeMode } from "../../theme";

interface ProfileSectionProps {
  children: ReactNode;
  subtitle?: string | null;
  themeMode?: ThemeMode;
  title: string;
}

export function ProfileSection({
  children,
  subtitle,
  themeMode = "dark",
  title,
}: ProfileSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 16,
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
