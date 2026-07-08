import { useCallback, useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import Purchases, {
  type CustomerInfo,
  type PurchasesPackage,
} from "react-native-purchases";

import { hasBillingBypassForUser } from "../lib/billingBypass";
import { MANAGE_SUBSCRIPTIONS_PATH } from "../lib/storeCopy";
import {
  APPLE_MANAGE_SUBSCRIPTIONS_URL,
  configureRevenueCat,
  getCustomerInfo,
  getRevenueCatErrorMessage,
  hasFitfoPro,
  isRevenueCatSdkAvailable,
  logOutRevenueCat,
  PLAY_MANAGE_SUBSCRIPTIONS_URL,
  presentFitfoPaywallIfNeeded,
  presentRevenueCatCustomerCenter,
  purchasePackage,
  purchaseProductId,
  restoreRevenueCatPurchases,
} from "../lib/revenueCat";
import type { UserProfile } from "../types";

/**
 * Set to true to disable all Purchases SDK calls (local dev without keys).
 * Release builds should keep this false when Apple IAP is wired.
 */
const REVENUECAT_SDK_DISABLED = process.env.EXPO_PUBLIC_REVENUECAT_DISABLED === "1";

export function useRevenueCat(profile: UserProfile | null) {
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null);
  const [isConfigured, setIsConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountBypass =
    (profile ? hasBillingBypassForUser(profile) : false) ||
    Boolean(profile?.fitfo_pro_bypass);
  const hasPro = accountBypass || hasFitfoPro(customerInfo);

  const refreshCustomerInfo = useCallback(async (options?: { silent?: boolean }) => {
    if (REVENUECAT_SDK_DISABLED || accountBypass) {
      return null;
    }
    if (!isRevenueCatSdkAvailable()) {
      return null;
    }
    if (!options?.silent) {
      setIsLoading(true);
    }
    setError(null);

    try {
      const info = await getCustomerInfo();
      // RevenueCat can briefly return stale entitlements right after purchase.
      // Keep the local pro grant until the server snapshot catches up.
      setCustomerInfo((previous) => {
        if (previous && hasFitfoPro(previous) && !hasFitfoPro(info)) {
          return previous;
        }
        return info;
      });
      return info;
    } catch (refreshError) {
      setError(
        getRevenueCatErrorMessage(
          refreshError,
          "Unable to refresh your subscription status.",
        ),
      );
      return null;
    } finally {
      if (!options?.silent) {
        setIsLoading(false);
      }
    }
  }, [accountBypass]);

  useEffect(() => {
    if (!profile?.id) {
      setCustomerInfo(null);
      setIsConfigured(false);
      setError(null);
      return;
    }

    if (accountBypass) {
      setCustomerInfo(null);
      setIsConfigured(true);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (REVENUECAT_SDK_DISABLED) {
      setCustomerInfo(null);
      setIsConfigured(true);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (!isRevenueCatSdkAvailable()) {
      setCustomerInfo(null);
      setIsConfigured(true);
      setIsLoading(false);
      setError(null);
      return;
    }

    let isMounted = true;
    let listener: ((updatedCustomerInfo: CustomerInfo) => void) | null = null;

    const setupRevenueCat = async () => {
      setIsLoading(true);
      setError(null);

      try {
        await configureRevenueCat(profile.id);
        const info = await getCustomerInfo();

        if (!isMounted) {
          return;
        }

        setCustomerInfo(info);
        setIsConfigured(true);

        listener = (updatedCustomerInfo: CustomerInfo) => {
          setCustomerInfo((previous) => {
            if (
              previous &&
              hasFitfoPro(previous) &&
              !hasFitfoPro(updatedCustomerInfo)
            ) {
              return previous;
            }
            return updatedCustomerInfo;
          });
        };
        Purchases.addCustomerInfoUpdateListener(listener);
      } catch (setupError) {
        if (isMounted) {
          setError(
            getRevenueCatErrorMessage(
              setupError,
              "Unable to initialize subscriptions.",
            ),
          );
          setIsConfigured(false);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    void setupRevenueCat();

    return () => {
      isMounted = false;
      if (listener && isRevenueCatSdkAvailable()) {
        Purchases.removeCustomerInfoUpdateListener(listener);
      }
    };
  }, [profile?.id, profile?.email, profile?.phone, profile?.fitfo_pro_bypass, accountBypass]);

  const purchaseProduct = useCallback(async (productId: string) => {
    if (REVENUECAT_SDK_DISABLED || accountBypass) {
      return true;
    }
    if (!isRevenueCatSdkAvailable()) {
      return false;
    }
    setIsLoading(true);
    setError(null);

    try {
      const result = await purchaseProductId(productId);
      if (result.customerInfo) {
        setCustomerInfo(result.customerInfo);
      }
      return result.hasAccess;
    } catch (purchaseError) {
      setError(
        getRevenueCatErrorMessage(
          purchaseError,
          "Unable to complete purchase. Please try again.",
        ),
      );
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [accountBypass]);

  const purchaseRevenueCatPackage = useCallback(async (packageToPurchase: PurchasesPackage) => {
    if (REVENUECAT_SDK_DISABLED || accountBypass) {
      return true;
    }
    if (!isRevenueCatSdkAvailable()) {
      return false;
    }
    setIsLoading(true);
    setError(null);

    try {
      const result = await purchasePackage(packageToPurchase);
      if (result.customerInfo) {
        setCustomerInfo(result.customerInfo);
      }
      return result.hasAccess;
    } catch (purchaseError) {
      setError(
        getRevenueCatErrorMessage(
          purchaseError,
          "Unable to complete purchase. Please try again.",
        ),
      );
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [accountBypass]);

  const presentPaywall = useCallback(async () => {
    if (REVENUECAT_SDK_DISABLED || accountBypass) {
      return true;
    }
    if (!isRevenueCatSdkAvailable()) {
      return false;
    }
    setIsLoading(true);
    setError(null);

    try {
      const result = await presentFitfoPaywallIfNeeded();
      setCustomerInfo(result.customerInfo);
      return result.hasAccess;
    } catch (paywallError) {
      setError(
        getRevenueCatErrorMessage(paywallError, "Unable to open the paywall."),
      );
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [accountBypass]);

  const restorePurchases = useCallback(async () => {
    if (REVENUECAT_SDK_DISABLED || accountBypass) {
      return true;
    }
    if (!isRevenueCatSdkAvailable()) {
      return false;
    }
    setIsLoading(true);
    setError(null);

    try {
      const result = await restoreRevenueCatPurchases();
      setCustomerInfo(result.customerInfo);
      return result.hasAccess;
    } catch (restoreError) {
      setError(
        getRevenueCatErrorMessage(
          restoreError,
          "Unable to restore purchases right now.",
        ),
      );
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [accountBypass]);

  const openCustomerCenter = useCallback(async () => {
    setError(null);

    const fallbackUrl =
      Platform.OS === "android"
        ? PLAY_MANAGE_SUBSCRIPTIONS_URL
        : APPLE_MANAGE_SUBSCRIPTIONS_URL;

    const openStoreFallback = async () => {
      try {
        await Linking.openURL(fallbackUrl);
        return true;
      } catch {
        setError(
          `Unable to open subscription management. Open ${MANAGE_SUBSCRIPTIONS_PATH} to cancel.`,
        );
        return false;
      }
    };

    if (REVENUECAT_SDK_DISABLED || accountBypass || !isRevenueCatSdkAvailable()) {
      return openStoreFallback();
    }

    try {
      const presented = await presentRevenueCatCustomerCenter();
      if (!presented) {
        return openStoreFallback();
      }
      await refreshCustomerInfo();
      return true;
    } catch (customerCenterError) {
      setError(
        getRevenueCatErrorMessage(
          customerCenterError,
          "Unable to open subscription management.",
        ),
      );
      return openStoreFallback();
    }
  }, [refreshCustomerInfo, accountBypass]);

  const logOut = useCallback(async () => {
    setCustomerInfo(null);
    setIsConfigured(false);
    setError(null);
    if (REVENUECAT_SDK_DISABLED) {
      return;
    }
    await logOutRevenueCat().catch(() => undefined);
  }, []);

  return {
    customerInfo,
    hasPro,
    isConfigured,
    isLoading,
    error,
    refreshCustomerInfo,
    purchaseProduct,
    purchasePackage: purchaseRevenueCatPackage,
    presentPaywall,
    restorePurchases,
    openCustomerCenter,
    logOut,
  };
}
