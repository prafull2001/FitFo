import {
  useEffect,
  useMemo,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../components/LocalizedText";
import {
  AUTO_RENEW_CLAUSE,
  BILLED_THROUGH,
  MANAGE_SUBSCRIPTIONS_PATH,
  STORE_PRICING_NAME,
  SUBSCRIPTION_ACCOUNT,
} from "../lib/storeCopy";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import {
  getCurrentOffering,
  getPackageByProductId,
  isRevenueCatNativePaywallSupported,
  isRevenueCatSdkAvailable,
  packageHasIntroTrial,
  REVENUECAT_PRODUCT_IDS,
} from "../lib/revenueCat";
import { proIntroTrialCtaLabel, proIntroTrialTagline } from "../lib/proTrial";
import { FitfoProExplainer } from "../components/FitfoProExplainer";
import { getProPitch } from "../lib/fitfoProContent";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

/** Shown when App Store price isn’t loaded yet; replaced by `yearlyPrice` when available. */
const MARKETING_ANNUAL_PRICE_LINE = "$49.99/year";
const MARKETING_ANNUAL_USD = 49.99;
const MARKETING_MONTHLY_PRICE_LINE = "$9.99/month";

function toPriceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function formatMoney(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

interface ViewPlansScreenProps {
  error?: string | null;
  isLoading?: boolean;
  onBack: () => void;
  onPurchaseProduct: (productId: string) => Promise<boolean>;
  onRestorePurchases: () => Promise<boolean>;
  onUnlocked: () => void;
  themeMode?: ThemeMode;
  variant?: "upgrade" | "manage";
  currentProductId?: string | null;
}

export function ViewPlansScreen({
  error: parentError,
  isLoading: parentLoading = false,
  onBack,
  onPurchaseProduct,
  onRestorePurchases,
  onUnlocked,
  themeMode = "dark",
  variant = "upgrade",
  currentProductId = null,
}: ViewPlansScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(Platform.OS === "ios" ? 4 : 8);
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const [monthlyPrice, setMonthlyPrice] = useState<string | null>(null);
  const [yearlyPrice, setYearlyPrice] = useState<string | null>(null);
  const [monthlyAmount, setMonthlyAmount] = useState<number | null>(null);
  const [yearlyAmount, setYearlyAmount] = useState<number | null>(null);
  const [currencyCode, setCurrencyCode] = useState("USD");
  const [offeringLoading, setOfferingLoading] = useState(false);
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  const [annualHasIntroTrial, setAnnualHasIntroTrial] = useState(false);
  const [monthlyHasIntroTrial, setMonthlyHasIntroTrial] = useState(false);

  const sdkOk = isRevenueCatSdkAvailable();
  const nativeOk = isRevenueCatNativePaywallSupported();

  useEffect(() => {
    if (!sdkOk) {
      return;
    }

    let cancelled = false;
    setOfferingLoading(true);

    void (async () => {
      try {
        const offering = await getCurrentOffering();
        if (cancelled || !offering) {
          return;
        }
        const monthlyPkg = getPackageByProductId(
          offering,
          REVENUECAT_PRODUCT_IDS.monthly,
        );
        const yearlyPkg = getPackageByProductId(
          offering,
          REVENUECAT_PRODUCT_IDS.yearly,
        );
        if (cancelled) {
          return;
        }
        const mProduct = monthlyPkg?.product as
          | { priceString?: string; price?: unknown; currencyCode?: string }
          | undefined;
        const yProduct = yearlyPkg?.product as
          | { priceString?: string; price?: unknown; currencyCode?: string }
          | undefined;

        setMonthlyPrice(mProduct?.priceString ?? null);
        setYearlyPrice(yProduct?.priceString ?? null);
        setMonthlyAmount(toPriceNumber(mProduct?.price));
        setYearlyAmount(toPriceNumber(yProduct?.price));
        const cc = mProduct?.currencyCode ?? yProduct?.currencyCode ?? "USD";
        setCurrencyCode(cc);
        setAnnualHasIntroTrial(packageHasIntroTrial(yearlyPkg));
        setMonthlyHasIntroTrial(packageHasIntroTrial(monthlyPkg));
      } catch {
        if (!cancelled) {
          setMonthlyPrice(null);
          setYearlyPrice(null);
          setMonthlyAmount(null);
          setYearlyAmount(null);
          setAnnualHasIntroTrial(false);
          setMonthlyHasIntroTrial(false);
        }
      } finally {
        if (!cancelled) {
          setOfferingLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sdkOk]);

  const marketingMonthlyEquiv = useMemo(
    () => formatMoney(MARKETING_ANNUAL_USD / 12, "USD"),
    [],
  );

  const priceMeta = useMemo(() => {
    const m = monthlyAmount;
    const y = yearlyAmount;
    if (m == null || y == null || m <= 0 || y <= 0) {
      return {
        monthlyEquiv: null as string | null,
        savingsPercent: null as number | null,
      };
    }
    const annualIfMonthly = m * 12;
    if (annualIfMonthly <= y) {
      return { monthlyEquiv: null, savingsPercent: null };
    }
    const perMo = y / 12;
    const pct = Math.round((1 - y / annualIfMonthly) * 100);
    return {
      monthlyEquiv: formatMoney(perMo, currencyCode),
      savingsPercent: Math.max(0, Math.min(99, pct)),
    };
  }, [currencyCode, monthlyAmount, yearlyAmount]);

  const annualMonthlyEquivLine = useMemo(() => {
    if (priceMeta.monthlyEquiv) {
      return priceMeta.monthlyEquiv;
    }
    if (yearlyAmount != null && yearlyAmount > 0) {
      return formatMoney(yearlyAmount / 12, currencyCode);
    }
    return marketingMonthlyEquiv;
  }, [
    currencyCode,
    marketingMonthlyEquiv,
    priceMeta.monthlyEquiv,
    yearlyAmount,
  ]);

  const busy = parentLoading || Boolean(purchasingId);

  const handlePurchase = async (productId: string) => {
    if (busy || !sdkOk) {
      if (!sdkOk) {
        Alert.alert(
          "Subscriptions unavailable",
          nativeOk
            ? `Add your RevenueCat API key to this build to load ${STORE_PRICING_NAME} prices and subscribe.`
            : "Use a development or production build to subscribe. You can still try Restore if you already purchased.",
        );
      }
      return;
    }

    setPurchasingId(productId);
    try {
      const unlocked = await onPurchaseProduct(productId);
      if (unlocked) {
        posthog.capture("subscription_started", { plan: productId });
        onUnlocked();
      }
    } catch {
      Alert.alert(
        "Purchase failed",
        "Something went wrong. Please try again or use Restore purchases.",
      );
    } finally {
      setPurchasingId(null);
    }
  };

  const handleRestore = async () => {
    if (busy || !sdkOk) {
      if (!sdkOk) {
        Alert.alert(
          "Restore unavailable",
          "Connect the subscription SDK in this build, or restore from a previous install.",
        );
      }
      return;
    }
    setPurchasingId("restore");
    try {
      const ok = await onRestorePurchases();
      if (ok) {
        posthog.capture("subscription_restored");
        onUnlocked();
      } else {
        Alert.alert(
          "No active subscription found",
          `We could not find an active Fitfo Pro subscription on this ${SUBSCRIPTION_ACCOUNT}.`,
        );
      }
    } finally {
      setPurchasingId(null);
    }
  };

  const isManageVariant = variant === "manage";
  const isYearlyCurrent =
    currentProductId === REVENUECAT_PRODUCT_IDS.yearly;
  const isMonthlyCurrent =
    currentProductId === REVENUECAT_PRODUCT_IDS.monthly;
  const currentPlanLabel = isYearlyCurrent
    ? "Annual"
    : isMonthlyCurrent
      ? "Monthly"
      : null;

  const manageSubhead = currentPlanLabel
    ? `You're on ${currentPlanLabel.toLowerCase()}. Apple prorates when you switch.`
    : "Choose monthly or annual. Apple prorates plan changes.";

  const planActionLabel = (
    productId: string,
    fallback: string,
  ): string => {
    if (!isManageVariant) {
      return fallback;
    }
    if (productId === REVENUECAT_PRODUCT_IDS.yearly) {
      return isYearlyCurrent ? "Current plan" : "Switch to annual";
    }
    return isMonthlyCurrent ? "Current plan" : "Switch to monthly";
  };

  return (
    <View style={styles.root}>
      <View
        style={[
          styles.topBar,
          { paddingTop: topInset },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={12}
          onPress={onBack}
          style={({ pressed }) => [styles.backBtn, pressed && styles.backBtnPressed]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={24} />
        </Pressable>
        <Text style={styles.topTitle}>Fitfo Pro</Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          androidBottomInset > 0
            ? { paddingBottom: 36 + androidBottomInset }
            : null,
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.headline, isManageVariant && styles.headlineManage]}>
          {isManageVariant ? "Billing" : getProPitch("generic").title}
        </Text>
        <Text style={[styles.subhead, isManageVariant && styles.subheadManage]}>
          {isManageVariant ? manageSubhead : getProPitch("generic").subtitle}
        </Text>
        {!isManageVariant && (annualHasIntroTrial || monthlyHasIntroTrial) ? (
          <Text style={styles.trialTagline}>{proIntroTrialTagline()}</Text>
        ) : null}

        {!isManageVariant ? (
          <FitfoProExplainer
            pitch={getProPitch("generic")}
            themeMode={themeMode}
          />
        ) : null}

        {!isManageVariant ? (
          <View style={styles.urgencyStrip}>
            <Ionicons color={theme.colors.primaryLight} name="time-outline" size={18} />
            <Text style={styles.urgencyText}>
              Cancel anytime · Billed through {BILLED_THROUGH}
            </Text>
          </View>
        ) : null}

        {!sdkOk ? (
          <Text style={styles.hint}>
            Prices load when RevenueCat is configured. Expo Go can preview this screen; checkout
            needs a dev or store build.
          </Text>
        ) : !nativeOk ? (
          <Text style={styles.hint}>
            In-app purchases aren&apos;t available in Expo Go. Open this build in a dev client or
            production build to subscribe.
          </Text>
        ) : null}

        {parentError ? <Text style={styles.errorText}>{parentError}</Text> : null}

        {offeringLoading && sdkOk ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={theme.colors.primary} size="small" />
            <Text style={styles.loadingText}>{`Loading ${STORE_PRICING_NAME} pricing…`}</Text>
          </View>
        ) : null}

        {!isManageVariant ? (
          <Text style={styles.sectionLabel}>Pick your plan</Text>
        ) : null}

        <View style={[styles.plans, isManageVariant && styles.plansManage]}>
          <Pressable
            disabled={busy || (isManageVariant && isYearlyCurrent)}
            onPress={() => void handlePurchase(REVENUECAT_PRODUCT_IDS.yearly)}
            style={({ pressed }) => [
              styles.planCard,
              isManageVariant ? styles.planCardManage : styles.planCardFeatured,
              isManageVariant && isYearlyCurrent && styles.planCardCurrent,
              pressed && styles.planCardPressed,
              busy && styles.planCardDisabled,
            ]}
          >
            {!isManageVariant ? (
              <View style={styles.badgeRow}>
                <View style={styles.badge}>
                  <Ionicons color={theme.colors.primary} name="flame" size={12} />
                  <Text style={styles.badgeText}>Best value</Text>
                </View>
                {priceMeta.savingsPercent != null ? (
                  <View style={styles.savingsPill}>
                    <Text style={styles.savingsPillText}>
                      Save {priceMeta.savingsPercent}%
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : isYearlyCurrent ? (
              <View style={styles.currentBadge}>
                <Text style={styles.currentBadgeText}>Current</Text>
              </View>
            ) : null}
            <Text style={styles.planName}>Annual</Text>
            <Text style={[styles.planPriceLarge, isManageVariant && styles.planPriceManage]}>
              {yearlyPrice ?? MARKETING_ANNUAL_PRICE_LINE}
            </Text>
            <Text style={styles.planPeriodMuted}>
              {isManageVariant
                ? `${annualMonthlyEquivLine}/mo · billed yearly`
                : "Billed once per year"}
            </Text>
            {!isManageVariant ? (
              <Text style={styles.anchorLine}>
                Just {annualMonthlyEquivLine}/mo equivalent
              </Text>
            ) : null}
            {purchasingId === REVENUECAT_PRODUCT_IDS.yearly ? (
              <ActivityIndicator
                color={isManageVariant ? theme.colors.primary : theme.colors.surface}
                style={styles.planSpinner}
              />
            ) : isManageVariant && isYearlyCurrent ? null : (
              <View
                style={[
                  isManageVariant ? styles.planCtaManage : styles.planCta,
                  isManageVariant &&
                    !isYearlyCurrent &&
                    styles.planCtaManagePrimary,
                ]}
              >
                <Text
                  style={
                    isManageVariant && !isYearlyCurrent
                      ? styles.planCtaManagePrimaryText
                      : isManageVariant
                        ? styles.planCtaManageText
                        : styles.planCtaText
                  }
                >
                  {planActionLabel(
                    REVENUECAT_PRODUCT_IDS.yearly,
                    annualHasIntroTrial ? proIntroTrialCtaLabel() : "Subscribe",
                  )}
                </Text>
                {!isManageVariant || !isYearlyCurrent ? (
                  <Ionicons
                    color={
                      isManageVariant && !isYearlyCurrent
                        ? theme.colors.surface
                        : isManageVariant
                          ? theme.colors.primary
                          : theme.colors.surface
                    }
                    name="arrow-forward"
                    size={16}
                  />
                ) : null}
              </View>
            )}
          </Pressable>

          <Pressable
            disabled={busy || (isManageVariant && isMonthlyCurrent)}
            onPress={() => void handlePurchase(REVENUECAT_PRODUCT_IDS.monthly)}
            style={({ pressed }) => [
              styles.planCard,
              isManageVariant ? styles.planCardManage : styles.planCardSecondary,
              isManageVariant && isMonthlyCurrent && styles.planCardCurrent,
              pressed && styles.planCardPressed,
              busy && styles.planCardDisabled,
            ]}
          >
            {isManageVariant && isMonthlyCurrent ? (
              <View style={styles.currentBadge}>
                <Text style={styles.currentBadgeText}>Current</Text>
              </View>
            ) : null}
            <Text style={styles.planName}>Monthly</Text>
            <Text style={[styles.planPriceLarge, isManageVariant && styles.planPriceManage]}>
              {monthlyPrice ?? MARKETING_MONTHLY_PRICE_LINE}
            </Text>
            <Text style={styles.planPeriodMuted}>
              {isManageVariant ? "Billed monthly · cancel anytime" : "Billed every month · Cancel anytime"}
            </Text>
            {purchasingId === REVENUECAT_PRODUCT_IDS.monthly ? (
              <ActivityIndicator color={theme.colors.primary} style={styles.planSpinner} />
            ) : isManageVariant && isMonthlyCurrent ? null : (
              <View
                style={[
                  isManageVariant ? styles.planCtaManage : styles.planCtaSecondary,
                  isManageVariant &&
                    !isMonthlyCurrent &&
                    styles.planCtaManageOutline,
                ]}
              >
                <Text
                  style={
                    isManageVariant
                      ? isMonthlyCurrent
                        ? styles.planCtaManageText
                        : styles.planCtaSecondaryText
                      : styles.planCtaSecondaryText
                  }
                >
                  {planActionLabel(
                    REVENUECAT_PRODUCT_IDS.monthly,
                    monthlyHasIntroTrial ? proIntroTrialCtaLabel() : "Try monthly",
                  )}
                </Text>
                {!isManageVariant || !isMonthlyCurrent ? (
                  <Ionicons color={theme.colors.primary} name="arrow-forward" size={16} />
                ) : null}
              </View>
            )}
          </Pressable>
        </View>

        <Pressable
          disabled={busy}
          onPress={() => void handleRestore()}
          style={styles.restoreBtn}
        >
          <Ionicons color={theme.colors.primary} name="refresh" size={17} />
          <Text style={styles.restoreText}>Restore purchases</Text>
        </Pressable>

        <Text style={styles.finePrint}>
          {`${AUTO_RENEW_CLAUSE} Manage in ${MANAGE_SUBSCRIPTIONS_PATH}.`}
        </Text>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
      paddingBottom: 4,
      zIndex: 2,
    },
    backBtn: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    backBtnPressed: {
      opacity: 0.7,
    },
    topTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    topBarSpacer: {
      width: 44,
    },
    scrollContent: {
      paddingHorizontal: 24,
      paddingBottom: 36,
      gap: 14,
    },
    headlineManage: {
      fontSize: 26,
      lineHeight: 30,
      letterSpacing: -0.6,
    },
    subheadManage: {
      fontSize: 15,
      lineHeight: 22,
      marginBottom: 4,
    },
    headline: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 34,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.9,
    },
    subhead: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
    },
    trialTagline: {
      color: theme.colors.primary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginTop: 8,
    },
    urgencyStrip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    urgencyText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 18,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 19,
    },
    loadingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    loadingText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sectionLabel: {
      marginTop: 6,
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    featureList: {
      gap: 12,
    },
    featureRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    featureText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
    },
    plans: {
      gap: 16,
    },
    plansManage: {
      gap: 12,
      marginTop: 4,
    },
    planCard: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 6,
      ...theme.shadows.softCard,
    },
    planCardManage: {
      borderRadius: 18,
      padding: 18,
      gap: 4,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.softCard,
    },
    planCardCurrent: {
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.45)" : "rgba(71, 88, 240, 0.4)",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : "rgba(71, 88, 240, 0.04)",
    },
    planCardFeatured: {
      borderWidth: 2,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.7)" : "rgba(71, 88, 240, 0.55)",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.1)",
      ...theme.shadows.primary,
    },
    planCardSecondary: {
      opacity: 0.98,
    },
    planCardPressed: {
      opacity: 0.92,
    },
    planCardDisabled: {
      opacity: 0.55,
    },
    currentBadge: {
      alignSelf: "flex-start",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.18)" : "rgba(71, 88, 240, 0.12)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      marginBottom: 2,
    },
    currentBadgeText: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 4,
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.22)" : "rgba(71, 88, 240, 0.18)",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
    },
    badgeText: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    savingsPill: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.1)" : "rgba(71, 88, 240, 0.12)",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
    },
    savingsPillText: {
      color: theme.colors.textPrimary,
      fontSize: 12,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    planName: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
      letterSpacing: 1.2,
      marginTop: 4,
    },
    planPriceLarge: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.6,
    },
    planPriceManage: {
      fontSize: 26,
      letterSpacing: -0.4,
    },
    planPeriodMuted: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
    },
    anchorLine: {
      color: theme.colors.primaryLight,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      marginTop: 2,
      marginBottom: 4,
    },
    planSpinner: {
      alignSelf: "flex-start",
      marginTop: 8,
    },
    planCtaManage: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      alignSelf: "stretch",
      paddingVertical: 12,
      borderRadius: 14,
      marginTop: 10,
    },
    planCtaManagePrimary: {
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    planCtaManageOutline: {
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      backgroundColor: "transparent",
    },
    planCtaManageText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    planCtaManagePrimaryText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    planCta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      alignSelf: "stretch",
      paddingVertical: 15,
      borderRadius: 16,
      marginTop: 8,
      ...theme.shadows.primary,
    },
    planCtaText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    planCtaSecondary: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      alignSelf: "stretch",
      paddingVertical: 14,
      borderRadius: 16,
      marginTop: 8,
      borderWidth: 2,
      borderColor: theme.colors.primary,
      backgroundColor: "transparent",
    },
    planCtaSecondaryText: {
      color: theme.colors.primary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    restoreBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
    },
    restoreText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    finePrint: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: "center",
      marginTop: 4,
    },
  });
