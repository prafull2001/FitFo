import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProBadge, ProLock } from "../ProLock";
import { F } from "../../lib/fonts";
import { getProPitch } from "../../lib/fitfoProContent";
import type {
  PersonalizedRecoveryPlan,
  PostWorkoutRecoveryTip,
  RecoveryTipCategory,
} from "../../lib/workoutRecoveryTips";
import { getTheme, type ThemeMode } from "../../theme";

interface PersonalizedRecoveryTipsSheetProps {
  visible: boolean;
  plan: PersonalizedRecoveryPlan | null;
  isPro: boolean;
  onClose: () => void;
  onPromptUpgrade: () => void;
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

function RecoveryTipRow({
  tip,
  themeMode,
}: {
  tip: PostWorkoutRecoveryTip;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.tipRow}>
      <View style={styles.iconWrap}>
        <Ionicons color={theme.colors.primary} name={tipIcon(tip.category)} size={18} />
      </View>
      <View style={styles.tipCopy}>
        <Text style={styles.tipCategory}>{tipCategoryLabel(tip.category)}</Text>
        <Text style={styles.tipTitle}>{tip.title}</Text>
        <Text style={styles.tipBody}>{tip.body}</Text>
      </View>
    </View>
  );
}

export function PersonalizedRecoveryTipsSheet({
  visible,
  plan,
  isPro,
  onClose,
  onPromptUpgrade,
  themeMode = "dark",
}: PersonalizedRecoveryTipsSheetProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const sheetHeight = Math.round(windowHeight * 0.92);
  const proPitch = getProPitch("recovery_tips");

  if (!plan) {
    return null;
  }

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <View style={[styles.sheet, { height: sheetHeight }]}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <View style={styles.eyebrowRow}>
                <Text style={styles.eyebrow}>RECOVERY TIPS</Text>
                {!isPro ? <ProBadge themeMode={themeMode} /> : null}
              </View>
              <Text style={styles.title}>{plan.headline}</Text>
            </View>
            <Pressable accessibilityLabel="Close recovery tips" hitSlop={8} onPress={onClose}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>{plan.summary}</Text>

          <ScrollView
            bounces
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 16) },
            ]}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
          >
            <ProLock
              locked={!isPro}
              minHeight={360}
              onUnlock={onPromptUpgrade}
              subtitle={proPitch.subtitle}
              themeMode={themeMode}
              title={proPitch.title}
            >
              {plan.insights.length > 0 ? (
                <View style={styles.insightsCard}>
                  <Text style={styles.sectionLabel}>Personalized for you</Text>
                  {plan.insights.map((insight) => (
                    <View key={insight.id} style={styles.insightRow}>
                      <Ionicons color={theme.colors.primary} name="sparkles" size={16} />
                      <View style={styles.insightCopy}>
                        <Text style={styles.insightTitle}>{insight.title}</Text>
                        <Text style={styles.insightBody}>{insight.body}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.tipsCard}>
                <Text style={styles.sectionLabel}>What to do next</Text>
                {plan.tips.map((tip) => (
                  <RecoveryTipRow key={tip.id} themeMode={themeMode} tip={tip} />
                ))}
              </View>
            </ProLock>
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "flex-end",
    },
    sheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingTop: 18,
      paddingHorizontal: 18,
      overflow: "hidden",
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    headerCopy: {
      flex: 1,
      gap: 4,
    },
    eyebrowRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.9,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 24,
      lineHeight: 28,
      letterSpacing: -0.5,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 8,
      marginBottom: 14,
    },
    scroll: {
      flex: 1,
      minHeight: 0,
    },
    scrollContent: {
      gap: 12,
    },
    insightsCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      padding: 14,
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    insightRow: {
      flexDirection: "row",
      gap: 10,
    },
    insightCopy: {
      flex: 1,
      gap: 2,
    },
    insightTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    insightBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    tipsCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      padding: 14,
      gap: 12,
    },
    tipRow: {
      flexDirection: "row",
      gap: 12,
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
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    tipTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    tipBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
  });
