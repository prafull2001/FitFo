import { View, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "./LocalizedText";
import {
  FREE_VS_PRO_ROWS,
  orderFeatureCards,
  type ProFeatureCard,
  type ProPitch,
} from "../lib/fitfoProContent";
import { getTheme, type ThemeMode } from "../theme";

interface FitfoProExplainerProps {
  pitch: ProPitch;
  themeMode?: ThemeMode;
  /** When false, hides the free vs Pro table (e.g. manage-subscription flow). */
  showComparison?: boolean;
}

function FeatureCard({
  card,
  featured,
  themeMode = "dark",
}: {
  card: ProFeatureCard;
  featured?: boolean;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={[styles.featureCard, featured ? styles.featureCardFeatured : null]}>
      <View
        style={[
          styles.featureIconWrap,
          featured ? styles.featureIconWrapFeatured : null,
        ]}
      >
        <Ionicons
          color={theme.colors.primary}
          name={card.icon}
          size={18}
        />
      </View>
      <Text style={styles.featureTitle}>{card.title}</Text>
      <Text style={styles.featureDescription}>{card.description}</Text>
    </View>
  );
}

export function FitfoProExplainer({
  pitch,
  themeMode = "dark",
  showComparison = true,
}: FitfoProExplainerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const spotlight = new Set(pitch.spotlightIds ?? []);
  const cards = orderFeatureCards(pitch.spotlightIds);

  return (
    <View style={styles.root}>
      {pitch.highlightTitle && pitch.highlightBody ? (
        <View style={styles.highlightCard}>
          <View style={styles.highlightHeader}>
            <Ionicons color={theme.colors.primary} name="sparkles" size={16} />
            <Text style={styles.highlightTitle}>{pitch.highlightTitle}</Text>
          </View>
          <Text style={styles.highlightBody}>{pitch.highlightBody}</Text>
        </View>
      ) : null}

      <Text style={styles.sectionLabel}>Everything you unlock</Text>
      <View style={styles.featureGrid}>
        {cards.map((card) => (
          <FeatureCard
            key={card.id}
            card={card}
            featured={spotlight.has(card.id)}
            themeMode={themeMode}
          />
        ))}
      </View>

      {showComparison ? (
        <>
          <Text style={styles.sectionLabel}>Free vs Pro</Text>
          <View style={styles.compareCard}>
            <View style={styles.compareHeaderRow}>
              <Text style={[styles.compareHeaderCell, styles.compareFeatureCol]}>
                Feature
              </Text>
              <Text style={styles.compareHeaderCell}>Free</Text>
              <Text style={[styles.compareHeaderCell, styles.compareProCol]}>
                Pro
              </Text>
            </View>
            {FREE_VS_PRO_ROWS.map((row, index) => (
              <View
                key={row.label}
                style={[
                  styles.compareRow,
                  index === FREE_VS_PRO_ROWS.length - 1
                    ? styles.compareRowLast
                    : null,
                ]}
              >
                <Text style={[styles.compareFeature, styles.compareFeatureCol]}>
                  {row.label}
                </Text>
                <Text style={styles.compareFree}>{row.free}</Text>
                <Text style={[styles.comparePro, styles.compareProCol]}>
                  {row.pro}
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}

      <View style={styles.socialProof}>
        <Ionicons color={theme.colors.primary} name="people-outline" size={16} />
        <Text style={styles.socialProofText}>
          Built for lifters who finish what they save — import once, train it for real.
        </Text>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      gap: 12,
    },
    highlightCard: {
      borderRadius: 18,
      padding: 16,
      gap: 8,
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.45)"
          : "rgba(71, 88, 240, 0.35)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
    },
    highlightHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    highlightTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    highlightBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.3,
      textTransform: "uppercase",
      marginTop: 2,
    },
    featureGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    featureCard: {
      width: "48%",
      flexGrow: 1,
      minWidth: 148,
      borderRadius: 16,
      padding: 12,
      gap: 6,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    featureCardFeatured: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.42)"
          : "rgba(71, 88, 240, 0.32)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(71, 88, 240, 0.06)",
    },
    featureIconWrap: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    featureIconWrapFeatured: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
    },
    featureTitle: {
      color: theme.colors.textPrimary,
      fontSize: 13.5,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    featureDescription: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    compareCard: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    compareHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    compareHeaderCell: {
      flex: 1,
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
      textTransform: "uppercase",
      textAlign: "center",
    },
    compareFeatureCol: {
      flex: 1.35,
      textAlign: "left",
    },
    compareProCol: {
      color: theme.colors.primary,
    },
    compareRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    compareRowLast: {
      borderBottomWidth: 0,
    },
    compareFeature: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    compareFree: {
      flex: 1,
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
    comparePro: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    socialProof: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(71, 88, 240, 0.06)",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    socialProofText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
  });
