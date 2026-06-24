"use client";

import Link from "next/link";

import { track } from "@/lib/analytics";

function formatPrice(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/**
 * Full-width sticky buy bar pinned to the bottom of the coach page. One tap →
 * full-page checkout → money to FitFo → claim code on the success page →
 * unlock coaching in the app.
 */
export function CoachingStickyBuy({
  handle,
  coachId,
  priceCents,
  currency,
  checkoutEnabled,
}: {
  handle: string;
  coachId?: string | null;
  brandName: string;
  priceCents: number;
  currency: string;
  checkoutEnabled: boolean;
}) {
  const price = formatPrice(priceCents, currency);

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-4 sm:pb-5">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-6 rounded-[20px] border border-white/12 bg-white/6 px-5 py-3.5 shadow-[0_8px_40px_-10px_rgba(0,0,0,0.75)] backdrop-blur-2xl backdrop-saturate-150 sm:gap-8 sm:px-6 sm:py-4">
        <div className="hidden flex-col sm:flex">
          <span className="text-[12px] uppercase tracking-[0.12em] text-text-muted">
            Coaching
          </span>
          <span className="text-[18px] font-bold leading-tight tracking-tight text-text-primary">
            {price}
            <span className="text-[13px] font-medium text-text-muted"> / month</span>
          </span>
        </div>
        {checkoutEnabled ? (
          <Link
            href={`/${handle}/checkout`}
            onClick={() =>
              track("checkout_cta_clicked", { handle, coach_id: coachId })
            }
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-semibold text-black transition-opacity hover:opacity-90"
          >
            Get coaching
            <span className="sm:hidden">· {price}/mo</span>
          </Link>
        ) : (
          <button
            type="button"
            disabled
            className="flex h-12 flex-1 items-center justify-center rounded-full bg-primary px-6 text-[15px] font-semibold text-black opacity-40"
          >
            Checkout coming soon
          </button>
        )}
      </div>
    </div>
  );
}
