"use client";

import { useCallback, useEffect, useState } from "react";

import {
  startCheckout,
  startCoachingCheckout,
  type StorefrontOffer,
} from "@/lib/coachingApi";
import {
  readCommunityInviteCode,
  readDiscountCode,
  readReferralCode,
} from "@/lib/referralTracking";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

type CheckoutModalProps = {
  /** Offer-based checkout. Omit when doing the flat coaching purchase. */
  offer?: StorefrontOffer;
  /** Flat "Buy coaching" checkout: pass the coach handle + a display title. */
  coaching?: { handle: string; title: string };
  brandName: string;
  onClose: () => void;
};

export function CheckoutModal({ offer, coaching, brandName, onClose }: CheckoutModalProps) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const title = offer?.name ?? coaching?.title ?? "Coaching";
  const needsEmailFirst = Boolean(coaching);

  const beginCheckout = useCallback(
    async (buyerEmail?: string) => {
      setLoading(true);
      setError(null);
      try {
        const referralCode = readReferralCode() ?? undefined;
        const communityInviteCode = readCommunityInviteCode() ?? undefined;
        const discountCode = readDiscountCode() ?? undefined;
        const res = coaching
          ? await startCoachingCheckout(coaching.handle, {
              email: buyerEmail,
              referralCode,
              communityInviteCode,
              discountCode,
            })
          : await startCheckout(offer!.id, buyerEmail, referralCode, {
              communityInviteCode,
              discountCode,
            });
        setSession({
          clientSecret: res.client_secret,
          publishableKey: res.publishable_key,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not start checkout.");
      } finally {
        setLoading(false);
      }
    },
    [offer, coaching],
  );

  useEffect(() => {
    if (!needsEmailFirst) {
      void beginCheckout();
    }
  }, [beginCheckout, needsEmailFirst]);

  const beginWithEmail = () => {
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    void beginCheckout(trimmed);
  };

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

          {needsEmailFirst && !session && !loading ? (
            <form
              className="grid gap-4"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                beginWithEmail();
              }}
            >
              <p className="text-[14px] leading-relaxed text-text-secondary">
                Enter your email so we can send your access code after checkout.
              </p>
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="you@email.com"
                aria-invalid={Boolean(error)}
                className={`h-[46px] rounded-xl border bg-surface-muted px-3.5 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted focus:ring-1 ${
                  error
                    ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
                    : "border-border-soft focus:border-primary focus:ring-primary/45"
                }`}
              />
              {error ? (
                <p className="text-[13px] text-red-300" role="alert">
                  {error}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={loading}
                className="flex h-[48px] items-center justify-center rounded-full bg-primary px-6 text-[15px] font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                Continue to payment
              </button>
            </form>
          ) : null}

          {error && session === null && !needsEmailFirst ? (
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

          {session ? (
            <CoachingCheckoutForm
              clientSecret={session.clientSecret}
              publishableKey={session.publishableKey}
              handle={coaching?.handle}
            />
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
