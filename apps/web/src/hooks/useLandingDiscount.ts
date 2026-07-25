"use client";

import { useEffect, useState } from "react";

import { previewLandingDiscount, type LandingDiscountPreview } from "@/lib/coachingApi";
import {
  captureReferralFromSearch,
  normalizeDiscountCode,
} from "@/lib/referralTracking";

export type LandingDiscount = LandingDiscountPreview & {
  discountedPriceCents: number;
  isIntroWeek: boolean;
};

function discountedCents(priceCents: number, pct: number): number {
  if (!(priceCents > 0) || !(pct > 0)) return priceCents;
  return Math.max(0, Math.round((priceCents * (100 - pct)) / 100));
}

function formatIntroDollars(cents: number): string {
  if (cents <= 0) return "Free";
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

/**
 * Shows promo pricing only when the current URL has ?discount= / ?promo=.
 * Still captures the code for checkout persistence; stored codes alone do not
 * change landing copy.
 */
export function useLandingDiscount(
  handle: string,
  priceCents: number | null | undefined,
): LandingDiscount | null {
  const [discount, setDiscount] = useState<LandingDiscount | null>(null);

  useEffect(() => {
    let cancelled = false;
    captureReferralFromSearch(window.location.search);
    const code = normalizeDiscountCode(
      new URLSearchParams(window.location.search).get("discount") ||
        new URLSearchParams(window.location.search).get("promo"),
    );
    if (!code || !handle) {
      setDiscount(null);
      return;
    }

    void previewLandingDiscount(handle, code)
      .then((preview) => {
        if (cancelled || !preview) return;
        const base = typeof priceCents === "number" && priceCents > 0 ? priceCents : 0;
        const intro = preview.intro_price_cents;
        const isIntroWeek = typeof intro === "number" && intro >= 0;
        setDiscount({
          ...preview,
          isIntroWeek,
          discountedPriceCents: isIntroWeek
            ? intro
            : discountedCents(base, preview.discount_pct ?? 0),
        });
      })
      .catch(() => {
        if (!cancelled) setDiscount(null);
      });

    return () => {
      cancelled = true;
    };
  }, [handle, priceCents]);

  return discount;
}

export function discountDurationLabel(
  months: number | null | undefined,
): string {
  if (months == null) return "for as long as you stay";
  if (months <= 1) return "your first month";
  return `your first ${months} months`;
}

/** Badge / sticky copy for percent or $ intro-week promos. */
export function landingDiscountLabel(discount: LandingDiscount): string {
  if (discount.isIntroWeek && discount.intro_price_cents != null) {
    const days = discount.intro_days && discount.intro_days > 0 ? discount.intro_days : 7;
    if (discount.intro_price_cents === 0) {
      return days === 7 ? "Free 7-day trial" : `Free ${days}-day trial`;
    }
    const weekLabel = days === 7 ? "first week" : `first ${days} days`;
    return `${formatIntroDollars(discount.intro_price_cents)} ${weekLabel}`;
  }
  const pct = discount.discount_pct ?? 0;
  return `${pct}% off ${discountDurationLabel(discount.discount_duration_months)}`;
}

export function landingDiscountShortLabel(discount: LandingDiscount): string {
  if (discount.isIntroWeek && discount.intro_price_cents != null) {
    return formatIntroDollars(discount.intro_price_cents);
  }
  return `${discount.discount_pct ?? 0}% off`;
}
