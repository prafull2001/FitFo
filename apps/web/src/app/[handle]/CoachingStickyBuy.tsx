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
  liveRsvpEnabled = false,
}: {
  handle: string;
  coachId?: string | null;
  brandName: string;
  priceCents: number;
  currency: string;
  checkoutEnabled: boolean;
  /** When true, show a second-row link to fitfo.app/<handle>/webinar. */
  liveRsvpEnabled?: boolean;
}) {
  const price = formatPrice(priceCents, currency);

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-4 sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 rounded-[22px] border border-white/12 bg-white/6 p-2 shadow-[0_8px_40px_-10px_rgba(0,0,0,0.75)] backdrop-blur-2xl backdrop-saturate-150 sm:px-4 sm:py-3">
        <div className="flex items-center gap-4 sm:gap-8 sm:px-2">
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
              className="flex h-14 flex-1 select-none items-center justify-center gap-2 rounded-full bg-primary px-6 text-[16px] font-semibold text-black shadow-[0_10px_30px_-8px_rgba(255,90,20,0.65)] transition-transform duration-150 active:scale-[0.97] hover:opacity-90 sm:h-12 sm:text-[15px] sm:shadow-none"
            >
              Get coaching
              <span className="font-bold sm:hidden">· {price}/mo</span>
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="flex h-14 flex-1 items-center justify-center rounded-full bg-primary px-6 text-[16px] font-semibold text-black opacity-40 sm:h-12 sm:text-[15px]"
            >
              Checkout coming soon
            </button>
          )}
        </div>

        {liveRsvpEnabled ? (
          <Link
            href={`/${handle}/webinar`}
            onClick={() =>
              track("live_rsvp_cta_clicked", {
                handle,
                coach_id: coachId,
                source: "storefront_sticky",
              })
            }
            className="flex h-9 w-full select-none items-center justify-center rounded-full text-[13px] font-medium text-text-muted transition hover:bg-white/6 hover:text-text-primary"
          >
            Free live call · Save your spot
          </Link>
        ) : null}
      </div>
    </div>
  );
}
