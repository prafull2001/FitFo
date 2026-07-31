/**
 * Thin analytics seam over posthog-js.
 *
 * Coaching funnel uses one canonical event per person/step (see
 * `CoachingFunnelEvent`). Legacy names are mirrored so existing PostHog
 * insights and `/admin/2on1-funnel` keep working.
 *
 * Dedup: every funnel capture carries `$insert_id` keyed by person + step
 * (and checkout/subscription id when known). Client also uses sessionStorage
 * so remounts / button retries do not inflate completions.
 *
 * Safe to call before init or on the server — both no-op rather than throw.
 */

import posthog from "posthog-js";

/** Identifies which creator's landing/checkout an event belongs to. */
export interface CreatorContext {
  handle?: string | null;
  coach_id?: string | null;
  source?: string | null;
}

/**
 * Canonical coaching / 2:1 funnel — one completion event per person per step.
 * Prefer these names in new insights.
 */
export type CoachingFunnelEvent =
  | "landing_viewed"
  | "apply_clicked"
  | "contact_submitted"
  | "application_completed"
  | "checkout_started"
  | "checkout_completed"
  | "trial_started"
  | "subscription_activated";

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
  | CoachingFunnelEvent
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

/** Properties expected on every coaching funnel step. */
export interface CoachingFunnelProps extends CreatorContext {
  user_id?: string | null;
  anonymous_id?: string | null;
  creator_slug?: string | null;
  application_id?: string | null;
  checkout_session_id?: string | null;
  /** @deprecated Prefer checkout_session_id — kept for older callers. */
  session_id?: string | null;
  subscription_id?: string | null;
  tier?: string | null;
  timestamp?: string;
  offer?: string | null;
  page?: string | null;
  flow?: string | null;
  [key: string]: unknown;
}

const ONCE_STORAGE_PREFIX = "fitfo:funnel:once:";

function readAnonymousId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const id = posthog.get_distinct_id?.();
    return typeof id === "string" && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

/** Normalize + fill canonical funnel fields on every capture. */
export function enrichFunnelProps(
  props: CoachingFunnelProps = {},
): CoachingFunnelProps {
  const creator =
    (typeof props.creator_slug === "string" && props.creator_slug.trim()) ||
    (typeof props.source === "string" && props.source.trim()) ||
    (typeof props.handle === "string" && props.handle.trim()) ||
    null;
  const checkoutSessionId =
    (typeof props.checkout_session_id === "string" &&
      props.checkout_session_id.trim()) ||
    (typeof props.session_id === "string" && props.session_id.trim()) ||
    null;
  const anonymousId =
    (typeof props.anonymous_id === "string" && props.anonymous_id.trim()) ||
    readAnonymousId();

  return {
    ...props,
    anonymous_id: anonymousId,
    creator_slug: creator,
    source: props.source ?? creator,
    handle: props.handle ?? creator,
    checkout_session_id: checkoutSessionId,
    session_id: checkoutSessionId ?? props.session_id ?? null,
    timestamp:
      typeof props.timestamp === "string" && props.timestamp.trim()
        ? props.timestamp
        : new Date().toISOString(),
  };
}

function onceStorageKey(insertId: string): string {
  return `${ONCE_STORAGE_PREFIX}${insertId}`;
}

function hasFiredOnce(insertId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(onceStorageKey(insertId)) === "1";
  } catch {
    return false;
  }
}

function markFiredOnce(insertId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(onceStorageKey(insertId), "1");
  } catch {
    /* private mode / quota */
  }
}

/**
 * Stable insert id for a funnel completion. Prefer checkout/subscription when
 * known; otherwise person (email or anonymous) + creator + step.
 */
export function funnelInsertId(
  event: CoachingFunnelEvent,
  props: CoachingFunnelProps = {},
): string {
  const enriched = enrichFunnelProps(props);
  const creator = enriched.creator_slug || "unknown";
  if (
    (event === "checkout_started" ||
      event === "checkout_completed" ||
      event === "trial_started") &&
    enriched.checkout_session_id
  ) {
    return `${event}:${enriched.checkout_session_id}`;
  }
  if (event === "subscription_activated" && enriched.subscription_id) {
    return `${event}:${enriched.subscription_id}`;
  }
  const person =
    (typeof enriched.user_id === "string" && enriched.user_id.trim()) ||
    (typeof enriched.email === "string" &&
      enriched.email.trim().toLowerCase()) ||
    enriched.anonymous_id ||
    "anon";
  return `${event}:${creator}:${person}`;
}

function capture(
  event: AnalyticsEvent,
  props: CreatorContext & Record<string, unknown> = {},
  insertId?: string | null,
): void {
  if (typeof window === "undefined") return;
  // Do NOT gate on `posthog.__loaded`: posthog-js buffers capture() calls made
  // before the library finishes loading and flushes them once ready.
  try {
    const payload = insertId
      ? { ...props, $insert_id: insertId }
      : props;
    posthog.capture(event, payload);
  } catch {
    /* analytics must never break the page */
  }
}

/**
 * Fire a canonical funnel event at most once per insert-id (sessionStorage +
 * PostHog `$insert_id`). Also mirrors the provided legacy event names.
 */
export function trackFunnelOnce(
  event: CoachingFunnelEvent,
  props: CoachingFunnelProps = {},
  legacyAliases: AnalyticsEvent[] = [],
): boolean {
  const enriched = enrichFunnelProps(props);
  const insertId = funnelInsertId(event, enriched);
  if (hasFiredOnce(insertId)) {
    return false;
  }
  markFiredOnce(insertId);
  capture(event, enriched, insertId);
  for (const alias of legacyAliases) {
    if (alias === event) continue;
    capture(alias, enriched, `${alias}:${insertId}`);
  }
  return true;
}

/** Fire a funnel or launch event (no dedupe — prefer trackFunnelOnce for steps). */
export function track(
  event: AnalyticsEvent,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture(event, enrichFunnelProps(props));
}

/** Landing page view — also mirrors legacy presale/storefront events when applicable. */
export function trackLandingPageOpened(
  page: LaunchPage,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  const base = { page, ...props };
  trackFunnelOnce("landing_viewed", base, ["landing_page_opened"]);
  if (page === "2on1_presale" || page === "creator_presale") {
    capture("presale_viewed", enrichFunnelProps(base));
  }
  if (page === "creator_storefront") {
    capture("storefront_viewed", enrichFunnelProps(base));
  }
}

/**
 * Apply / Join CTA — once per person+creator per session. Retries and sticky
 * CTA remounts must not inflate funnel completions.
 */
export function trackJoinNowClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("apply_clicked", props, [
    "join_now_clicked",
    "checkout_cta_clicked",
    "apply_started",
  ]);
}

/** JN / creator apply modal opened — alias of join intent for funnel charts. */
export function trackApplyStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackJoinNowClicked(props);
}

/** Name / phone / email captured on the apply basics step (before payment). */
export function trackApplyBasicsCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("contact_submitted", props, [
    "apply_basics_completed",
    "contact_captured",
    "email_phone_captured",
  ]);
}

/** Freeform / tap quiz finished (why + struggle, or creator 4-tap quiz). */
export function trackApplyApplicationCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("application_completed", props, [
    "apply_application_completed",
    "presale_quiz_completed",
  ]);
}

/** Plan tier chosen — intent only; does NOT count as checkout_started. */
export function trackApplyPlanSelected(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("apply_plan_selected", enrichFunnelProps(props));
}

/**
 * Contact captured — fire ONLY after a successful contact submission (never on
 * blur, step change, or page load). Prefer `trackApplyBasicsCompleted` for the
 * apply quiz; this remains for other forms.
 */
export function trackEmailPhoneCaptured(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("contact_submitted", props, [
    "contact_captured",
    "email_phone_captured",
    "presale_phone_submitted",
  ]);
}

/** Presale tap-through quiz finished (all four answers). */
export function trackPresaleQuizCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("application_completed", props, ["presale_quiz_completed"]);
}

/**
 * Stripe / hosted checkout opened. Deduped by checkout_session_id when known,
 * otherwise by person+creator for the session.
 */
export function trackCheckoutStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("checkout_started", props, ["checkout_opened"]);
}

/** Checkout session completed (card saved / paid) — before or with trial. */
export function trackCheckoutCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("checkout_completed", props, ["card_hold_payment_completed"]);
}

/** Free trial entitlement granted for this checkout. */
export function trackTrialStarted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("trial_started", props, [
    "free_trial_started",
    "purchase_completed",
  ]);
}

/** First paid invoice / subscription activated after trial. */
export function trackSubscriptionActivated(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  trackFunnelOnce("subscription_activated", props);
}

/** $0 card hold or successful payment (presale reserve or paid checkout). */
export function trackCardHoldPaymentCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  const enriched = enrichFunnelProps(props);
  if (props.flow === "paid") {
    trackCheckoutCompleted({ ...enriched, flow: "paid" });
    if (props.offer === "2on1" || props.page === "2on1_presale") {
      trackTrialStarted({ ...enriched, flow: "paid" });
    } else {
      const purchaseId = `purchase_completed:${funnelInsertId("checkout_completed", enriched)}`;
      if (!hasFiredOnce(purchaseId)) {
        markFiredOnce(purchaseId);
        capture("purchase_completed", enriched, purchaseId);
      }
    }
  } else {
    trackCheckoutCompleted({ ...enriched, flow: props.flow ?? "card_hold" });
    capture("payment_submitted", enriched);
  }
}

/**
 * Bind the anonymous browser to a stable identity once contact is known, so
 * page-view / click events and later checkout / trial events share one person.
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
  capture("signed_up", enrichFunnelProps(props));
}

export function trackIosClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("ios_clicked", enrichFunnelProps(props));
}

export function trackAndroidClicked(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("android_clicked", enrichFunnelProps(props));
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
  capture("coach_presale_charge_started", enrichFunnelProps(props));
}

/** Charge unpaid API finished (Stripe invoicing kicked off). */
export function trackCoachPresaleChargeCompleted(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("coach_presale_charge_completed", enrichFunnelProps(props));
}

/** Charge unpaid threw or timed out before a result. */
export function trackCoachPresaleChargeFailed(
  props: CreatorContext & Record<string, unknown> = {},
): void {
  capture("coach_presale_charge_failed", enrichFunnelProps(props));
}

export { posthog };
