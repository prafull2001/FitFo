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
  | "join_now_clicked"
  | "apply_started"
  | "apply_basics_completed"
  | "apply_application_completed"
  | "apply_plan_selected"
  | "email_phone_captured"
  | "contact_captured"
  | "checkout_started"
  | "card_hold_payment_completed"
  | "free_trial_started"
  | "signed_up"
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
  // Do NOT gate on `posthog.__loaded`: posthog-js buffers capture() calls made
  // before the library finishes loading and flushes them once ready. Dropping
  // early events here silently undercounts fast CTA clicks (which then look
  // fewer than downstream contacts). The try/catch keeps analytics from ever
  // breaking the page if posthog isn't initialized at all.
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

/**
 * Every "Join now" / "Start free trial" CTA click. This is the top-of-funnel
 * intent signal — fire it on EVERY CTA so the funnel's click count is never
 * undercounted (a contact can never exceed clicks). Mirrors the legacy
 * `checkout_cta_clicked` name existing dashboards depend on.
 */
export function trackJoinNowClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("join_now_clicked", props);
  capture("checkout_cta_clicked", props);
  capture("apply_started", props);
}

/** JN / creator apply modal opened — alias of join intent for funnel charts. */
export function trackApplyStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("apply_started", props);
  capture("join_now_clicked", props);
}

/** Name / phone / email captured on the apply basics step (before payment). */
export function trackApplyBasicsCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("apply_basics_completed", props);
  capture("contact_captured", props);
  capture("email_phone_captured", props);
}

/** Freeform / tap quiz finished (why + struggle, or creator 4-tap quiz). */
export function trackApplyApplicationCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("apply_application_completed", props);
  capture("presale_quiz_completed", props);
}

/** Plan tier chosen — about to open Stripe / hosted checkout. */
export function trackApplyPlanSelected(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("apply_plan_selected", props);
}

/**
 * Contact captured — fire ONLY after a successful contact submission (never on
 * blur, step change, or page load). `contact_captured` is the canonical name;
 * legacy `email_phone_captured` / `presale_phone_submitted` are mirrored for
 * existing insights.
 */
export function trackEmailPhoneCaptured(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("contact_captured", props);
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
    // Canonical name for the 2:1 / trial funnel. Prefer this in new insights;
    // purchase_completed stays as a legacy alias.
    if (props.offer === "2on1" || props.page === "2on1_presale") {
      capture("free_trial_started", props);
    }
  } else {
    capture("payment_submitted", props);
  }
}

/**
 * Bind the anonymous browser to a stable identity once contact is known, so
 * page-view / click events and later checkout / trial events share one person.
 * Without this, PostHog often splits one buyer across two person_ids and the
 * ordered funnel undercounts trials.
 */
export function identifyCheckoutContact(props: {
  email: string;
  phone?: string | null;
  name?: string | null;
}): void {
  if (typeof window === "undefined") return;
  const email = props.email.trim().toLowerCase();
  if (!email || !email.includes("@")) return;
  try {
    posthog.identify(email, {
      email,
      ...(props.phone ? { phone: props.phone } : {}),
      ...(props.name ? { name: props.name } : {}),
    });
  } catch {
    /* analytics must never break the page */
  }
}

/** App account created / coaching access claimed after starting a trial. */
export function trackSignedUp(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("signed_up", props);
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
