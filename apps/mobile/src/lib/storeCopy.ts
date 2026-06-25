import { Platform } from "react-native";

// Android builds are billed through Google Play; iOS (plus Apple's other
// platforms and web) go through the Apple App Store. Keep user-facing store /
// billing copy accurate to the platform the build actually runs on — and worded
// to match how each store really works, not a literal "App Store" -> "Google
// Play" swap. Only Android diverges; everything else falls back to Apple copy.
const IS_ANDROID = Platform.OS === "android";

/** Store brand for prose like "Update in {STORE_NAME}". */
export const STORE_NAME = IS_ANDROID ? "Google Play" : "the App Store";

/** Noun for the in-store rating ask, e.g. "leave a quick {STORE_REVIEW_NAME}". */
export const STORE_REVIEW_NAME = IS_ANDROID
  ? "Google Play review"
  : "App Store review";

/** Source of live pricing, e.g. "Loading {STORE_PRICING_NAME} pricing…". */
export const STORE_PRICING_NAME = IS_ANDROID ? "Google Play" : "App Store";

/**
 * Where the user manages or cancels a subscription, as a prose path.
 * Android subscriptions live in the Play Store app, not device Settings.
 */
export const MANAGE_SUBSCRIPTIONS_PATH = IS_ANDROID
  ? "the Play Store → Payments & subscriptions → Subscriptions"
  : "Settings → Apple ID → Subscriptions";

/** What billing is charged through, e.g. "billed through {BILLED_THROUGH}". */
export const BILLED_THROUGH = IS_ANDROID ? "Google Play" : "your Apple ID";

/** Account a subscription is tied to, e.g. "subscription on this {SUBSCRIPTION_ACCOUNT}". */
export const SUBSCRIPTION_ACCOUNT = IS_ANDROID ? "Google account" : "Apple ID";

/** Pre-charge trial reminder sentence (both stores notify before a trial ends). */
export const TRIAL_REMINDER = IS_ANDROID
  ? "Google Play reminds you before your trial ends, so it never sneaks up on you."
  : "Apple sends a heads-up so the trial never sneaks up on you.";

/**
 * Auto-renew + cancellation clause. Apple enforces "cancel ≥24h before the
 * period ends"; Google Play simply lets you cancel any time before the renewal
 * date, so the Android wording reflects that rather than copying Apple's rule.
 */
export const AUTO_RENEW_CLAUSE = IS_ANDROID
  ? "Subscriptions renew automatically until you cancel, which you can do any time before your renewal date."
  : "Subscriptions automatically renew unless cancelled at least 24 hours before the end of the current period.";
