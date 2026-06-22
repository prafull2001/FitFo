"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";

import { startCoachingCheckout } from "@/lib/coachingApi";

/**
 * Right-hand payment surface for the full-page checkout. Mounts Stripe's
 * EmbeddedCheckout inside FitFo's own UI — charges run on the FitFo platform
 * account, so a single publishable key is all we need.
 */
export function EmbeddedCoachingCheckout({ handle }: { handle: string }) {
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const stripePromise = useMemo(() => {
    if (!session) return null;
    return loadStripe(session.publishableKey);
  }, [session]);

  const beginCheckout = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await startCoachingCheckout(handle);
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setLoading(false);
    }
  }, [handle]);

  useEffect(() => {
    void beginCheckout();
  }, [beginCheckout]);

  return (
    <div className="min-h-[420px]">
      {loading && !session ? (
        <div className="flex h-[420px] flex-col items-center justify-center gap-3 text-[14px] text-text-muted">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-border-soft border-t-primary" />
          Preparing secure checkout…
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-[14px] text-red-300">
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
  );
}
