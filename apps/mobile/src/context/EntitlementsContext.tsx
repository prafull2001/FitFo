import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Alert } from "react-native";

import {
  FREE_LIMITS,
  bumpFreeUsage,
  getFreeUsage,
  type FreeFeature,
  type FreeUsage,
} from "../lib/freemium";

/**
 * App-wide Fitfo Pro entitlement + free-usage state. Lets any screen check
 * whether a feature is unlocked and trigger the contextual upgrade prompt,
 * without prop-drilling `isPro` from App.tsx everywhere.
 *
 * Free limits are client-side for now (see `lib/freemium.ts`).
 */

const EMPTY_USAGE: FreeUsage = {
  import: 0,
  ai_demo: 0,
  sample_workout: 0,
};

export type EntitlementsContextValue = {
  isPro: boolean;
  /** True while subscription status is still resolving — don't show upgrade prompts yet. */
  isProLoading: boolean;
  usage: FreeUsage;
  /** True when the user may use the feature now (Pro, or has a free use left). */
  canUse: (feature: FreeFeature) => boolean;
  /**
   * Gate an action: when allowed, consume one free use (no-op for Pro) and
   * return true. When the free allowance is spent, open the upgrade prompt and
   * return false.
   */
  consume: (feature: FreeFeature, promptKey: string) => boolean;
  /** Open the upgrade prompt directly (e.g. tapping a locked element). No-op for Pro. */
  promptUpgrade: (promptKey: string) => void;
};

const EntitlementsContext = createContext<EntitlementsContextValue | null>(null);

export function EntitlementsProvider({
  children,
  isPro,
  isProLoading = false,
  userId,
  onPromptUpgrade,
}: {
  children: ReactNode;
  isPro: boolean;
  isProLoading?: boolean;
  userId: string | null;
  onPromptUpgrade: (promptKey: string) => void;
}) {
  const [usage, setUsage] = useState<FreeUsage>(EMPTY_USAGE);

  useEffect(() => {
    let cancelled = false;
    void getFreeUsage(userId).then((next) => {
      if (!cancelled) {
        setUsage(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const canUse = useCallback(
    (feature: FreeFeature) => isPro || usage[feature] < FREE_LIMITS[feature],
    [isPro, usage],
  );

  const promptUpgrade = useCallback(
    (promptKey: string) => {
      if (isPro) {
        return;
      }
      if (isProLoading) {
        Alert.alert(
          "Checking subscription",
          "One moment while we confirm your Fitfo Pro status.",
        );
        return;
      }
      onPromptUpgrade(promptKey);
    },
    [isPro, isProLoading, onPromptUpgrade],
  );

  const consume = useCallback(
    (feature: FreeFeature, promptKey: string) => {
      if (isPro) {
        return true;
      }
      if (usage[feature] < FREE_LIMITS[feature]) {
        setUsage((prev) => ({ ...prev, [feature]: prev[feature] + 1 }));
        void bumpFreeUsage(userId, feature);
        return true;
      }
      onPromptUpgrade(promptKey);
      return false;
    },
    [isPro, usage, userId, onPromptUpgrade],
  );

  const value = useMemo<EntitlementsContextValue>(
    () => ({ isPro, isProLoading, usage, canUse, consume, promptUpgrade }),
    [isPro, isProLoading, usage, canUse, consume, promptUpgrade],
  );

  return (
    <EntitlementsContext.Provider value={value}>
      {children}
    </EntitlementsContext.Provider>
  );
}

/**
 * Read entitlements. Returns a safe Pro-by-default fallback when used outside a
 * provider, so isolated screens / previews never crash or accidentally lock.
 */
export function useEntitlements(): EntitlementsContextValue {
  const ctx = useContext(EntitlementsContext);
  if (ctx) {
    return ctx;
  }
  return {
    isPro: true,
    isProLoading: false,
    usage: EMPTY_USAGE,
    canUse: () => true,
    consume: () => true,
    promptUpgrade: () => undefined,
  };
}
