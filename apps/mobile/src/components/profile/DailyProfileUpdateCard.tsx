import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { DailyProfileUpdate, DailyProfileUpdateTone } from "../../lib/dailyProfileUpdate";
import { getTheme, type ThemeMode } from "../../theme";

function toneIcon(tone: DailyProfileUpdateTone): keyof typeof Ionicons.glyphMap {
  switch (tone) {
    case "warning":
      return "alert-circle-outline";
    case "celebration":
      return "flame-outline";
    default:
      return "trending-up-outline";
  }
}

function toneColor(
  tone: DailyProfileUpdateTone,
  theme: ReturnType<typeof getTheme>,
): string {
  switch (tone) {
    case "warning":
      return theme.colors.warning ?? theme.colors.primaryBright;
    case "celebration":
      return theme.colors.primaryBright;
    default:
      return theme.colors.textSecondary;
  }
}

interface DailyProfileUpdateCardProps {
  update: DailyProfileUpdate;
  themeMode?: ThemeMode;
}

export function DailyProfileUpdateCard({
  update,
  themeMode = "dark",
}: DailyProfileUpdateCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = toneColor(update.tone, theme);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.eyebrow}>Today&apos;s update</Text>
        <Text style={styles.dayLabel}>{update.dayLabel}</Text>
      </View>

      <View style={styles.headlineRow}>
        <Ionicons color={accent} name={toneIcon(update.tone)} size={18} />
        <Text style={styles.headline}>{update.headline}</Text>
      </View>

      <Text style={styles.body}>{update.body}</Text>

      {update.bullets.length > 0 ? (
        <View style={styles.bulletList}>
          {update.bullets.map((bullet, index) => (
            <View key={`${bullet.text}-${index}`} style={styles.bulletRow}>
              <Ionicons
                color={toneColor(bullet.tone, theme)}
                name={toneIcon(bullet.tone)}
                size={15}
              />
              <Text style={styles.bulletText}>{bullet.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";

  return StyleSheet.create({
    card: {
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 14,
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255, 111, 34, 0.28)" : theme.colors.borderSoft,
      gap: 8,
      ...theme.shadows.softCard,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    eyebrow: {
      color: theme.colors.primaryBright,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    dayLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
    },
    headlineRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    headline: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.2,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
    },
    bulletList: {
      gap: 8,
      marginTop: 2,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    bulletText: {
      flex: 1,
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
  });
}
