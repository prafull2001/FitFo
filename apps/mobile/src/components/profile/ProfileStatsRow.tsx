import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { getTheme, type ThemeMode } from "../../theme";

export interface ProfileStat {
  key: string;
  label: string;
  value: string;
}

interface ProfileStatsRowProps {
  stats: ProfileStat[];
  themeMode?: ThemeMode;
  /** Sits beside the avatar in the Instagram-style profile header. */
  variant?: "card" | "inline";
}

/** Flat stat row — value over label, no tiles or icons. */
export function ProfileStatsRow({
  stats,
  themeMode = "dark",
  variant = "card",
}: ProfileStatsRowProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, variant);

  const content = (
    <View style={styles.row}>
      {stats.map((stat) => (
        <View key={stat.key} style={styles.cell}>
          <Text style={styles.value} numberOfLines={1}>
            {stat.value}
          </Text>
          <Text style={styles.label} numberOfLines={1}>
            {stat.label}
          </Text>
        </View>
      ))}
    </View>
  );

  if (variant === "inline") {
    return <View style={styles.inlineShell}>{content}</View>;
  }

  return content;
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  variant: "card" | "inline",
) =>
  StyleSheet.create({
    inlineShell: {
      alignSelf: "flex-end",
      borderRadius: 11,
      paddingHorizontal: 7,
      paddingVertical: 6,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : theme.colors.borderSoft,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: variant === "inline" ? "flex-end" : "flex-start",
      gap: variant === "inline" ? 9 : 0,
      paddingHorizontal: variant === "inline" ? 0 : 8,
      paddingVertical: variant === "inline" ? 0 : 16,
    },
    cell: {
      ...(variant === "inline"
        ? {
            minWidth: 46,
            alignItems: "center" as const,
          }
        : {
            flex: 1,
            alignItems: "center" as const,
            minWidth: 0,
          }),
      gap: variant === "inline" ? 2 : 4,
    },
    value: {
      color: theme.colors.textPrimary,
      fontSize: variant === "inline" ? 17 : 20,
      lineHeight: variant === "inline" ? 19 : 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: variant === "inline" ? -0.55 : -0.5,
    },
    label: {
      color: variant === "inline" ? theme.colors.textMuted : theme.colors.textMuted,
      fontSize: variant === "inline" ? 10 : 11,
      lineHeight: variant === "inline" ? 12 : 14,
      fontFamily: variant === "inline" ? "Satoshi-Medium" : "Satoshi-Bold",
      fontWeight: variant === "inline" ? "500" : "700",
      letterSpacing: variant === "inline" ? -0.05 : 0.2,
      textAlign: "center",
      textTransform: variant === "inline" ? "none" : "uppercase",
    },
  });
