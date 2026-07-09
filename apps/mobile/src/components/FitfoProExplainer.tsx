import { View, StyleSheet } from "react-native";
import { Text } from "./LocalizedText";
import { FREE_VS_PRO_ROWS, type ProPitch } from "../lib/fitfoProContent";
import { getTheme, type ThemeMode } from "../theme";

interface FitfoProExplainerProps {
  pitch: ProPitch;
  themeMode?: ThemeMode;
  /** When false, hides the free vs Pro table (e.g. manage-subscription flow). */
  showComparison?: boolean;
  /** When false, hides the highlight pitch card (e.g. when shown above plans). */
  showHighlight?: boolean;
}

export function FitfoProExplainer({
  pitch,
  themeMode = "dark",
  showComparison = true,
  showHighlight = true,
}: FitfoProExplainerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.root}>
      {showHighlight && pitch.highlightTitle && pitch.highlightBody ? (
        <View style={styles.highlightCard}>
          <Text style={styles.highlightTitle}>{pitch.highlightTitle}</Text>
          <Text style={styles.highlightBody}>{pitch.highlightBody}</Text>
        </View>
      ) : null}

      {showComparison ? (
        <>
          <Text style={styles.sectionLabel}>Free vs Pro</Text>
          <View style={styles.compareCard}>
            <View pointerEvents="none" style={styles.proColumnStripe} />
            <View style={styles.tableHeader}>
              <View style={styles.featureHeaderCell} />
              <Text style={styles.freeHeaderCell}>Free</Text>
              <View style={styles.proColumnWrap}>
                <Text style={styles.proHeaderCell}>Pro</Text>
              </View>
            </View>
            {FREE_VS_PRO_ROWS.map((row, index) => (
              <View
                key={row.label}
                style={[
                  styles.tableRow,
                  index === FREE_VS_PRO_ROWS.length - 1 ? styles.tableRowLast : null,
                ]}
              >
                <Text numberOfLines={2} style={styles.featureCell}>
                  {row.label}
                </Text>
                <Text numberOfLines={2} style={styles.freeCell}>
                  {row.free}
                </Text>
                <View style={styles.proColumnWrap}>
                  <Text numberOfLines={2} style={styles.proCell}>
                    {row.pro}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

const PRO_COLUMN_WIDTH = "36%";
const FREE_COLUMN_WIDTH = "22%";

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      gap: 10,
    },
    highlightCard: {
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 4,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.35)"
          : "rgba(71, 88, 240, 0.28)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(71, 88, 240, 0.06)",
    },
    highlightTitle: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    highlightBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 10.5,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    compareCard: {
      borderRadius: 14,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      position: "relative",
    },
    proColumnStripe: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.07)"
          : "rgba(71, 88, 240, 0.06)",
      bottom: 0,
      position: "absolute",
      right: 0,
      top: 0,
      width: PRO_COLUMN_WIDTH,
    },
    tableHeader: {
      alignItems: "flex-start",
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    featureHeaderCell: {
      flex: 1,
      minWidth: 0,
    },
    freeHeaderCell: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.7,
      paddingRight: 6,
      textAlign: "center",
      textTransform: "uppercase",
      width: FREE_COLUMN_WIDTH,
    },
    proColumnWrap: {
      justifyContent: "center",
      minHeight: 16,
      paddingLeft: 14,
      paddingRight: 8,
      width: PRO_COLUMN_WIDTH,
    },
    proHeaderCell: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.7,
      textAlign: "left",
      textTransform: "uppercase",
    },
    tableRow: {
      alignItems: "flex-start",
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      minHeight: 36,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    tableRowLast: {
      borderBottomWidth: 0,
    },
    featureCell: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 12.5,
      fontWeight: "700",
      letterSpacing: -0.1,
      lineHeight: 16,
      minWidth: 0,
      paddingRight: 6,
      paddingTop: 1,
    },
    freeCell: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 12,
      fontWeight: "600",
      lineHeight: 15,
      paddingRight: 6,
      paddingTop: 1,
      textAlign: "center",
      width: FREE_COLUMN_WIDTH,
    },
    proCell: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 11.5,
      fontWeight: "700",
      lineHeight: 15,
      textAlign: "left",
    },
  });
