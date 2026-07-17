import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { FitFoModal } from "../../lib/appInsets";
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
        <Ionicons color={theme.colors.primary} name={tipIcon(tip.category)} size={16} />
      </View>
      <View style={styles.tipCopy}>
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
  const sheetMaxHeight = windowHeight * 0.92;
  const proPitch = getProPitch("recovery_tips");

  if (!plan) {
    return null;
  }

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { maxHeight: sheetMaxHeight }]}>
          <ScrollView
            bounces
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 16) + 8 },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.header}>
              <View style={styles.headerCopy}>
                <View style={styles.eyebrowRow}>
                  <Text style={styles.eyebrow}>Recovery tips</Text>
                  {!isPro ? <ProBadge themeMode={themeMode} /> : null}
                </View>
                <Text style={styles.title}>{plan.headline}</Text>
              </View>
              <Pressable accessibilityLabel="Close recovery tips" hitSlop={8} onPress={onClose}>
                <Ionicons color={theme.colors.textMuted} name="close" size={22} />
              </Pressable>
            </View>

            <Text style={styles.subtitle}>{plan.summary}</Text>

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
                  <Text style={styles.sectionLabel}>For you</Text>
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
                {plan.tips.map((tip, index) => (
                  <View
                    key={tip.id}
                    style={[styles.tipRowWrap, index > 0 ? styles.tipRowBorder : null]}
                  >
                    <RecoveryTipRow themeMode={themeMode} tip={tip} />
                  </View>
                ))}
              </View>
            </ProLock>
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    sheet: {
      width: "100%",
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      backgroundColor: theme.colors.surface,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    scrollContent: {
      paddingTop: 16,
      paddingHorizontal: 18,
      gap: 12,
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
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.3,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 26,
      letterSpacing: -0.4,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    insightsCard: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      padding: 12,
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.4,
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
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    insightBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    tipsCard: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 0,
    },
    tipRowWrap: {
      paddingVertical: 10,
    },
    tipRowBorder: {
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSoft,
    },
    tipRow: {
      flexDirection: "row",
      gap: 10,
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
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    tipBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
  });
