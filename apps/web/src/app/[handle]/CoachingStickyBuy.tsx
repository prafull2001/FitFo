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
 * Full-width sticky buy bar pinned to the bottom of the coach page. One tap →
 * embedded checkout → money to FitFo → claim code on the success page → unlock
 * coaching in the app.
 */
export function CoachingStickyBuy({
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
  const price = formatPrice(priceCents, currency);

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border-soft bg-bg/85 backdrop-blur-lg">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-4 px-5 py-3.5 sm:px-8 sm:py-4">
          <div className="hidden flex-col sm:flex">
            <span className="text-[12px] uppercase tracking-[0.12em] text-text-muted">
              Coaching
            </span>
            <span className="text-[18px] font-bold leading-tight tracking-tight text-text-primary">
              {price}
              <span className="text-[13px] font-medium text-text-muted"> / month</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => checkoutEnabled && setCheckoutOpen(true)}
            disabled={!checkoutEnabled}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-semibold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {checkoutEnabled ? (
              <>
                Get coaching
                <span className="sm:hidden">· {price}/mo</span>
              </>
            ) : (
              "Checkout coming soon"
            )}
          </button>
        </div>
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
