"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";

import {
  trackCardHoldPaymentCompleted,
  trackCheckoutStarted,
} from "@/lib/analytics";
import { readReferralCode } from "@/lib/referralTracking";
import { trackReferralFormStep } from "@/lib/referralSessionTracking";

/**
 * Stripe Embedded Checkout for coaching sales.
 *
 * Backend creates the session with ui_mode=embedded. Presale reserves use setup
 * mode (card on file) so Stripe does not show an "X days free" trial headline.
 * Sessions still complete as checkout.session.completed, so webhook / claim-code
 * flow is unchanged.
 */
export function CoachingCheckoutForm({
  clientSecret,
  publishableKey,
  handle,
  coachId,
  cardHold = false,
  onComplete,
}: {
  clientSecret: string;
  publishableKey: string;
  handle?: string | null;
  coachId?: string | null;
  /** Presale / card-on-file flow — fires analytics on Embedded Checkout complete. */
  cardHold?: boolean;
  onComplete?: () => void;
}) {
  const stripePromise = useMemo(
    () => loadStripe(publishableKey),
    [publishableKey],
  );

  // EmbeddedCheckoutProvider forbids changing onComplete after mount — keep a
  // stable options object and read the latest handlers from a ref.
  const completeRef = useRef({ cardHold, handle, coachId, onComplete });
  completeRef.current = { cardHold, handle, coachId, onComplete };

  useEffect(() => {
    trackCheckoutStarted({
      handle,
      // Keep `source` in sync with landing attribution so the admin funnel's
      // source filter doesn't drop embedded-checkout opens.
      source: handle ?? undefined,
      coach_id: coachId,
      flow: cardHold ? "card_hold" : "paid",
    });
    trackReferralFormStep(readReferralCode(), "stripe_embedded");
  }, [handle, coachId, cardHold]);

  const options = useMemo(
    () => ({
      clientSecret,
      onComplete: () => {
        const ctx = completeRef.current;
        trackReferralFormStep(readReferralCode(), "payment_complete");
        if (ctx.cardHold) {
          trackCardHoldPaymentCompleted({
            handle: ctx.handle,
            coach_id: ctx.coachId,
            flow: "card_hold",
          });
        }
        ctx.onComplete?.();
      },
    }),
    [clientSecret],
  );

  return (
    <div className="min-h-[420px]">
      <EmbeddedCheckoutProvider
        stripe={stripePromise as Promise<Stripe | null>}
        options={options}
      >
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    </div>
  );
}
