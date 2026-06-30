import {
  useEffect,
  useRef } from "react";
import { Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { PRIVACY_URL, TERMS_URL } from "../lib/legal";
import {
  AUTO_RENEW_CLAUSE,
  BILLED_THROUGH,
  MANAGE_SUBSCRIPTIONS_PATH,
  TRIAL_REMINDER,
} from "../lib/storeCopy";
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

const TRIAL_TIMELINE: Array<{
  icon: keyof typeof Ionicons.glyphMap;
  marker: string;
  title: string;
  body: string;
}> = [
  {
    icon: "lock-open-outline",
    marker: "Today",
    title: "Try Pro free for 7 days — totally optional.",
    body: "Want imports, AI coaching, and unlimited history? Start a free trial. Skip it and Fitfo still works on the free plan.",
  },
  {
    icon: "notifications-outline",
    marker: "Day 5",
    title: "We'll remind you before any charge.",
    body: TRIAL_REMINDER,
  },
  {
    icon: "card-outline",
    marker: "Day 7",
    title: "Only billed if you keep Pro.",
    body: `Cancel anytime in the first 7 days from ${MANAGE_SUBSCRIPTIONS_PATH} and you won't be charged.`,
  },
];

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
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  useEffect(() => {
    if (tracked.current) {
      return;
    }
    tracked.current = true;
    posthog.capture("trial_explainer_viewed");
  }, [posthog]);

  return (
    <ScrollView
      bounces={false}
      contentContainerStyle={[
        styles.container,
        androidBottomInset > 0
          ? { paddingBottom: 32 + androidBottomInset }
          : null,
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={styles.scrollRoot}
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

      <Text style={styles.eyebrow}>Fitfo Pro · Optional</Text>
      <Text style={styles.title}>Free to use. Pro when you want more.</Text>
      <Text style={styles.body}>
        Log workouts, join your coach community, and use the app on the free
        plan. Pro adds imports, AI coaching, and unlimited history — try it
        free for 7 days, or skip and stay on free Fitfo.
      </Text>

      <View style={styles.freePill}>
        <Ionicons color={theme.colors.primary} name="checkmark-circle" size={13} />
        <Text style={styles.freePillText}>No subscription required to use Fitfo</Text>
      </View>

      <View style={styles.benefits}>
        {TRIAL_TIMELINE.map(({ icon, marker, title, body }) => (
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

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="See plans and start your free trial"
        onPress={() => {
          posthog.capture("trial_explainer_continue");
          onContinue();
        }}
        style={({ pressed }) => [
          styles.primaryButton,
          pressed ? styles.primaryButtonPressed : null,
        ]}
      >
        <Text style={styles.primaryButtonText}>See Pro plans</Text>
        <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
      </Pressable>

      {onSkip ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue with free Fitfo"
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
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    scrollRoot: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    container: {
      alignItems: "center",
      backgroundColor: theme.colors.background,
      flexGrow: 1,
      gap: 18,
      justifyContent: "center",
      paddingBottom: 32,
      paddingHorizontal: 28,
      paddingTop: 32,
    },
    topBar: {
      width: "100%",
      maxWidth: 360,
      minHeight: 32,
      alignItems: "flex-end",
      justifyContent: "center",
      marginBottom: -8,
    },
    closeButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(18, 25, 48, 0.08)",
    },
    closeButtonPressed: {
      opacity: 0.72,
      transform: [{ scale: 0.96 }],
    },
    heroIcon: {
      width: 96,
      height: 96,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 4,
    },
    logo: {
      width: 50,
      height: 50,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      lineHeight: 36,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textAlign: "center",
      letterSpacing: -1.1,
      maxWidth: 340,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 23,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 340,
    },
    freePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.30)"
          : "rgba(71, 88, 240, 0.24)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
    },
    freePillText: {
      color: theme.colors.textPrimary,
      fontSize: 11.5,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    benefits: {
      width: "100%",
      maxWidth: 360,
      marginTop: 6,
      gap: 10,
    },
    timelineRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    timelineIconWrap: {
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 12,
      marginTop: 2,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
    },
    timelineTextWrap: {
      flex: 1,
      gap: 2,
    },
    timelineMarker: {
      color: theme.colors.primary,
      fontSize: 10.5,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    timelineTitle: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    timelineBody: {
      color: theme.colors.textSecondary,
      fontSize: 12.5,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    primaryButton: {
      marginTop: 8,
      alignSelf: "stretch",
      maxWidth: 360,
      minHeight: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 10,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    skipButton: {
      alignSelf: "stretch",
      maxWidth: 360,
      minHeight: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(18, 25, 48, 0.04)",
    },
    skipButtonPressed: {
      opacity: 0.75,
    },
    skipButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    finePrint: {
      maxWidth: 340,
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: "center",
      marginTop: 4,
    },
    legalRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 2,
    },
    legalBtn: {
      paddingVertical: 4,
    },
    legalLink: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    legalSep: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
  });
