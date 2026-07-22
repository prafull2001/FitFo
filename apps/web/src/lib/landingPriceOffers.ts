/** Shared storefront offer shape for solo + 2:1 community landings. */
export type LandingPriceOffer = {
  id: string;
  name: string;
  amount_cents: number;
  currency?: string;
  /** subscription (default) or one_time bundle. */
  offer_type?: "subscription" | "one_time" | string;
  billing_interval?: "month" | "year" | string | null;
  /** Charge every N intervals (e.g. 3 + month = every 3 months). */
  billing_interval_count?: number | null;
  /** Optional bundle length for display, e.g. 8. */
  duration_weeks?: number | null;
  /** Free-text duration from catalog description / draft, e.g. "8 weeks". */
  duration_label?: string | null;
  /** Regular value shown crossed out when this package is discounted. */
  compare_at_cents?: number | null;
};

export function sanitizeOfferDisplayName(name: string | null | undefined): string {
  const raw = (name || "").trim();
  if (!raw || /muscle\s*builder/i.test(raw)) return "Coaching Community";
  return raw;
}

export function isBundleOffer(offer: LandingPriceOffer | null | undefined): boolean {
  return String(offer?.offer_type || "").toLowerCase() === "one_time";
}

export function offerIntervalCount(
  offer: LandingPriceOffer | null | undefined,
): number {
  const n = offer?.billing_interval_count;
  if (typeof n === "number" && Number.isFinite(n) && n > 1) {
    return Math.min(Math.floor(n), 36);
  }
  return 1;
}

export function offerCadenceLabel(
  offer: LandingPriceOffer | null | undefined,
): string {
  if (isBundleOffer(offer)) {
    if (offer?.duration_label?.trim()) return offer.duration_label.trim();
    if (offer?.duration_weeks && offer.duration_weeks > 0) {
      return `${offer.duration_weeks}-week bundle`;
    }
    return "One-time bundle";
  }
  const interval = String(offer?.billing_interval || "month").toLowerCase();
  const count = offerIntervalCount(offer);
  if (interval === "year") return "Billed yearly";
  if (count > 1) return `Billed every ${count} months`;
  return "Billed monthly • cancel anytime";
}

export function offerPriceSuffix(
  offer: LandingPriceOffer | null | undefined,
): string {
  if (isBundleOffer(offer)) return " once";
  const interval = String(offer?.billing_interval || "month").toLowerCase();
  const count = offerIntervalCount(offer);
  if (interval === "year") return "/yr";
  if (count > 1) return ` every ${count} months`;
  return "/mo";
}

/** Average month length, so "$125/mo" reads as a steady daily rate year-round. */
const DAYS_PER_MONTH = 30.44;

/** Days one billing period covers, or null when it can't be reduced to days. */
function offerPeriodDays(offer: LandingPriceOffer | null | undefined): number | null {
  if (isBundleOffer(offer)) {
    const weeks = offer?.duration_weeks;
    return weeks && weeks > 0 ? weeks * 7 : null;
  }
  const interval = String(offer?.billing_interval || "month").toLowerCase();
  const count = offerIntervalCount(offer);
  if (interval === "year") return 365 * count;
  if (interval === "week") return 7 * count;
  if (interval === "day") return count;
  return DAYS_PER_MONTH * count;
}

/**
 * Per-day equivalent of a recurring price — e.g. $125/mo → "$4". Rounded to the
 * dollar once it's over $2 so the copy stays punchy; null when the cadence has
 * no length to divide by (open-ended bundle).
 */
export function dailyPriceLabel(
  cents: number,
  currency: string = "usd",
  offer?: LandingPriceOffer | null,
): string | null {
  const days = offerPeriodDays(offer);
  if (!days || !Number.isFinite(cents) || cents <= 0) return null;
  const perDay = cents / 100 / days;
  if (perDay <= 0) return null;
  const rounded = perDay >= 2 ? Math.round(perDay) : Math.round(perDay * 100) / 100;
  const whole = Number.isInteger(rounded);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(rounded);
}

export function offerPriceLabel(
  amountLabel: string,
  offer: LandingPriceOffer | null | undefined,
): string {
  return `${amountLabel}${offerPriceSuffix(offer)}`;
}

export function offerThenLine(
  offer: LandingPriceOffer | null | undefined,
  priceLabel: string,
): string {
  if (isBundleOffer(offer)) {
    return `${offerCadenceLabel(offer)}. Pay once.`;
  }
  const interval = String(offer?.billing_interval || "month").toLowerCase();
  const count = offerIntervalCount(offer);
  if (interval === "year") {
    return `Then ${priceLabel}/yr. Cancel anytime.`;
  }
  if (count > 1) {
    return `Then ${priceLabel} every ${count} months. Cancel anytime.`;
  }
  return `Then ${priceLabel}/mo. Cancel anytime.`;
}

/** Compact dashboard / summary line for a draft or catalog offer. */
export function draftOfferSummary(
  cents: number,
  pricingModel?: string | null,
  intervalCount?: number | null,
): string {
  const dollars = cents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  const model = String(pricingModel || "").toLowerCase();
  if (
    model === "one_time" ||
    model === "once" ||
    model === "bundle" ||
    model === "package"
  ) {
    return `${amount} once`;
  }
  if (model === "yearly" || model === "year" || model === "annual") {
    return `${amount}/yr`;
  }
  const n =
    typeof intervalCount === "number" && intervalCount > 1
      ? intervalCount
      : model === "quarterly"
        ? 3
        : model === "every_n_months" || model === "every"
          ? 3
          : 1;
  if (n > 1 || model === "every_n_months" || model === "every" || model === "quarterly") {
    return `${amount} every ${n} mo`;
  }
  return `${amount}/mo`;
}
