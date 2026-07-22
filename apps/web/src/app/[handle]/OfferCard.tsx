"use client";

import { useState } from "react";

import { CheckoutModal } from "@/components/coaching/CheckoutModal";
import { type StorefrontOffer } from "@/lib/coachingApi";
import { sanitizeOfferDisplayName } from "@/lib/landingPriceOffers";

function formatPrice(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** Price line + cadence under the offer name (e.g. "$97 / mo", "4 × $250"). */
function priceLabel(offer: StorefrontOffer): string {
  const price = formatPrice(offer.amount_cents, offer.currency);
  switch (offer.offer_type) {
    case "subscription": {
      if (offer.billing_interval === "year") return `${price} / yr`;
      const count =
        typeof offer.billing_interval_count === "number" &&
        offer.billing_interval_count > 1
          ? offer.billing_interval_count
          : 1;
      if (count > 1) return `${price} every ${count} mo`;
      return `${price} / mo`;
    }
    case "payment_plan":
      return `${offer.installment_count ?? 0} × ${price}`;
    default:
      return price;
  }
}

export function OfferCard({
  offer,
  handle,
  brandName,
  checkoutEnabled,
}: {
  offer: StorefrontOffer;
  handle: string;
  brandName: string;
  checkoutEnabled: boolean;
}) {
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const isApplication =
    offer.offer_type === "application" || offer.requires_application;

  function onBuy() {
    if (isApplication) {
      window.location.href = `/${handle}/apply?offer=${encodeURIComponent(offer.slug)}`;
      return;
    }
    if (!checkoutEnabled) return;
    setCheckoutOpen(true);
  }

  const cta = isApplication ? "Apply" : "Get started";

  return (
    <>
      <div className="flex flex-col rounded-2xl border border-border-soft bg-surface p-6">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[17px] font-semibold text-text-primary">
            {sanitizeOfferDisplayName(offer.name)}
          </h3>
          <span className="shrink-0 text-[15px] font-semibold text-text-primary">
            {priceLabel(offer)}
          </span>
        </div>

        {offer.description ? (
          <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
            {offer.description}
          </p>
        ) : null}

        <button
          type="button"
          onClick={onBuy}
          disabled={!checkoutEnabled && !isApplication}
          className="mt-5 inline-flex h-11 items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {cta}
        </button>

        {!checkoutEnabled && !isApplication ? (
          <p className="mt-2 text-[12px] text-text-muted">Checkout coming soon.</p>
        ) : null}
      </div>

      {checkoutOpen ? (
        <CheckoutModal
          offer={offer}
          brandName={brandName}
          onClose={() => setCheckoutOpen(false)}
        />
      ) : null}
    </>
  );
}
