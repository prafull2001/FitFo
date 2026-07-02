import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import type { PurchasesPackage } from "react-native-purchases";

import { redeemCreatorCode } from "../lib/api";
import {
  isCreatorPassCode,
  normalizeCreatorPassCode,
  redeemCreatorPass,
} from "../lib/creatorCodePass";
import { PRIVACY_URL, TERMS_URL } from "../lib/legal";
import {
  AUTO_RENEW_CLAUSE,
  BILLED_THROUGH,
  MANAGE_SUBSCRIPTIONS_PATH,
  STORE_NAME,
  STORE_PRICING_NAME,
  SUBSCRIPTION_ACCOUNT,
} from "../lib/storeCopy";
import {
  getPaywallPackages,
  isRevenueCatNativePaywallSupported,
  isRevenueCatSdkAvailable,
  setRevenueCatAttributes,
} from "../lib/revenueCat";
import { FitfoProExplainer } from "../components/FitfoProExplainer";
import {
  getProPitch,
  type UpgradePromptKey,
} from "../lib/fitfoProContent";
import { getTheme, type ThemeMode } from "../theme";

type PlanKey = "annual" | "monthly";

type UnlockSuccessKind = "purchase" | "creator_trial" | "creator_pass";

type CreatorCodeState =
  | { kind: "idle" }
  | { kind: "validating" }
  | { kind: "code_trial"; code: string; trialExpiresAt: string }
  | { kind: "free_pass"; code: string }
  | { kind: "invalid"; code: string; message: string };

interface PaywallScreenProps {
  accessToken?: string | null;
  /** Surface RevenueCat fetch / purchase errors above the CTA. */
  error?: string | null;
  isLoading?: boolean;
  /** Optional: opens the native customer center for managing existing subs. */
  onManageSubscription?: () => Promise<boolean>;
  /** Called after a hardcoded creator pass code unlocks free access. */
  onCreatorPassRedeemed?: () => void | Promise<void>;
  /** Returns `true` when the user gains the `premium` entitlement after purchase. */
  onPurchasePackage: (packageToPurchase: PurchasesPackage) => Promise<boolean>;
  /** Returns `true` when restore promotes the current Apple ID to entitled. */
  onRestorePurchases: () => Promise<boolean>;
  /** Called when entitlements unlock (success or restore). Parent should refresh + route Home. */
  onUnlocked: () => void;
  /** Returns to the required onboarding / trial explainer before checkout. */
  onBackToOnboarding?: () => void;
  /**
   * Contextual headline/subtitle when the paywall is opened from a soft gate
   * (e.g. hitting a free cap). Falls back to the default pitch when omitted.
   */
  reason?: { title: string; subtitle: string } | null;
  /** Soft-gate key for richer feature spotlight and comparison copy. */
  reasonKey?: UpgradePromptKey | null;
  themeMode?: ThemeMode;
}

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

function formatTrialEndDate(addDays: number): string {
  const target = new Date();
  target.setDate(target.getDate() + addDays);
  return target.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatCampaignExpiry(expiresAt: string | null): string | null {
  if (!expiresAt) {
    return null;
  }
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function creatorCodeMessage(reason: string | null): string {
  switch (reason) {
    case "expired":
      return "That creator code has expired.";
    case "not_configured":
      return "Creator code discounts are not active right now.";
    case "unknown":
      return "That creator code was not found.";
    default:
      return "Could not apply that creator code. Try again.";
  }
}

export function PaywallScreen({
  accessToken = null,
  error,
  isLoading = false,
  onManageSubscription,
  onCreatorPassRedeemed,
  onBackToOnboarding,
  onPurchasePackage,
  onRestorePurchases,
  onUnlocked,
  reason = null,
  reasonKey = null,
  themeMode = "dark",
}: PaywallScreenProps) {
  const posthog = usePostHog();
  const tracked = useRef(false);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;
  const proPitch = useMemo(() => {
    const base = getProPitch(reasonKey ?? "generic");
    if (!reason) {
      return base;
    }
    return {
      ...base,
      title: reason.title,
      subtitle: reason.subtitle,
    };
  }, [reason, reasonKey]);

  const [selectedPlan, setSelectedPlan] = useState<PlanKey>("annual");
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  const [unlockSuccessKind, setUnlockSuccessKind] =
    useState<UnlockSuccessKind | null>(null);
  const [offeringLoading, setOfferingLoading] = useState(false);
  const [annualPriceString, setAnnualPriceString] = useState<string | null>(null);
  const [monthlyPriceString, setMonthlyPriceString] = useState<string | null>(null);
  const [annualAmount, setAnnualAmount] = useState<number | null>(null);
  const [monthlyAmount, setMonthlyAmount] = useState<number | null>(null);
  const [currencyCode, setCurrencyCode] = useState("USD");
  const [annualPackage, setAnnualPackage] = useState<PurchasesPackage | null>(null);
  const [monthlyPackage, setMonthlyPackage] = useState<PurchasesPackage | null>(null);
  const [currentOfferingId, setCurrentOfferingId] = useState<string | null>(null);
  const [creatorCodeInput, setCreatorCodeInput] = useState("");
  const [creatorCodeState, setCreatorCodeState] = useState<CreatorCodeState>({
    kind: "idle",
  });

  const sdkOk = isRevenueCatSdkAvailable();
  const nativeOk = isRevenueCatNativePaywallSupported();
  const appliedFreePass =
    creatorCodeState.kind === "free_pass" ? creatorCodeState : null;
  const appliedCodeTrial =
    creatorCodeState.kind === "code_trial" ? creatorCodeState : null;
  const creatorCodeBusy = creatorCodeState.kind === "validating";

  useEffect(() => {
    if (tracked.current) {
      return;
    }
    tracked.current = true;
    posthog.capture("paywall_viewed");
  }, [posthog]);

  // Fetch live App Store pricing via RevenueCat. Extracted so the "Retry"
  // button below can re-run it without remounting the screen.
  const loadPackages = useCallback(async (offeringId?: string | null) => {
    if (!sdkOk) {
      return;
    }
    setOfferingLoading(true);
    try {
      const {
        offering: nextOffering,
        annualPackage: nextAnnualPackage,
        monthlyPackage: nextMonthlyPackage,
      } = await getPaywallPackages({ offeringId });

      const aProduct = nextAnnualPackage?.product as
        | { priceString?: string; price?: unknown; currencyCode?: string }
        | undefined;
      const mProduct = nextMonthlyPackage?.product as
        | { priceString?: string; price?: unknown; currencyCode?: string }
        | undefined;

      setAnnualPackage(nextAnnualPackage);
      setMonthlyPackage(nextMonthlyPackage);
      setCurrentOfferingId(nextOffering?.identifier ?? offeringId ?? null);
      setAnnualPriceString(aProduct?.priceString ?? null);
      setMonthlyPriceString(mProduct?.priceString ?? null);
      setAnnualAmount(toPriceNumber(aProduct?.price));
      setMonthlyAmount(toPriceNumber(mProduct?.price));
      const cc = aProduct?.currencyCode ?? mProduct?.currencyCode ?? "USD";
      setCurrencyCode(cc);
    } catch {
      setAnnualPackage(null);
      setMonthlyPackage(null);
      setCurrentOfferingId(offeringId ?? null);
      setAnnualPriceString(null);
      setMonthlyPriceString(null);
      setAnnualAmount(null);
      setMonthlyAmount(null);
    } finally {
      setOfferingLoading(false);
    }
  }, [sdkOk]);

  useEffect(() => {
    void loadPackages(null).catch(() => undefined);
  }, [loadPackages]);

  const handleCreatorCodeChange = useCallback(
    (value: string) => {
      setCreatorCodeInput(value);
      if (creatorCodeState.kind === "code_trial") {
        setCreatorCodeState({ kind: "idle" });
      } else if (creatorCodeState.kind === "invalid") {
        setCreatorCodeState({ kind: "idle" });
      }
    },
    [creatorCodeState.kind, loadPackages],
  );

  const handleClearCreatorCode = useCallback(() => {
    setCreatorCodeInput("");
    setCreatorCodeState({ kind: "idle" });
    void loadPackages(null).catch(() => undefined);
  }, [loadPackages]);

  const handleApplyCreatorCode = useCallback(async () => {
    const code = creatorCodeInput.trim();
    if (!code) {
      handleClearCreatorCode();
      return;
    }

    const normalizedCode = normalizeCreatorPassCode(code);
    if (isCreatorPassCode(normalizedCode)) {
      if (!accessToken?.trim()) {
        setCreatorCodeState({
          kind: "invalid",
          code: normalizedCode,
          message: "Sign in to redeem a creator pass.",
        });
        return;
      }

      setCreatorCodeState({ kind: "validating" });
      try {
        const result = await redeemCreatorPass(accessToken, normalizedCode);
        if (!result.ok) {
          setCreatorCodeState({
            kind: "invalid",
            code: result.code,
            message:
              result.reason === "not_configured"
                ? "Creator passes are not active right now."
                : "That creator pass was not found.",
          });
          return;
        }
        setCreatorCodeInput(result.code);
        setCreatorCodeState({ kind: "free_pass", code: result.code });
        posthog.capture("creator_pass_redeemed", {
          creator_code: result.code,
        });
        await onCreatorPassRedeemed?.();
        setUnlockSuccessKind("creator_pass");
      } catch {
        setCreatorCodeState({
          kind: "invalid",
          code: normalizedCode,
          message: "Could not redeem your creator pass. Try again.",
        });
      }
      return;
    }

    if (!accessToken?.trim()) {
      setCreatorCodeState({
        kind: "invalid",
        code: normalizedCode,
        message: "Sign in to apply a creator code.",
      });
      return;
    }

    setCreatorCodeState({ kind: "validating" });
    try {
      const result = await redeemCreatorCode(accessToken, { code });
      if (result.ok && result.trial_expires_at) {
        setCreatorCodeInput(result.code);
        setCreatorCodeState({
          kind: "code_trial",
          code: result.code,
          trialExpiresAt: result.trial_expires_at,
        });
        posthog.capture("creator_code_redeemed", {
          creator_code: result.code,
          trial_expires_at: result.trial_expires_at,
        });
        await onCreatorPassRedeemed?.();
        setUnlockSuccessKind("creator_trial");
        return;
      }

      setCreatorCodeState({
        kind: "invalid",
        code: result.code,
        message: creatorCodeMessage(result.reason),
      });
      posthog.capture("creator_code_rejected", {
        creator_code: result.code,
        reason: result.reason,
      });
    } catch {
      setCreatorCodeState({
        kind: "invalid",
        code: normalizedCode,
        message: "Could not apply that creator code. Try again.",
      });
    }
  }, [
    accessToken,
    creatorCodeInput,
    handleClearCreatorCode,
    onCreatorPassRedeemed,
    posthog,
  ]);

  const annualMonthlyEquiv = useMemo(() => {
    if (annualAmount == null) {
      return null;
    }
    return formatMoney(annualAmount / 12, currencyCode);
  }, [annualAmount, currencyCode]);

  const savingsPercent = useMemo(() => {
    if (annualAmount == null || monthlyAmount == null) {
      return null;
    }
    if (annualAmount <= 0 || monthlyAmount <= 0) {
      return null;
    }
    const annualIfMonthly = monthlyAmount * 12;
    if (annualIfMonthly <= annualAmount) {
      return null;
    }
    return Math.max(0, Math.min(99, Math.round((1 - annualAmount / annualIfMonthly) * 100)));
  }, [annualAmount, monthlyAmount]);

  // After the fetch settles, true when neither plan resolved to a real package.
  // Drives the "Pricing unavailable" copy + Retry affordance so users (and
  // future-us debugging this screen) immediately know the App Store offering
  // didn't load, instead of staring at marketing fallback numbers.
  const pricingFailedToLoad =
    sdkOk && !offeringLoading && !annualPackage && !monthlyPackage;

  const pricingUnavailableTracked = useRef(false);
  useEffect(() => {
    if (!pricingFailedToLoad || pricingUnavailableTracked.current) {
      return;
    }
    pricingUnavailableTracked.current = true;
    posthog.capture("paywall_pricing_unavailable");
  }, [pricingFailedToLoad, posthog]);

  const trialEndLabel = useMemo(() => formatTrialEndDate(TRIAL_DAYS), []);

  const purchaseBusy = isLoading || Boolean(purchasingId);
  const busy = purchaseBusy || creatorCodeBusy;

  const selectedPackage =
    selectedPlan === "annual" ? annualPackage : monthlyPackage;
  const selectedPurchaseId = selectedPackage?.identifier ?? selectedPlan;
  const annualFallbackPrice = FALLBACK_ANNUAL_PRICE;
  const monthlyFallbackPrice = FALLBACK_MONTHLY_PRICE;

  const handlePurchase = async () => {
    if (busy) {
      return;
    }
    if (!sdkOk) {
      Alert.alert(
        "Subscriptions unavailable",
        nativeOk
          ? `Add your RevenueCat API key to this build to load ${STORE_PRICING_NAME} prices and subscribe.`
          : "Use a development or production build to subscribe. You can still try Restore if you already purchased.",
      );
      return;
    }

    if (!selectedPackage) {
      Alert.alert(
        "Plan unavailable",
        `We couldn't load that subscription option from ${STORE_NAME}. Please try again in a moment.`,
      );
      return;
    }

    setPurchasingId(selectedPurchaseId);
    try {
      try {
        await setRevenueCatAttributes({
          creator_code: "",
          creator_code_expires_at: "",
        });
      } catch (attributeError) {
        // eslint-disable-next-line no-console
        console.log("[RC DEBUG] creator code attribution failed →", attributeError);
      }

      const unlocked = await onPurchasePackage(selectedPackage);
      if (unlocked) {
        posthog.capture("subscription_started", {
          plan: selectedPlan,
          package_id: selectedPackage.identifier,
          product_id: selectedPackage.product.identifier,
          offering_id: currentOfferingId,
          creator_code: null,
        });
        setUnlockSuccessKind("purchase");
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

  const codeTrialExpiryLabel = formatCampaignExpiry(
    appliedCodeTrial?.trialExpiresAt ?? null,
  );

  const handleRestore = async () => {
    if (busy) {
      return;
    }
    setPurchasingId("restore");
    try {
      const unlocked = await onRestorePurchases();
      if (unlocked) {
        posthog.capture("subscription_restored");
        setUnlockSuccessKind("purchase");
        return;
      }
      Alert.alert(
        "No active subscription found",
        `We couldn't find an active Fitfo Pro subscription on this ${SUBSCRIPTION_ACCOUNT}.`,
      );
    } catch {
      Alert.alert(
        "Restore failed",
        "We couldn't restore purchases right now. Please try again.",
      );
    } finally {
      setPurchasingId(null);
    }
  };

  const handleManage = async () => {
    if (!onManageSubscription || busy) {
      return;
    }
    setPurchasingId("manage");
    try {
      const opened = await onManageSubscription();
      if (!opened) {
        Alert.alert(
          "Subscription management unavailable",
          "Please try again in a moment.",
        );
      }
    } finally {
      setPurchasingId(null);
    }
  };

  const ctaLabel = (() => {
    if (!selectedPackage) {
      if (offeringLoading) {
        return `Loading ${STORE_PRICING_NAME} pricing…`;
      }
      return "Pricing unavailable";
    }
    return "Try 7 days completely free";
  })();

  const ctaSubLabel = (() => {
    if (!selectedPackage) {
      return null;
    }
    if (selectedPlan === "annual") {
      return annualPriceString
        ? `Then ${annualPriceString}/year on ${trialEndLabel}`
        : null;
    }
    return monthlyPriceString
      ? `Then ${monthlyPriceString}/month on ${trialEndLabel}`
      : null;
  })();

  if (unlockSuccessKind) {
    const successCopy =
      unlockSuccessKind === "creator_pass"
        ? `${appliedFreePass?.code ?? "Your code"} unlocked free Pro access. Enjoy Fitfo on us.`
        : unlockSuccessKind === "creator_trial"
          ? `${appliedCodeTrial?.code ?? "Your code"} unlocked ${TRIAL_DAYS} days of Pro${
              codeTrialExpiryLabel ? ` until ${codeTrialExpiryLabel}` : ""
            }.`
          : `Your ${TRIAL_DAYS} days completely free have started. Cancel anytime before ${trialEndLabel} and you won't be charged a cent.`;

    return (
      <View style={styles.successRoot}>
        <View style={styles.successIconWrap}>
          <Ionicons
            color={theme.colors.primary}
            name="checkmark-circle"
            size={88}
          />
        </View>
        <Text style={styles.successEyebrow}>You&apos;re in</Text>
        <Text style={styles.successTitle}>Welcome to Fitfo.</Text>
        <Text style={styles.successBody}>{successCopy}</Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Get started with Fitfo"
          onPress={() => {
            posthog.capture("paywall_welcome_continue", {
              unlock_kind: unlockSuccessKind,
            });
            onUnlocked();
          }}
          style={({ pressed }) => [
            styles.cta,
            styles.successCta,
            pressed ? styles.ctaPressed : null,
          ]}
        >
          <Text style={styles.ctaText}>Get started</Text>
          <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      {onBackToOnboarding ? (
        <View
          style={[
            styles.topBar,
            { paddingTop: Math.max(insets.top, Platform.OS === "ios" ? 4 : 8) },
          ]}
        >
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={12}
            onPress={onBackToOnboarding}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.backButtonPressed : null,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={24} />
          </Pressable>
          <Text style={styles.topBarTitle}>Fitfo Pro</Text>
          <View style={styles.topBarSpacer} />
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
      <View style={styles.headerBlock}>
        <View style={styles.heroIcon}>
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            source={require("../../assets/vector-no-bg.png")}
            style={styles.logo}
          />
        </View>
        <Text style={styles.eyebrow}>Fitfo Pro</Text>
        <Text style={styles.title}>{proPitch.title}</Text>
        <Text style={styles.subtitle}>{proPitch.subtitle}</Text>
        <View style={styles.freePill}>
          <Ionicons
            color={theme.colors.primary}
            name="checkmark-circle"
            size={13}
          />
          <Text style={styles.freePillText}>Free Fitfo still works without Pro</Text>
        </View>
      </View>

      <FitfoProExplainer pitch={proPitch} themeMode={themeMode} />

      <View style={styles.creatorCodeBlock}>
        <View style={styles.creatorCodeHeader}>
          <Ionicons color={theme.colors.primary} name="pricetag" size={15} />
          <Text style={styles.creatorCodeTitle}>Creator code</Text>
        </View>
        <View style={styles.creatorCodeRow}>
          <TextInput
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!purchaseBusy && !creatorCodeBusy}
            onChangeText={handleCreatorCodeChange}
            onSubmitEditing={handleApplyCreatorCode}
            placeholder="Enter code"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="done"
            style={styles.creatorCodeInput}
            value={creatorCodeInput}
          />
          {appliedFreePass ? (
            <Pressable
              accessibilityLabel="Remove creator code"
              accessibilityRole="button"
              disabled={purchaseBusy || Boolean(appliedFreePass)}
              onPress={handleClearCreatorCode}
              style={({ pressed }) => [
                styles.creatorCodeIconButton,
                pressed ? styles.creatorCodeButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name="close" size={18} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityLabel="Apply creator code"
              accessibilityRole="button"
              disabled={
                purchaseBusy ||
                creatorCodeBusy ||
                creatorCodeInput.trim().length === 0
              }
              onPress={handleApplyCreatorCode}
              style={({ pressed }) => [
                styles.creatorCodeApplyButton,
                (purchaseBusy ||
                  creatorCodeBusy ||
                  creatorCodeInput.trim().length === 0) &&
                  styles.creatorCodeButtonDisabled,
                pressed ? styles.creatorCodeButtonPressed : null,
              ]}
            >
              {creatorCodeBusy ? (
                <ActivityIndicator color={theme.colors.surface} size="small" />
              ) : (
                <Text style={styles.creatorCodeApplyText}>Apply</Text>
              )}
            </Pressable>
          )}
        </View>
        {creatorCodeState.kind === "free_pass" ? (
          <Text style={[styles.creatorCodeFeedback, styles.creatorCodeSuccess]}>
            {creatorCodeState.code} unlocked free access. Enjoy Fitfo on us.
          </Text>
        ) : creatorCodeState.kind === "code_trial" ? (
          <Text style={[styles.creatorCodeFeedback, styles.creatorCodeSuccess]}>
            {creatorCodeState.code} unlocked {TRIAL_DAYS} days of Pro
            {codeTrialExpiryLabel ? ` until ${codeTrialExpiryLabel}` : ""}.
          </Text>
        ) : creatorCodeState.kind === "invalid" ? (
          <Text style={[styles.creatorCodeFeedback, styles.creatorCodeError]}>
            {creatorCodeState.message}
          </Text>
        ) : null}
      </View>

      {!sdkOk ? (
        <Text style={styles.hint}>
          Subscriptions need a development or production build. You can preview
          this screen in Expo Go.
        </Text>
      ) : !nativeOk ? (
        <Text style={styles.hint}>
          In-app purchases aren&apos;t available in Expo Go. Open this build in a
          dev client or production build to subscribe.
        </Text>
      ) : null}

      {offeringLoading && sdkOk ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={theme.colors.primary} size="small" />
          <Text style={styles.loadingText}>{`Loading ${STORE_PRICING_NAME} pricing…`}</Text>
        </View>
      ) : null}

      {pricingFailedToLoad ? (
        <View style={styles.pricingErrorBlock}>
          <Ionicons
            color={theme.colors.error}
            name="alert-circle-outline"
            size={16}
          />
          <Text style={styles.pricingErrorText}>
            {`Pricing unavailable. We couldn't load your subscription options from ${STORE_NAME}. Try again, or contact support if this keeps happening.`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Retry loading ${STORE_PRICING_NAME} pricing`}
            disabled={offeringLoading}
            onPress={() => {
              void loadPackages(null);
            }}
            style={({ pressed }) => [
              styles.pricingRetryButton,
              pressed ? styles.pricingRetryButtonPressed : null,
            ]}
          >
            <Ionicons
              color={theme.colors.primary}
              name="refresh"
              size={14}
            />
            <Text style={styles.pricingRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <View style={styles.plans}>
        {/* Annual — preselected, "Most Popular / Save N%". */}
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ selected: selectedPlan === "annual" }}
          accessibilityLabel="Select annual plan"
          disabled={busy}
          onPress={() => setSelectedPlan("annual")}
          style={({ pressed }) => [
            styles.planCard,
            selectedPlan === "annual" ? styles.planCardSelected : null,
            pressed ? styles.planCardPressed : null,
          ]}
        >
          <View style={styles.badgeRow}>
            <View style={styles.badge}>
              <Ionicons color={theme.colors.primary} name="flame" size={12} />
              <Text style={styles.badgeText}>Most Popular</Text>
            </View>
            {savingsPercent != null ? (
              <View style={styles.savingsPill}>
                <Text style={styles.savingsPillText}>
                  Save {savingsPercent}%
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.planRow}>
            <View style={styles.radioOuter}>
              {selectedPlan === "annual" ? <View style={styles.radioInner} /> : null}
            </View>
            <View style={styles.planTextBlock}>
              <Text style={styles.planName}>Annual</Text>
              {annualPackage && annualMonthlyEquiv && annualPriceString ? (
                <>
                  <Text style={styles.planPriceLarge}>
                    {annualPriceString}
                    <Text style={styles.planPricePeriod}>/year</Text>
                  </Text>
                  <Text style={styles.planSubLabel}>
                    {annualMonthlyEquiv}/month billed annually
                  </Text>
                </>
              ) : offeringLoading ? (
                <Text style={styles.planSubLabel}>{`Loading ${STORE_PRICING_NAME} price…`}</Text>
              ) : (
                <>
                  <Text style={styles.planPriceLarge}>
                    {annualFallbackPrice}
                    <Text style={styles.planPricePeriod}>/year</Text>
                  </Text>
                  <Text style={[styles.planSubLabel, styles.planSubLabelUnavailable]}>
                    {`Fallback price. Live ${STORE_PRICING_NAME} pricing loads when available.`}
                  </Text>
                </>
              )}
            </View>
          </View>
        </Pressable>

        {/* Monthly — also includes a 7-day free trial intro offer. */}
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ selected: selectedPlan === "monthly" }}
          accessibilityLabel="Select monthly plan"
          disabled={busy}
          onPress={() => setSelectedPlan("monthly")}
          style={({ pressed }) => [
            styles.planCard,
            selectedPlan === "monthly" ? styles.planCardSelected : null,
            pressed ? styles.planCardPressed : null,
          ]}
        >
          <View style={styles.badgeRow}>
            <View style={styles.badge}>
              <Ionicons color={theme.colors.primary} name="gift" size={12} />
              <Text style={styles.badgeText}>{TRIAL_DAYS}-day free trial</Text>
            </View>
          </View>

          <View style={styles.planRow}>
            <View style={styles.radioOuter}>
              {selectedPlan === "monthly" ? <View style={styles.radioInner} /> : null}
            </View>
            <View style={styles.planTextBlock}>
              <Text style={styles.planName}>Monthly</Text>
              {monthlyPackage && monthlyPriceString ? (
                <>
                  <Text style={styles.planPriceLarge}>
                    {monthlyPriceString}
                    <Text style={styles.planPricePeriod}>/month</Text>
                  </Text>
                  <Text style={styles.planSubLabel}>
                    Free for {TRIAL_DAYS} days, then billed every month
                  </Text>
                </>
              ) : offeringLoading ? (
                <Text style={styles.planSubLabel}>{`Loading ${STORE_PRICING_NAME} price…`}</Text>
              ) : (
                <>
                  <Text style={styles.planPriceLarge}>
                    {monthlyFallbackPrice}
                    <Text style={styles.planPricePeriod}>/month</Text>
                  </Text>
                  <Text style={[styles.planSubLabel, styles.planSubLabelUnavailable]}>
                    {`Fallback price. Live ${STORE_PRICING_NAME} pricing loads when available.`}
                  </Text>
                </>
              )}
            </View>
          </View>
        </Pressable>
      </View>

      <View style={styles.footerRow}>
        <Pressable
          accessibilityRole="link"
          disabled={busy}
          hitSlop={6}
          onPress={handleRestore}
          style={styles.footerBtn}
        >
          {purchasingId === "restore" ? (
            <ActivityIndicator color={theme.colors.primary} size="small" />
          ) : (
            <>
              <Ionicons color={theme.colors.primary} name="refresh" size={14} />
              <Text style={styles.footerLink}>Restore Purchases</Text>
            </>
          )}
        </Pressable>
        <Text style={styles.footerSep}>·</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open Terms of Service"
          hitSlop={6}
          onPress={() => void Linking.openURL(TERMS_URL)}
          style={styles.footerBtn}
        >
          <Text style={styles.footerLink}>Terms of Service</Text>
        </Pressable>
        <Text style={styles.footerSep}>·</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open Privacy Policy"
          hitSlop={6}
          onPress={() => void Linking.openURL(PRIVACY_URL)}
          style={styles.footerBtn}
        >
          <Text style={styles.footerLink}>Privacy Policy</Text>
        </Pressable>
      </View>

      {onManageSubscription ? (
        <Pressable
          disabled={busy}
          onPress={handleManage}
          style={styles.linkButton}
        >
          <Text style={styles.linkButtonText}>Manage subscription</Text>
        </Pressable>
      ) : null}

      <Text style={styles.finePrint}>
        {`Payment will be charged to ${BILLED_THROUGH} at confirmation of purchase. ${AUTO_RENEW_CLAUSE} Manage in ${MANAGE_SUBSCRIPTIONS_PATH}.`}
      </Text>
      </ScrollView>

      <View
        style={[
          styles.stickyFooter,
          androidBottomInset > 0
            ? { paddingBottom: Math.max(12, androidBottomInset) }
            : null,
        ]}
      >
        {selectedPackage ? (
          <View style={styles.trialBlockCompact}>
            <Text style={styles.trialPrimary}>
              {TRIAL_DAYS}-day free trial
              {selectedPlan === "annual" && annualPriceString
                ? ` · then ${annualPriceString}/year`
                : selectedPlan === "monthly" && monthlyPriceString
                  ? ` · then ${monthlyPriceString}/month`
                  : ""}
            </Text>
            <Text style={styles.trialSecondary}>
              Cancel before {trialEndLabel} — you won&apos;t be charged.
            </Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ctaLabel}
          disabled={busy || !selectedPackage}
          onPress={handlePurchase}
          style={({ pressed }) => [
            styles.cta,
            busy || !selectedPackage ? styles.ctaDisabled : null,
            pressed ? styles.ctaPressed : null,
          ]}
        >
          {purchasingId === selectedPurchaseId ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <>
              <Text style={styles.ctaText}>{ctaLabel}</Text>
              {selectedPackage ? (
                <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
              ) : null}
            </>
          )}
        </Pressable>
        {ctaSubLabel ? (
          <Text style={styles.ctaSubLabel}>{ctaSubLabel}</Text>
        ) : null}

        {onBackToOnboarding ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Keep using Fitfo free"
            disabled={busy}
            onPress={() => {
              posthog.capture("paywall_continue_free");
              onBackToOnboarding();
            }}
            style={({ pressed }) => [
              styles.continueFree,
              pressed ? styles.continueFreePressed : null,
            ]}
          >
            <Text style={styles.continueFreeText}>Continue with free Fitfo</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    page: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 22,
      paddingTop: 12,
      paddingBottom: 24,
      gap: 14,
    },
    stickyFooter: {
      paddingHorizontal: 22,
      paddingTop: 12,
      paddingBottom: 16,
      gap: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
    },
    trialBlockCompact: {
      gap: 2,
      paddingBottom: 2,
    },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
      paddingBottom: 4,
      zIndex: 2,
    },
    backButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    backButtonPressed: {
      opacity: 0.7,
    },
    topBarTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    topBarSpacer: {
      width: 44,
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
    headerBlock: {
      alignItems: "center",
      gap: 8,
      paddingTop: 0,
    },
    heroIcon: {
      width: 64,
      height: 56,
      alignItems: "center",
      justifyContent: "center",
    },
    logo: {
      width: 40,
      height: 40,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.8,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 34,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -1,
      textAlign: "center",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
      textAlign: "center",
      maxWidth: 320,
    },
    freePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 4,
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
    benefitList: {
      gap: 8,
      marginTop: 4,
    },
    benefitRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    benefitText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "600",
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 18,
      textAlign: "center",
    },
    creatorCodeBlock: {
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(18, 25, 48, 0.04)",
    },
    creatorCodeHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
    },
    creatorCodeTitle: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    creatorCodeHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    creatorCodeRow: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    creatorCodeInput: {
      flex: 1,
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      color: theme.colors.textPrimary,
      paddingHorizontal: 12,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    creatorCodeApplyButton: {
      minWidth: 82,
      minHeight: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 14,
    },
    creatorCodeIconButton: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(18, 25, 48, 0.06)",
    },
    creatorCodeButtonDisabled: {
      opacity: 0.5,
    },
    creatorCodeButtonPressed: {
      opacity: 0.82,
    },
    creatorCodeApplyText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    creatorCodeFeedback: {
      fontSize: 12.5,
      lineHeight: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    creatorCodeSuccess: {
      color: theme.colors.primary,
    },
    creatorCodeError: {
      color: theme.colors.error,
    },
    loadingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    loadingText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
    },
    plans: {
      gap: 12,
      marginTop: 4,
    },
    planCard: {
      borderRadius: 20,
      borderWidth: 2,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingVertical: 16,
      paddingHorizontal: 16,
      gap: 8,
    },
    planCardSelected: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
      ...theme.shadows.primary,
    },
    planCardPressed: {
      opacity: 0.92,
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 8,
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.22)"
          : "rgba(71, 88, 240, 0.18)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    badgeText: {
      color: theme.colors.primary,
      fontSize: 10.5,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    savingsPill: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(71, 88, 240, 0.12)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    savingsPillText: {
      color: theme.colors.textPrimary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    planRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    radioOuter: {
      width: 22,
      height: 22,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    radioInner: {
      width: 12,
      height: 12,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    planTextBlock: {
      flex: 1,
      gap: 2,
    },
    planName: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 1.2,
    },
    planPriceLarge: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.6,
    },
    planPricePeriod: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    planSubLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    planPriceUnavailable: {
      color: theme.colors.textMuted,
    },
    planSubLabelUnavailable: {
      color: theme.colors.textMuted,
      fontStyle: "italic",
    },
    pricingErrorBlock: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 80, 60, 0.10)"
          : "rgba(255, 80, 60, 0.08)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 80, 60, 0.32)"
          : "rgba(255, 80, 60, 0.24)",
    },
    pricingErrorText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 12.5,
      lineHeight: 17,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    pricingRetryButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.primary,
    },
    pricingRetryButtonPressed: {
      opacity: 0.8,
    },
    pricingRetryText: {
      color: theme.colors.primary,
      fontSize: 12.5,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    trialBlock: {
      gap: 4,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(71, 88, 240, 0.06)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.22)"
          : "rgba(71, 88, 240, 0.18)",
      marginTop: 4,
    },
    trialPrimary: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    trialSecondary: {
      color: theme.colors.textSecondary,
      fontSize: 12.5,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    cta: {
      marginTop: 0,
      minHeight: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 10,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    ctaDisabled: {
      opacity: 0.65,
    },
    ctaPressed: {
      opacity: 0.9,
    },
    ctaText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    ctaSubLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      textAlign: "center",
    },
    continueFree: {
      marginTop: 4,
      minHeight: 44,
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
    continueFreePressed: {
      opacity: 0.75,
    },
    continueFreeText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 6,
    },
    footerBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 4,
    },
    footerLink: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    footerSep: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
    linkButton: {
      paddingVertical: 6,
      alignItems: "center",
    },
    linkButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textDecorationLine: "underline",
    },
    finePrint: {
      color: theme.colors.textMuted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: "center",
      marginTop: 4,
    },
    successRoot: {
      flex: 1,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 28,
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
    },
    successIconWrap: {
      width: 112,
      height: 112,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
      marginBottom: 4,
    },
    successEyebrow: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    successTitle: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -1.2,
      textAlign: "center",
      maxWidth: 340,
    },
    successBody: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 340,
    },
    successCta: {
      alignSelf: "stretch",
      maxWidth: 360,
      marginTop: 18,
    },
  });
