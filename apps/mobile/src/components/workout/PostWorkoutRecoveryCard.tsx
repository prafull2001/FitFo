import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { ProBadge } from "../ProLock";
import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { PostWorkoutRecoveryPlan, RecoveryTipCategory } from "../../lib/workoutRecoveryTips";
import { getTheme, type ThemeMode } from "../../theme";

interface PostWorkoutRecoveryCardProps {
  plan: PostWorkoutRecoveryPlan;
  onOpenRecovery?: () => void;
  onSeePersonalizedTips?: () => void;
  showPersonalizedTipsLock?: boolean;
  hideHeader?: boolean;
  themeMode?: ThemeMode;
}

function tipIcon(category: RecoveryTipCategory): keyof typeof Ionicons.glyphMap {
  switch (category) {
    case "stretch":
      return "body-outline";
    case "nutrition":
      return "nutrition-outline";
    case "hydrate":
      return "water-outline";
    case "sleep":
      return "moon-outline";
    case "mobility":
      return "walk-outline";
  }
}

export function PostWorkoutRecoveryCard({
  plan,
  onOpenRecovery,
  onSeePersonalizedTips,
  showPersonalizedTipsLock = false,
  hideHeader = false,
  themeMode = "dark",
}: PostWorkoutRecoveryCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.card}>
      {hideHeader ? (
        onOpenRecovery ? (
          <View style={styles.compactHeaderRow}>
            <Text numberOfLines={1} style={styles.compactTitle}>
              {plan.focusLabel}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={onOpenRecovery}
              style={({ pressed }) => [
                styles.linkButton,
                pressed ? styles.linkButtonPressed : null,
              ]}
            >
              <Text style={styles.linkButtonText}>Recovery map</Text>
              <Ionicons color={theme.colors.primary} name="chevron-forward" size={14} />
            </Pressable>
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.compactTitle}>
            {plan.focusLabel}
          </Text>
        )
      ) : (
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>Recovery</Text>
            <Text style={styles.title}>{plan.focusLabel}</Text>
          </View>
          {onOpenRecovery ? (
            <Pressable
              accessibilityRole="button"
              onPress={onOpenRecovery}
              style={({ pressed }) => [
                styles.linkButton,
                pressed ? styles.linkButtonPressed : null,
              ]}
            >
              <Text style={styles.linkButtonText}>Recovery map</Text>
              <Ionicons color={theme.colors.primary} name="chevron-forward" size={14} />
            </Pressable>
          ) : null}
        </View>
      )}

      <View style={[styles.tipList, hideHeader ? styles.tipListCompact : null]}>
        {plan.tips.map((tip, index) => (
          <View
            key={tip.id}
            style={[styles.tipRow, index > 0 ? styles.tipRowBorder : null]}
          >
            <View style={styles.iconWrap}>
              <Ionicons color={theme.colors.primary} name={tipIcon(tip.category)} size={16} />
            </View>
            <View style={styles.tipCopy}>
              <Text style={styles.tipTitle}>{tip.title}</Text>
              <Text style={styles.tipBody}>{tip.body}</Text>
            </View>
          </View>
        ))}
      </View>

      {onSeePersonalizedTips ? (
        <Pressable
          accessibilityRole="button"
          onPress={onSeePersonalizedTips}
          style={({ pressed }) => [
            styles.personalizedButton,
            pressed ? styles.personalizedButtonPressed : null,
          ]}
        >
          <Text style={styles.personalizedButtonTitle}>Personalized tips</Text>
          <View style={styles.personalizedButtonTrailing}>
            {showPersonalizedTipsLock ? <ProBadge themeMode={themeMode} /> : null}
            <Ionicons color={theme.colors.primary} name="chevron-forward" size={16} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      width: "100%",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      backgroundColor: theme.colors.surface,
      padding: 14,
      gap: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    headerCopy: {
      flex: 1,
      gap: 2,
    },
    eyebrow: {
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.3,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 17,
      color: theme.colors.textPrimary,
    },
    compactHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    compactTitle: {
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    linkButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      paddingTop: 2,
    },
    linkButtonPressed: {
      opacity: 0.75,
    },
    linkButtonText: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: theme.colors.primary,
    },
    tipList: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
    },
    tipListCompact: {
      borderTopWidth: 0,
    },
    tipRow: {
      flexDirection: "row",
      gap: 10,
      paddingVertical: 10,
    },
    tipRowBorder: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
    },
    iconWrap: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${theme.colors.primary}12`,
    },
    tipCopy: {
      flex: 1,
      gap: 2,
    },
    tipTitle: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    tipBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    personalizedButton: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 12,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    personalizedButtonPressed: {
      opacity: 0.85,
    },
    personalizedButtonTitle: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    personalizedButtonTrailing: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
  });
