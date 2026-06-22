"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";

import {
  startCheckout,
  startCoachingCheckout,
  type StorefrontOffer,
} from "@/lib/coachingApi";

type CheckoutModalProps = {
  /** Offer-based checkout. Omit when doing the flat coaching purchase. */
  offer?: StorefrontOffer;
  /** Flat "Buy coaching" checkout: pass the coach handle + a display title. */
  coaching?: { handle: string; title: string };
  brandName: string;
  onClose: () => void;
};

export function CheckoutModal({ offer, coaching, brandName, onClose }: CheckoutModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const title = offer?.name ?? coaching?.title ?? "Coaching";

  // Charges run on the FitFo platform account, so a single platform publishable
  // key is all the embedded checkout needs (no connected-account routing).
  const stripePromise = useMemo(() => {
    if (!session) return null;
    return loadStripe(session.publishableKey);
  }, [session]);

  const beginCheckout = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = coaching
        ? await startCoachingCheckout(coaching.handle)
        : await startCheckout(offer!.id);
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setLoading(false);
    }
  }, [offer, coaching]);

  useEffect(() => {
    void beginCheckout();
  }, [beginCheckout]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border-soft bg-bg shadow-2xl sm:rounded-3xl">
        <div className="flex items-start justify-between gap-4 border-b border-border-soft px-5 py-4">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Secure checkout
            </p>
            <h2 id="checkout-title" className="mt-1 text-[18px] font-semibold text-text-primary">
              {title}
            </h2>
            <p className="mt-0.5 text-[13px] text-text-secondary">with {brandName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-3 py-1.5 text-[13px] font-medium text-text-muted hover:bg-surface-muted hover:text-text-primary"
          >
            Close
          </button>
        </div>

        <div className="min-h-[420px] overflow-y-auto px-4 py-4">
          {loading && !session ? (
            <div className="flex h-[360px] items-center justify-center text-[14px] text-text-muted">
              Preparing checkout…
            </div>
          ) : null}
          {error ? (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-[14px] text-red-300">
              {error}
              <button
                type="button"
                onClick={() => void beginCheckout()}
                className="mt-3 block text-[13px] font-semibold text-primary underline"
              >
                Try again
              </button>
            </div>
          ) : null}
          {session && stripePromise ? (
            <EmbeddedCheckoutProvider
              stripe={stripePromise as Promise<Stripe | null>}
              options={{ clientSecret: session.clientSecret }}
            >
              <EmbeddedCheckout />
            </EmbeddedCheckoutProvider>
          ) : null}
        </div>

        <div className="border-t border-border-soft px-5 py-3 text-center text-[11px] text-text-muted">
          Payments processed securely by Fitfo. After checkout, open the Fitfo app to start
          coaching.
        </div>
      </div>
    </div>
  );
}
