import {
  useEffect,
  useRef,
} from "react";
import {
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { PRIVACY_URL, TERMS_URL } from "../lib/legal";
import {
  AUTO_RENEW_CLAUSE,
  BILLED_THROUGH,
  MANAGE_SUBSCRIPTIONS_PATH,
} from "../lib/storeCopy";
import {
  proIntroTrialCancelExplainer,
  proIntroTrialCtaLabel,
  proIntroTrialHeadline,
  proIntroTrialPaymentExplainer,
  PRO_INTRO_TRIAL_DAYS,
} from "../lib/proTrial";
import { useFullScreenFooterLayout, useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface TrialExplainerScreenProps {
  /** Tapped when the user wants to return to the previous setup step. */
  onBack?: () => void;
  /** Tapped when the user accepts the explainer; parent advances to paywall. */
  onContinue: () => void;
  /** Skip Pro entirely and enter the free app. */
  onSkip?: () => void;
  themeMode?: ThemeMode;
}

const PRO_TIMELINE: Array<{
  icon: keyof typeof Ionicons.glyphMap;
  marker: string;
  title: string;
  body: string;
}> = [
  {
    icon: "lock-open-outline",
    marker: "Today",
    title: "Start your free trial.",
    body: proIntroTrialPaymentExplainer(),
  },
  {
    icon: "notifications-outline",
    marker: `Day ${Math.max(1, PRO_INTRO_TRIAL_DAYS - 1)}`,
    title: "We'll remind you before billing.",
    body: "Apple sends a heads-up so the trial never sneaks up on you.",
  },
  {
    icon: "barbell-outline",
    marker: "Features",
    title: "Built for serious lifters.",
    body: "Everything in Pro: imports, AI coach, unlimited workout history, and more.",
  },
  {
    icon: "card-outline",
    marker: "Billing",
    title: "Cancel anytime.",
    body: proIntroTrialCancelExplainer(),
  },
];

const FOOTER_SCROLL_PAD = 176;

export function TrialExplainerScreen({
  onBack,
  onContinue,
  onSkip,
  themeMode = "dark",
}: TrialExplainerScreenProps) {
  const posthog = usePostHog();
  const tracked = useRef(false);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { pageStyle, footerGap } = useFullScreenFooterLayout();
  const topInset = useScreenTopInset(Platform.OS === "ios" ? 8 : 12);

  useEffect(() => {
    if (tracked.current) {
      return;
    }
    tracked.current = true;
    posthog.capture("trial_explainer_viewed");
  }, [posthog]);

  return (
    <View style={[styles.page, pageStyle]}>
      <ScrollView
        bounces={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: FOOTER_SCROLL_PAD + footerGap,
            paddingTop: topInset,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {onBack ? (
          <View style={styles.topBar}>
            <Pressable
              accessibilityLabel="Back to setup"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onBack}
              style={({ pressed }) => [
                styles.closeButton,
                pressed ? styles.closeButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.heroIcon}>
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            source={require("../../assets/vector-no-bg.png")}
            style={styles.logo}
          />
        </View>

        <Text style={styles.eyebrow}>Fitfo Pro</Text>
        <Text style={styles.title}>{proIntroTrialHeadline()}</Text>

        <View style={styles.benefits}>
          {PRO_TIMELINE.map(({ icon, marker, title, body }) => (
            <View key={marker} style={styles.timelineRow}>
              <View style={styles.timelineIconWrap}>
                <Ionicons color={theme.colors.primary} name={icon} size={18} />
              </View>
              <View style={styles.timelineTextWrap}>
                <Text style={styles.timelineMarker}>{marker}</Text>
                <Text style={styles.timelineTitle}>{title}</Text>
                <Text style={styles.timelineBody}>{body}</Text>
              </View>
            </View>
          ))}
        </View>

        <Text style={styles.finePrint}>
          {`Fitfo Pro is an auto-renewing subscription billed monthly or annually through ${BILLED_THROUGH}. ${AUTO_RENEW_CLAUSE} Manage anytime in ${MANAGE_SUBSCRIPTIONS_PATH}.`}
        </Text>

        <View style={styles.legalRow}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Open Terms of Use (EULA)"
            hitSlop={6}
            onPress={() => void Linking.openURL(TERMS_URL)}
            style={styles.legalBtn}
          >
            <Text style={styles.legalLink}>Terms of Use (EULA)</Text>
          </Pressable>
          <Text style={styles.legalSep}>·</Text>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Open Privacy Policy"
            hitSlop={6}
            onPress={() => void Linking.openURL(PRIVACY_URL)}
            style={styles.legalBtn}
          >
            <Text style={styles.legalLink}>Privacy Policy</Text>
          </Pressable>
        </View>
      </ScrollView>

      <View
        pointerEvents="box-none"
        style={[styles.footer, { paddingBottom: footerGap + 8 }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={proIntroTrialCtaLabel()}
          onPress={() => {
            posthog.capture("trial_explainer_continue");
            onContinue();
          }}
          style={({ pressed }) => [
            styles.primaryButton,
            pressed ? styles.primaryButtonPressed : null,
          ]}
        >
          <Text style={styles.primaryButtonText}>{proIntroTrialCtaLabel()}</Text>
          <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
        </Pressable>

        {onSkip ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue with free Fitfo"
            hitSlop={8}
            onPress={() => {
              posthog.capture("trial_explainer_skip_pro");
              onSkip();
            }}
            style={({ pressed }) => [
              styles.skipButton,
              pressed ? styles.skipButtonPressed : null,
            ]}
          >
            <Text style={styles.skipButtonText}>Continue with free Fitfo</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    page: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    scroll: {
      flex: 1,
      flexShrink: 1,
    },
    scrollContent: {
      alignItems: "center",
      gap: 18,
      paddingHorizontal: 28,
    },
    footer: {
      backgroundColor: theme.colors.background,
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      elevation: 8,
      flexShrink: 0,
      gap: 10,
      paddingHorizontal: 28,
      paddingTop: 12,
      zIndex: 2,
    },
    topBar: {
      alignSelf: "stretch",
      alignItems: "flex-end",
      justifyContent: "center",
      maxWidth: 360,
      minHeight: 32,
      width: "100%",
    },
    closeButton: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(18, 25, 48, 0.08)",
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    closeButtonPressed: {
      opacity: 0.72,
      transform: [{ scale: 0.96 }],
    },
    heroIcon: {
      alignItems: "center",
      height: 96,
      justifyContent: "center",
      marginBottom: 4,
      width: 96,
    },
    logo: {
      height: 50,
      width: 50,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Black",
      fontSize: 12,
      fontWeight: "900",
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Black",
      fontSize: 32,
      fontWeight: "900",
      letterSpacing: -1.1,
      lineHeight: 36,
      marginBottom: 4,
      maxWidth: 340,
      textAlign: "center",
    },
    benefits: {
      gap: 10,
      marginTop: 6,
      maxWidth: 360,
      width: "100%",
    },
    timelineRow: {
      alignItems: "flex-start",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    timelineIconWrap: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
      borderRadius: 12,
      height: 34,
      justifyContent: "center",
      marginTop: 2,
      width: 34,
    },
    timelineTextWrap: {
      flex: 1,
      gap: 2,
    },
    timelineMarker: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Black",
      fontSize: 10.5,
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    timelineTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "800",
      lineHeight: 19,
    },
    timelineBody: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 12.5,
      fontWeight: "500",
      lineHeight: 17,
    },
    primaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.colors.primary,
      borderRadius: 18,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      maxWidth: 360,
      minHeight: 56,
      ...theme.shadows.primary,
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
    },
    skipButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(18, 25, 48, 0.04)",
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      justifyContent: "center",
      maxWidth: 360,
      minHeight: 48,
    },
    skipButtonPressed: {
      opacity: 0.75,
    },
    skipButtonText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
    },
    finePrint: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 16,
      marginTop: 4,
      maxWidth: 340,
      textAlign: "center",
    },
    legalRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "center",
      marginTop: 2,
    },
    legalBtn: {
      paddingVertical: 4,
    },
    legalLink: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 12,
      fontWeight: "800",
    },
    legalSep: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
  });
