import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../../theme";

export interface ProfileStat {
  key: string;
  label: string;
  value: string;
  icon: keyof typeof Ionicons.glyphMap;
}

interface ProfileStatsRowProps {
  stats: ProfileStat[];
  themeMode?: ThemeMode;
}

/** Strava-style row of stat tiles (total workouts, current streak, this week, best streak). */
export function ProfileStatsRow({ stats, themeMode = "dark" }: ProfileStatsRowProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.row}>
      {stats.map((stat) => (
        <View key={stat.key} style={styles.tile}>
          <View style={styles.iconWrap}>
            <Ionicons color={theme.colors.primary} name={stat.icon} size={16} />
          </View>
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
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: 10,
    },
    tile: {
      flex: 1,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingVertical: 14,
      paddingHorizontal: 8,
      alignItems: "center",
      gap: 4,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    iconWrap: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 2,
    },
    value: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
    },
    label: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textAlign: "center",
    },
  });
