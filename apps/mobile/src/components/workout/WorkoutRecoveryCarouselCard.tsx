import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { ProBadge } from "../ProLock";
import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { PostWorkoutRecoveryPlan, RecoveryTipCategory } from "../../lib/workoutRecoveryTips";
import { getTheme, type ThemeMode } from "../../theme";
import { WORKOUT_STAT_CARD_HEIGHT } from "./workoutStatCardLayout";

interface WorkoutRecoveryCarouselCardProps {
  plan: PostWorkoutRecoveryPlan;
  onOpenRecovery?: () => void;
  onSeePersonalizedTips?: () => void;
  showPersonalizedTipsLock?: boolean;
  themeMode?: ThemeMode;
  fullWidth?: boolean;
  inCarousel?: boolean;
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

export function WorkoutRecoveryCarouselCard({
  plan,
  onOpenRecovery,
  onSeePersonalizedTips,
  showPersonalizedTipsLock = false,
  themeMode = "dark",
  fullWidth = false,
  inCarousel = false,
}: WorkoutRecoveryCarouselCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, fullWidth, inCarousel);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text numberOfLines={1} style={styles.title}>
          {plan.focusLabel}
        </Text>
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

      <ScrollView
        bounces={false}
        contentContainerStyle={styles.tipList}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        style={styles.tipScroll}
      >
        {plan.tips.map((tip, index) => (
          <View key={tip.id} style={[styles.tipRow, index > 0 ? styles.tipRowBorder : null]}>
            <View style={styles.iconWrap}>
              <Ionicons color={theme.colors.primary} name={tipIcon(tip.category)} size={15} />
            </View>
            <View style={styles.tipCopy}>
              <Text style={styles.tipTitle}>{tip.title}</Text>
              <Text style={styles.tipBody}>{tip.body}</Text>
            </View>
          </View>
        ))}
      </ScrollView>

      {onSeePersonalizedTips ? (
        <Pressable
          accessibilityRole="button"
          onPress={onSeePersonalizedTips}
          style={({ pressed }) => [
            styles.personalizedLink,
            pressed ? styles.personalizedLinkPressed : null,
          ]}
        >
          <Text style={styles.personalizedLinkText}>Personalized tips</Text>
          <View style={styles.personalizedLinkTrailing}>
            {showPersonalizedTipsLock ? <ProBadge themeMode={themeMode} /> : null}
            <Ionicons color={theme.colors.primary} name="chevron-forward" size={14} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, fullWidth: boolean, inCarousel: boolean) =>
  StyleSheet.create({
    card: {
      width: "100%",
      ...(fullWidth ? null : { maxWidth: 360 }),
      ...(inCarousel ? { height: WORKOUT_STAT_CARD_HEIGHT } : null),
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    title: {
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    linkButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    linkButtonPressed: {
      opacity: 0.75,
    },
    linkButtonText: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: theme.colors.primary,
    },
    tipScroll: {
      flex: 1,
    },
    tipList: {
      gap: 0,
    },
    tipRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 8,
    },
    tipRowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    iconWrap: {
      width: 28,
      height: 28,
      borderRadius: 7,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${theme.colors.primary}12`,
    },
    tipCopy: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    tipTitle: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    tipBody: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textSecondary,
    },
    personalizedLink: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingTop: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    personalizedLinkPressed: {
      opacity: 0.8,
    },
    personalizedLinkText: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: theme.colors.textPrimary,
    },
    personalizedLinkTrailing: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
  });
