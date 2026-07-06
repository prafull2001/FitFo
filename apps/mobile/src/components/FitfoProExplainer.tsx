import { View, StyleSheet } from "react-native";
import { Text } from "./LocalizedText";
import { FREE_VS_PRO_ROWS, type ProPitch } from "../lib/fitfoProContent";
import { getTheme, type ThemeMode } from "../theme";

interface FitfoProExplainerProps {
  pitch: ProPitch;
  themeMode?: ThemeMode;
  /** When false, hides the free vs Pro table (e.g. manage-subscription flow). */
  showComparison?: boolean;
}

export function FitfoProExplainer({
  pitch,
  themeMode = "dark",
  showComparison = true,
}: FitfoProExplainerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.root}>
      {pitch.highlightTitle && pitch.highlightBody ? (
        <View style={styles.highlightCard}>
          <Text style={styles.highlightTitle}>{pitch.highlightTitle}</Text>
          <Text style={styles.highlightBody}>{pitch.highlightBody}</Text>
        </View>
      ) : null}

      {showComparison ? (
        <>
          <Text style={styles.sectionLabel}>Free vs Pro</Text>
          <View style={styles.compareCard}>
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
                <Text style={styles.compareFeature}>{row.label}</Text>
                <View style={styles.tierRow}>
                  <View style={styles.tierPill}>
                    <Text style={styles.tierLabel}>Free</Text>
                    <Text numberOfLines={2} style={styles.tierFreeValue}>
                      {row.free}
                    </Text>
                  </View>
                  <View style={styles.tierPillPro}>
                    <Text style={styles.tierLabelPro}>Pro</Text>
                    <Text numberOfLines={2} style={styles.tierProValue}>
                      {row.pro}
                    </Text>
                  </View>
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}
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
    compareCard: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 4,
    },
    compareRow: {
      gap: 8,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    compareRowLast: {
      borderBottomWidth: 0,
    },
    compareFeature: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    tierRow: {
      flexDirection: "row",
      gap: 8,
    },
    tierPill: {
      flex: 1,
      gap: 2,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    tierPillPro: {
      flex: 1,
      gap: 2,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(71, 88, 240, 0.22)",
    },
    tierLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    tierLabelPro: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    tierFreeValue: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    tierProValue: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
