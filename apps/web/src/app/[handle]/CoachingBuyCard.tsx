"use client";

import { useState } from "react";

import { CheckoutModal } from "@/components/coaching/CheckoutModal";

function formatPrice(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/**
 * The simple one-button "Buy coaching" card shown when a coach hasn't set up a
 * full offer catalog. Pay once → money to FitFo → claim code → unlock in app.
 */
export function CoachingBuyCard({
  handle,
  brandName,
  priceCents,
  currency,
  checkoutEnabled,
}: {
  handle: string;
  brandName: string;
  priceCents: number;
  currency: string;
  checkoutEnabled: boolean;
}) {
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  return (
    <>
      <div className="flex flex-col rounded-2xl border border-border-soft bg-surface p-6">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[17px] font-semibold text-text-primary">
            Coaching with {brandName}
          </h3>
          <span className="shrink-0 text-[15px] font-semibold text-text-primary">
            {formatPrice(priceCents, currency)}
          </span>
        </div>
        <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
          Personalized programming, check-ins, and direct access — delivered in the FitFo app.
        </p>

        <button
          type="button"
          onClick={() => checkoutEnabled && setCheckoutOpen(true)}
          disabled={!checkoutEnabled}
          className="mt-5 inline-flex h-11 items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Get coaching
        </button>

        {!checkoutEnabled ? (
          <p className="mt-2 text-[12px] text-text-muted">Checkout coming soon.</p>
        ) : null}
      </div>

      {checkoutOpen ? (
        <CheckoutModal
          coaching={{ handle, title: `Coaching with ${brandName}` }}
          brandName={brandName}
          onClose={() => setCheckoutOpen(false)}
        />
      ) : null}
    </>
  );
}
