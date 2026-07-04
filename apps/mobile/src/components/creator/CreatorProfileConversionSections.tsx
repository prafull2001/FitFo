import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  buildCreatorConversionProfile,
  type CreatorConversionProfile,
} from "../../lib/creatorProfileConversion";
import type { CreatorWorkoutCatalog } from "../../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../../theme";

type CreatorProfileConversionSectionsProps = {
  creator: CreatorWorkoutCatalog;
  conversion: CreatorConversionProfile;
  themeMode?: ThemeMode;
};

export function useCreatorConversionProfile(creator: CreatorWorkoutCatalog) {
  return buildCreatorConversionProfile(creator);
}

export function CreatorProfileConversionSections({
  conversion,
  themeMode = "dark",
}: CreatorProfileConversionSectionsProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <>
      {conversion.trustStats.length > 0 ? (
        <View style={styles.trustTable}>
          {conversion.trustStats.map((row, index) => (
            <View
              key={row.label}
              style={[styles.trustTableRow, index > 0 ? styles.trustTableRowBorder : null]}
            >
              <Text style={styles.trustTableLabel}>{row.label}</Text>
              <Text style={styles.trustTableValue}>{row.value}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {conversion.includes.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>What you get</Text>
          <View style={styles.includesList}>
            {conversion.includes.map((item) => (
              <View key={item} style={styles.includeRow}>
                <Ionicons color={theme.colors.primary} name="checkmark-circle" size={16} />
                <Text style={styles.includeText}>{item}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    card: {
      marginTop: 18,
      borderRadius: 20,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      padding: 16,
      gap: 12,
    },
    includesList: {
      gap: 10,
    },
    includeRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    includeText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    trustTable: {
      marginTop: 24,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      overflow: "hidden",
    },
    trustTableRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    trustTableRowBorder: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
    },
    trustTableLabel: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    trustTableValue: {
      color: theme.colors.primary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "right",
    },
  });
}
