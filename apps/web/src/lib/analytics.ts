/**
 * Thin analytics seam over posthog-js.
 *
 * Launch-critical events use the canonical names Ari asked for (landing_page_opened,
 * ios_clicked, checkout_started, …). Legacy funnel names (presale_viewed,
 * checkout_opened, …) are mirrored where dashboards already depend on them.
 *
 * Safe to call before init or on the server — both no-op rather than throw.
 */

import posthog from "posthog-js";

/** Identifies which creator's landing/checkout an event belongs to. */
export interface CreatorContext {
  handle?: string | null;
  coach_id?: string | null;
}

/** Legacy creator-landing funnel (kept for existing PostHog insights). */
export type FunnelEvent =
  | "storefront_viewed"
  | "checkout_cta_clicked"
  | "checkout_opened"
  | "payment_submitted"
  | "purchase_completed"
  | "presale_viewed"
  | "presale_form_opened"
  | "presale_phone_submitted"
  | "presale_reserve_viewed"
  | "presale_reserve_opened"
  | "presale_quiz_completed"
  | "live_rsvp_cta_clicked";

/** Canonical launch funnel — one name per step, web + mobile. */
export type LaunchEvent =
  | "landing_page_opened"
  | "ios_clicked"
  | "android_clicked"
  | "email_phone_captured"
  | "checkout_started"
  | "card_hold_payment_completed"
  | "app_opened"
  | "account_created"
  | "program_joined"
  | "first_workout_viewed"
  | "first_workout_logged"
  | "community_joined"
  | "user_returned_next_day"
  | "cancel_refund_request";

/** Coach dashboard ops (Growth Charge unpaid, etc.). */
export type CoachOpsEvent =
  | "coach_presale_charge_started"
  | "coach_presale_charge_completed"
  | "coach_presale_charge_failed";

export type AnalyticsEvent = FunnelEvent | LaunchEvent | CoachOpsEvent;

export type LaunchPage =
  | "2on1_presale"
  | "creator_presale"
  | "creator_storefront"
  | "creator_webinar"
  | "launch_link"
  | "open_app"
  | "redeem_app"
  | "home";

function capture(
  event: AnalyticsEvent,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  if (typeof window === "undefined") return;
  if (!posthog.__loaded) return;
  try {
    posthog.capture(event, props);
  } catch {
    /* analytics must never break the page */
  }
}

/** Fire a funnel or launch event. */
export function track(
  event: AnalyticsEvent,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture(event, props);
}

/** Landing page view — also mirrors legacy presale/storefront events when applicable. */
export function trackLandingPageOpened(
  page: LaunchPage,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("landing_page_opened", { page, ...props });
  if (page === "2on1_presale" || page === "creator_presale") {
    capture("presale_viewed", props);
  }
  if (page === "creator_storefront") {
    capture("storefront_viewed", props);
  }
}

/** Contact captured before checkout (phone and/or email). */
export function trackEmailPhoneCaptured(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("email_phone_captured", props);
  capture("presale_phone_submitted", props);
}

/** Presale tap-through quiz finished (all four answers). */
export function trackPresaleQuizCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("presale_quiz_completed", props);
}

/** Stripe checkout session opened / pay flow started. */
export function trackCheckoutStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("checkout_started", props);
  capture("checkout_opened", props);
}

/** $0 card hold or successful payment (presale reserve or paid checkout). */
export function trackCardHoldPaymentCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("card_hold_payment_completed", props);
  if (props.flow === "paid") {
    capture("purchase_completed", props);
  } else {
    capture("payment_submitted", props);
  }
}

export function trackIosClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("ios_clicked", props);
}

export function trackAndroidClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("android_clicked", props);
}

export function trackCancelRefundRequest(
  props: Record<string, unknown> = {},
): void {
  capture("cancel_refund_request", props);
}

/** Coach confirmed Charge unpaid (after dry-run preview). */
export function trackCoachPresaleChargeStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("coach_presale_charge_started", props);
}

/** Charge unpaid API finished (Stripe invoicing kicked off). */
export function trackCoachPresaleChargeCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("coach_presale_charge_completed", props);
}

/** Charge unpaid threw or timed out before a result. */
export function trackCoachPresaleChargeFailed(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("coach_presale_charge_failed", props);
}

export { posthog };
