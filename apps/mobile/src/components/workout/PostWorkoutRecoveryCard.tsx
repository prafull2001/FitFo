import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { ProBadge } from "../ProLock";
import { Text } from "../LocalizedText";
import type { PostWorkoutRecoveryPlan, RecoveryTipCategory } from "../../lib/workoutRecoveryTips";
import { getTheme, type ThemeMode } from "../../theme";

interface PostWorkoutRecoveryCardProps {
  plan: PostWorkoutRecoveryPlan;
  onOpenRecovery?: () => void;
  onSeePersonalizedTips?: () => void;
  showPersonalizedTipsLock?: boolean;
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

function tipCategoryLabel(category: RecoveryTipCategory): string {
  switch (category) {
    case "stretch":
      return "Stretch";
    case "nutrition":
      return "Nutrition";
    case "hydrate":
      return "Hydrate";
    case "sleep":
      return "Sleep";
    case "mobility":
      return "Mobility";
  }
}

export function PostWorkoutRecoveryCard({
  plan,
  onOpenRecovery,
  onSeePersonalizedTips,
  showPersonalizedTipsLock = false,
  themeMode = "dark",
}: PostWorkoutRecoveryCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>RECOVERY</Text>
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

      <Text style={styles.subtitle}>
        Stretch, refuel, and hydrate — the work continues after you rack the weights.
      </Text>

      {plan.tips.map((tip) => (
        <View key={tip.id} style={styles.tipRow}>
          <View style={styles.iconWrap}>
            <Ionicons color={theme.colors.primary} name={tipIcon(tip.category)} size={18} />
          </View>
          <View style={styles.tipCopy}>
            <Text style={styles.tipCategory}>{tipCategoryLabel(tip.category)}</Text>
            <Text style={styles.tipTitle}>{tip.title}</Text>
            <Text style={styles.tipBody}>{tip.body}</Text>
          </View>
        </View>
      ))}

      {onSeePersonalizedTips ? (
        <Pressable
          accessibilityRole="button"
          onPress={onSeePersonalizedTips}
          style={({ pressed }) => [
            styles.personalizedButton,
            pressed ? styles.personalizedButtonPressed : null,
          ]}
        >
          <View style={styles.personalizedButtonCopy}>
            <Text style={styles.personalizedButtonTitle}>See personalized recovery tips</Text>
            <Text style={styles.personalizedButtonSubtitle}>
              Tailored to your goals, profile, and workout history
            </Text>
          </View>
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
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      padding: 16,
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
      gap: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.9,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontWeight: "700",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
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
      color: theme.colors.primary,
      fontSize: 12,
      fontWeight: "700",
    },
    tipRow: {
      flexDirection: "row",
      gap: 12,
      paddingTop: 4,
    },
    iconWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${theme.colors.primary}12`,
    },
    tipCopy: {
      flex: 1,
      gap: 2,
    },
    tipCategory: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    tipTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    tipBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
    },
    personalizedButton: {
      marginTop: 4,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    personalizedButtonPressed: {
      opacity: 0.85,
    },
    personalizedButtonCopy: {
      flex: 1,
      gap: 2,
    },
    personalizedButtonTitle: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontWeight: "700",
    },
    personalizedButtonSubtitle: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
    },
    personalizedButtonTrailing: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
  });
