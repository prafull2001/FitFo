import Constants, { ExecutionEnvironment } from "expo-constants";
import Purchases, {
  LOG_LEVEL,
  type CustomerInfo,
  type PurchasesOffering,
  type PurchasesPackage,
} from "react-native-purchases";
import RevenueCatUI, { PAYWALL_RESULT } from "react-native-purchases-ui";
import { Platform } from "react-native";

export const FITFO_PRO_ENTITLEMENT = "pro";
export const REVENUECAT_OFFERING_ID = "default";
export const REVENUECAT_CREATOR_CODE_OFFERING_ID = "creator_code";

export const REVENUECAT_PRODUCT_IDS = {
  monthly: "fitfo_premium_monthly",
  yearly: "fitfo_premium_annual",
} as const;

let configuredUserId: string | null = null;

/**
 * RevenueCat Paywalls / Customer Center need native modules. Expo Go and web
 * run in "Preview" mode and call into a web path that expects `document`,
 * which spams errors if we present the paywall.
 */
export function isRevenueCatNativePaywallSupported(): boolean {
  if (Platform.OS === "web") {
    return false;
  }
  return Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
}

function readExtraKey(name: "revenueCatAppleApiKey" | "revenueCatGoogleApiKey"): string {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const v = extra?.[name];
  return typeof v === "string" ? v.trim() : "";
}

/**
 * RevenueCat public SDK key for this platform (set at build time via env / app.config extra).
 * iOS TestFlight and App Store builds must use the **App Store** key from the RevenueCat
 * dashboard (`appl_...`). Sandbox `test_...` keys trigger a native "Wrong API Key" exit.
 */
export function getRevenueCatSdkApiKey(): string {
  if (Platform.OS === "android") {
    return (
      readExtraKey("revenueCatGoogleApiKey") ||
      (process.env.EXPO_PUBLIC_REVENUECAT_GOOGLE_API_KEY ?? "").trim()
    );
  }
  return (
    readExtraKey("revenueCatAppleApiKey") ||
    (process.env.EXPO_PUBLIC_REVENUECAT_APPLE_API_KEY ?? "").trim() ||
    (process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? "").trim() ||
    (process.env.EXPO_PUBLIC_RC_API_KEY ?? "").trim()
  );
}

function asErrorRecord(error: unknown): Record<string, unknown> | null {
  return error && typeof error === "object" ? (error as Record<string, unknown>) : null;
}

export function getRevenueCatErrorMessage(
  error: unknown,
  fallback = "RevenueCat request failed.",
) {
  const record = asErrorRecord(error);
  const message = record?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}

export function isRevenueCatUserCancelled(error: unknown) {
  const record = asErrorRecord(error);
  return record?.userCancelled === true || record?.code === "PURCHASE_CANCELLED";
}

/**
 * True when this binary has a RevenueCat public SDK key suitable for this build.
 * Missing key: skip the SDK (no throws). Release + `test_` key: skip to avoid
 * RevenueCat's native forced exit — use an `appl_`/`goog_` key for store builds.
 */
export function isRevenueCatSdkAvailable(): boolean {
  const apiKey = getRevenueCatSdkApiKey();
  if (!apiKey) {
    return false;
  }
  if (!__DEV__ && apiKey.toLowerCase().startsWith("test_")) {
    return false;
  }
  return true;
}

export async function configureRevenueCat(userId: string) {
  await Purchases.setLogLevel(__DEV__ ? LOG_LEVEL.DEBUG : LOG_LEVEL.INFO);

  if (!isRevenueCatSdkAvailable()) {
    return;
  }

  if (configuredUserId === userId) {
    return;
  }

  const apiKey = getRevenueCatSdkApiKey();

  if (configuredUserId) {
    await Purchases.logIn(userId);
  } else {
    // Await configure so reconnect / getCustomerInfo never races a half-init SDK.
    await Purchases.configure({
      apiKey,
      appUserID: userId,
    });
  }

  configuredUserId = userId;
}

export async function logOutRevenueCat() {
  if (!configuredUserId) {
    return;
  }

  configuredUserId = null;
  await Purchases.logOut();
}

export function hasFitfoPro(customerInfo: CustomerInfo | null) {
  return Boolean(customerInfo?.entitlements.active[FITFO_PRO_ENTITLEMENT]);
}

export interface RevenueCatSyncSubscriptionSnapshot {
  subscription_status?: string;
  product_id?: string | null;
  trial_started_at?: string | null;
  expires_at?: string | null;
  purchase_date?: string | null;
  period_type?: string | null;
  is_active?: boolean;
  unsubscribe_detected_at?: string | null;
  billing_issue_detected_at?: string | null;
}

function readEntitlementPeriodType(
  entitlement: Record<string, unknown> | undefined,
): string | null {
  const periodType = entitlement?.periodType;
  if (typeof periodType !== "string" || !periodType.trim()) {
    return null;
  }
  return periodType.trim().toLowerCase();
}

export function buildRevenueCatSyncSubscriptionSnapshot(
  customerInfo: CustomerInfo | null,
): RevenueCatSyncSubscriptionSnapshot | null {
  if (!customerInfo) {
    return null;
  }

  const active = customerInfo.entitlements.active[FITFO_PRO_ENTITLEMENT] as unknown as
    | Record<string, unknown>
    | undefined;
  const all = customerInfo.entitlements.all[FITFO_PRO_ENTITLEMENT] as unknown as
    | Record<string, unknown>
    | undefined;
  const entitlement = active ?? all;
  if (!entitlement) {
    return { subscription_status: "unknown", is_active: false };
  }

  const periodType = readEntitlementPeriodType(entitlement);
  const isActive = Boolean(active);
  const productId =
    typeof entitlement.productIdentifier === "string"
      ? entitlement.productIdentifier
      : null;
  const expiresAt =
    typeof entitlement.expirationDate === "string" ? entitlement.expirationDate : null;
  const purchaseDate =
    typeof entitlement.latestPurchaseDate === "string"
      ? entitlement.latestPurchaseDate
      : typeof entitlement.originalPurchaseDate === "string"
        ? entitlement.originalPurchaseDate
        : null;
  const unsubscribeDetectedAt =
    typeof entitlement.unsubscribeDetectedAt === "string"
      ? entitlement.unsubscribeDetectedAt
      : null;
  const billingIssueDetectedAt =
    typeof entitlement.billingIssueDetectedAt === "string"
      ? entitlement.billingIssueDetectedAt
      : null;

  let subscriptionStatus = "unknown";
  if (billingIssueDetectedAt && isActive) {
    subscriptionStatus = "active";
  } else if (!isActive) {
    subscriptionStatus = "expired";
  } else if (unsubscribeDetectedAt) {
    subscriptionStatus = "cancelled";
  } else if (periodType === "trial") {
    subscriptionStatus = "trialing";
  } else if (isActive) {
    subscriptionStatus = "active";
  }

  return {
    subscription_status: subscriptionStatus,
    product_id: productId,
    trial_started_at: periodType === "trial" ? purchaseDate : null,
    expires_at: expiresAt,
    purchase_date: purchaseDate,
    period_type: periodType,
    is_active: isActive,
    unsubscribe_detected_at: unsubscribeDetectedAt,
    billing_issue_detected_at: billingIssueDetectedAt,
  };
}

export async function getCustomerInfo() {
  return Purchases.getCustomerInfo();
}

export async function getOfferingById(
  offeringId?: string | null,
): Promise<PurchasesOffering | null> {
  try {
    const offerings = await Purchases.getOfferings();
    // TEMP DEBUG — remove once paywall pricing is confirmed working in dev/sandbox.
    // eslint-disable-next-line no-console
    console.log("[RC DEBUG] getOfferings →", JSON.stringify({
      requestedOfferingId: offeringId ?? null,
      currentIdentifier: offerings.current?.identifier ?? null,
      currentPackageCount: offerings.current?.availablePackages.length ?? 0,
      currentAnnualProduct: offerings.current?.annual?.product.identifier ?? null,
      currentMonthlyProduct: offerings.current?.monthly?.product.identifier ?? null,
      allOfferingIds: Object.keys(offerings.all),
      defaultOfferingPackages:
        offerings.all[REVENUECAT_OFFERING_ID]?.availablePackages.map((p) => ({
          id: p.identifier,
          productId: p.product.identifier,
          priceString: p.product.priceString,
        })) ?? null,
    }, null, 2));

    if (offeringId) {
      return offerings.all[offeringId] ?? null;
    }

    return offerings.current ?? offerings.all[REVENUECAT_OFFERING_ID] ?? null;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.log("[RC DEBUG] getOfferings threw →", error);
    throw error;
  }
}

export async function getCurrentOffering(): Promise<PurchasesOffering | null> {
  return getOfferingById();
}

export function getPackageByProductId(
  offering: PurchasesOffering,
  productId: string,
): PurchasesPackage | null {
  return (
    offering.availablePackages.find(
      (availablePackage) =>
        availablePackage.product.identifier === productId ||
        // Google Play product identifiers come back as "<subscriptionId>:<basePlanId>";
        // match the subscription id portion so Android purchases resolve.
        availablePackage.product.identifier.split(":")[0] === productId ||
        availablePackage.identifier === productId,
    ) ?? null
  );
}

export function getAnnualPackage(offering: PurchasesOffering): PurchasesPackage | null {
  return (
    offering.annual ??
    offering.availablePackages.find(
      (availablePackage) =>
        availablePackage.packageType === Purchases.PACKAGE_TYPE.ANNUAL ||
        availablePackage.identifier === "$rc_annual" ||
        availablePackage.identifier === "annual" ||
        availablePackage.product.subscriptionPeriod === "P1Y" ||
        availablePackage.product.identifier === REVENUECAT_PRODUCT_IDS.yearly,
    ) ??
    null
  );
}

export function getMonthlyPackage(offering: PurchasesOffering): PurchasesPackage | null {
  return (
    offering.monthly ??
    offering.availablePackages.find(
      (availablePackage) =>
        availablePackage.packageType === Purchases.PACKAGE_TYPE.MONTHLY ||
        availablePackage.identifier === "$rc_monthly" ||
        availablePackage.identifier === "monthly" ||
        availablePackage.product.subscriptionPeriod === "P1M" ||
        availablePackage.product.identifier === REVENUECAT_PRODUCT_IDS.monthly,
    ) ??
    null
  );
}

/** True when the store product includes a free introductory period (e.g. 3-day trial). */
export function packageHasIntroTrial(
  packageToCheck: PurchasesPackage | null | undefined,
): boolean {
  const intro = packageToCheck?.product?.introPrice;
  if (!intro) {
    return false;
  }
  return intro.price === 0;
}

export async function getPaywallPackages(options?: { offeringId?: string | null }) {
  const offering = await getOfferingById(options?.offeringId ?? null);
  return {
    offering,
    annualPackage: offering ? getAnnualPackage(offering) : null,
    monthlyPackage: offering ? getMonthlyPackage(offering) : null,
  };
}

export async function setRevenueCatAttributes(
  attributes: Record<string, string | null | undefined>,
) {
  const normalized: Record<string, string> = {};
  Object.entries(attributes).forEach(([key, value]) => {
    normalized[key] = value ?? "";
  });
  await Purchases.setAttributes(normalized);
}

export async function purchasePackage(packageToPurchase: PurchasesPackage) {
  try {
    const result = await Purchases.purchasePackage(packageToPurchase);
    return {
      customerInfo: result.customerInfo,
      hasAccess: hasFitfoPro(result.customerInfo),
      cancelled: false,
    };
  } catch (error) {
    if (isRevenueCatUserCancelled(error)) {
      return {
        customerInfo: null,
        hasAccess: false,
        cancelled: true,
      };
    }

    throw error;
  }
}

export async function purchaseProductId(productId: string) {
  const offering = await getCurrentOffering();
  if (!offering) {
    throw new Error("No RevenueCat offering is configured.");
  }

  const packageToPurchase = getPackageByProductId(offering, productId);
  if (!packageToPurchase) {
    throw new Error(`RevenueCat product is not available: ${productId}`);
  }

  return purchasePackage(packageToPurchase);
}

export async function restoreRevenueCatPurchases() {
  if (!isRevenueCatSdkAvailable()) {
    return {
      customerInfo: null,
      hasAccess: false,
    };
  }
  const customerInfo = await Purchases.restorePurchases();
  return {
    customerInfo,
    hasAccess: hasFitfoPro(customerInfo),
  };
}

export async function presentFitfoPaywallIfNeeded() {
  if (!isRevenueCatSdkAvailable()) {
    return {
      result: PAYWALL_RESULT.NOT_PRESENTED,
      customerInfo: null,
      hasAccess: false,
      purchased: false,
    };
  }

  const customerInfo = await Purchases.getCustomerInfo();

  if (!isRevenueCatNativePaywallSupported()) {
    return {
      result: PAYWALL_RESULT.NOT_PRESENTED,
      customerInfo,
      hasAccess: hasFitfoPro(customerInfo),
      purchased: false,
    };
  }

  const result = await RevenueCatUI.presentPaywallIfNeeded({
    requiredEntitlementIdentifier: FITFO_PRO_ENTITLEMENT,
  });
  const latestInfo = await Purchases.getCustomerInfo();

  return {
    result,
    customerInfo: latestInfo,
    hasAccess: hasFitfoPro(latestInfo),
    purchased:
      result === PAYWALL_RESULT.PURCHASED || result === PAYWALL_RESULT.RESTORED,
  };
}

/**
 * Present the RevenueCat-native customer center (manage / restore / cancel).
 * Returns `true` when the sheet was actually shown, so callers can fall back
 * to Apple's subscription management URL in Expo Go / dev builds without the
 * SDK linked.
 */
export async function presentRevenueCatCustomerCenter(): Promise<boolean> {
  if (!isRevenueCatNativePaywallSupported() || !isRevenueCatSdkAvailable()) {
    return false;
  }
  await RevenueCatUI.presentCustomerCenter();
  return true;
}

/**
 * Apple's native subscription management page. Opens Settings → Apple ID →
 * Subscriptions on iOS. Always available, no native modules required.
 */
export const APPLE_MANAGE_SUBSCRIPTIONS_URL =
  "https://apps.apple.com/account/subscriptions";

/** Android equivalent — Play Store subscription management. */
export const PLAY_MANAGE_SUBSCRIPTIONS_URL =
  "https://play.google.com/store/account/subscriptions";
