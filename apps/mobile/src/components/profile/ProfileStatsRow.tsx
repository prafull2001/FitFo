import { Fragment } from "react";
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
}

/** Flat stat row — value over label, no tiles or icons. */
export function ProfileStatsRow({ stats, themeMode = "dark" }: ProfileStatsRowProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.row}>
      {stats.map((stat, index) => (
        <Fragment key={stat.key}>
          {index > 0 ? <View style={styles.divider} /> : null}
          <View style={styles.cell}>
            <Text style={styles.value} numberOfLines={1}>
              {stat.value}
            </Text>
            <Text style={styles.label} numberOfLines={1}>
              {stat.label}
            </Text>
          </View>
        </Fragment>
      ))}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 0,
    },
    cell: {
      flex: 1,
      alignItems: "center",
      gap: 2,
    },
    divider: {
      width: StyleSheet.hairlineWidth,
      height: 28,
      backgroundColor: theme.colors.borderSoft,
    },
    value: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.4,
    },
    label: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
