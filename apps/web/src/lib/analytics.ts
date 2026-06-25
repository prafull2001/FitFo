/**
 * Thin analytics seam over posthog-js.
 *
 * Every funnel event flows through `track()` so call sites stay decoupled from
 * the SDK and we get one place to enforce conventions: events are keyed by the
 * creator (`handle` + `coach_id`) so PostHog Funnels can break down per-creator
 * drop-off out of the box.
 *
 * Safe to call before init or on the server — both no-op rather than throw, so
 * sprinkling `track()` into components never risks breaking a page render.
 */

import posthog from "posthog-js";

/** Identifies which creator's landing/checkout an event belongs to. */
export interface CreatorContext {
  handle?: string | null;
  coach_id?: string | null;
}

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
  | "presale_reserve_opened";

export function track(
  event: FunnelEvent,
  props: CreatorContext & Record<string, unknown> = {},
): void {
  if (typeof window === "undefined") return;
  // posthog-js sets `__loaded` once init() resolves; capturing before then
  // would warn and drop the event.
  if (!posthog.__loaded) return;
  try {
    posthog.capture(event, props);
  } catch {
    /* analytics must never break the page */
  }
}

export { posthog };
