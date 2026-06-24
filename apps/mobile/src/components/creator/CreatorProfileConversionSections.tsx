import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  buildCreatorConversionProfile,
  resolveProgramWorkoutId,
  type CreatorConversionProfile,
  type CreatorProgramOffer,
} from "../../lib/creatorProfileConversion";
import type { CreatorWorkoutCatalog } from "../../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../../theme";

type CreatorProfileConversionSectionsProps = {
  creator: CreatorWorkoutCatalog;
  conversion: CreatorConversionProfile;
  themeMode?: ThemeMode;
  onStartProgram: (workoutId: string | null) => void;
};

export function useCreatorConversionProfile(creator: CreatorWorkoutCatalog) {
  return buildCreatorConversionProfile(creator);
}

export function CreatorProfileConversionSections({
  creator,
  conversion,
  themeMode = "dark",
  onStartProgram,
}: CreatorProfileConversionSectionsProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <>
      <View style={styles.fitBlock}>
        <Text style={styles.sectionLabel}>Best for</Text>
        <BulletList items={conversion.bestFor} theme={theme} positive />
        <Text style={[styles.sectionLabel, styles.sectionLabelSpaced]}>Not best for</Text>
        <BulletList items={conversion.notBestFor} theme={theme} />
      </View>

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

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>Why trust {creator.name.split(" ")[0]}</Text>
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
              <View key={signal} style={styles.trustSignalChip}>
                <Ionicons color={theme.colors.primary} name="shield-checkmark" size={13} />
                <Text style={styles.trustSignalText}>{signal}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={styles.testimonialList}>
          {conversion.testimonials.map((item) => (
            <View key={`${item.author}-${item.quote.slice(0, 12)}`} style={styles.testimonialCard}>
              <Text style={styles.testimonialQuote}>"{item.quote}"</Text>
              <Text style={styles.testimonialAuthor}>— {item.author}</Text>
            </View>
          ))}
        </View>
      </View>

      <Text style={[styles.sectionLabel, styles.sectionHeading]}>
        {conversion.programsSectionTitle}
      </Text>

      <View style={styles.programList}>
        {conversion.programOffers.map((offer) => (
          <ProgramOfferCard
            key={offer.id}
            offer={offer}
            creator={creator}
            theme={theme}
            onStart={() =>
              onStartProgram(resolveProgramWorkoutId(offer, creator))
            }
          />
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>After you join</Text>
        <Text style={styles.bodyText}>{conversion.afterJoinText}</Text>
        <View style={styles.offerPill}>
          <Text style={styles.offerPillText}>{conversion.offerLabel}</Text>
        </View>
      </View>
    </>
  );
}

function ProgramOfferCard({
  offer,
  creator,
  theme,
  onStart,
}: {
  offer: CreatorProgramOffer;
  creator: CreatorWorkoutCatalog;
  theme: ReturnType<typeof getTheme>;
  onStart: () => void;
}) {
  const styles = createStyles(theme);
  // A bundled workout = "Start Program" (in-app). No workout = a coaching coach,
  // so the CTA sells the vibe here and hands off to the web checkout.
  const hasWorkout = Boolean(resolveProgramWorkoutId(offer, creator));

  return (
    <View style={[styles.programCard, offer.recommended ? styles.programCardFeatured : null]}>
      {offer.recommended ? (
        <View style={styles.recommendedBadge}>
          <Text style={styles.recommendedBadgeText}>Recommended</Text>
        </View>
      ) : null}
      <Text style={styles.programTitle}>{offer.title}</Text>
      <Text style={styles.programSubtitle}>{offer.subtitle}</Text>
      <Text style={styles.programDescription}>{offer.description}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={hasWorkout ? `Start ${offer.title}` : `Get coaching from ${creator.name}`}
        onPress={onStart}
        style={({ pressed }) => [
          styles.programCta,
          pressed ? styles.pressed : null,
        ]}
      >
        <Text style={styles.programCtaText}>
          {hasWorkout ? "Start Program" : "Get coaching"}
        </Text>
      </Pressable>
    </View>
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
    sectionLabelSpaced: {
      marginTop: 10,
    },
    sectionHeading: {
      marginTop: 28,
      marginBottom: 12,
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
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    trustSignalChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    trustSignalText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    testimonialList: {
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
    programList: {
      gap: 12,
    },
    programCard: {
      borderRadius: 20,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      padding: 16,
      gap: 6,
    },
    programCardFeatured: {
      borderColor: theme.colors.primary,
      borderWidth: 1.5,
    },
    recommendedBadge: {
      alignSelf: "flex-start",
      borderRadius: 999,
      backgroundColor: "rgba(255, 111, 34, 0.14)",
      paddingHorizontal: 10,
      paddingVertical: 5,
      marginBottom: 4,
    },
    recommendedBadgeText: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    programTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    programSubtitle: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    programDescription: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 2,
      marginBottom: 8,
    },
    programCta: {
      alignSelf: "flex-start",
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    programCtaDisabled: {
      opacity: 0.45,
    },
    programCtaText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    bodyText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    offerPill: {
      alignSelf: "flex-start",
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    offerPillText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    pressed: {
      opacity: 0.86,
    },
  });
}
