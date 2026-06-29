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
      {conversion.bestFor.length > 0 ? (
        <View style={styles.fitBlock}>
          <Text style={styles.sectionLabel}>Best for</Text>
          <BulletList items={conversion.bestFor} theme={theme} positive />
        </View>
      ) : null}

      {conversion.showNotBestFor && conversion.notBestFor.length > 0 ? (
        <View style={styles.fitBlock}>
          <Text style={styles.sectionLabel}>Not best for</Text>
          <BulletList items={conversion.notBestFor} theme={theme} />
        </View>
      ) : null}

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

      {conversion.trustSignals.length > 0 ? (
        <View style={styles.trustSignalList}>
          {conversion.trustSignals.map((signal) => (
            <View key={signal} style={styles.trustSignalRow}>
              <Ionicons color={theme.colors.primary} name="checkmark" size={14} />
              <Text style={styles.trustSignalText}>{signal}</Text>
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

      {conversion.clientRequirements ? (
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Requirements</Text>
          <Text style={styles.bodyText}>{conversion.clientRequirements}</Text>
        </View>
      ) : null}

      {conversion.testimonials.length > 0 ? (
        <View style={styles.testimonialList}>
          {conversion.testimonials.map((item) => (
            <View key={`${item.author}-${item.quote.slice(0, 12)}`} style={styles.testimonialCard}>
              <Text style={styles.testimonialQuote}>"{item.quote}"</Text>
              <Text style={styles.testimonialAuthor}>— {item.author}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

function BulletList({
  items,
  theme,
  positive = false,
}: {
  items: string[];
  theme: ReturnType<typeof getTheme>;
  positive?: boolean;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.bulletList}>
      {items.map((item) => (
        <View key={item} style={styles.bulletRow}>
          <Ionicons
            color={positive ? theme.colors.success : theme.colors.textMuted}
            name={positive ? "checkmark" : "close"}
            size={14}
          />
          <Text style={styles.bulletText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    fitBlock: {
      marginTop: 24,
      gap: 8,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    bulletList: {
      gap: 8,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    bulletText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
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
    trustSignalList: {
      marginTop: 16,
      gap: 8,
    },
    trustSignalRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    trustSignalText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    testimonialList: {
      marginTop: 20,
      gap: 10,
    },
    testimonialCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 14,
      gap: 6,
    },
    testimonialQuote: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    testimonialAuthor: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    bodyText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
}
