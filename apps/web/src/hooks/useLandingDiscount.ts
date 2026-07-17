"use client";

import { useEffect, useState } from "react";

import { previewLandingDiscount, type LandingDiscountPreview } from "@/lib/coachingApi";
import {
  captureReferralFromSearch,
  normalizeDiscountCode,
} from "@/lib/referralTracking";

export type LandingDiscount = LandingDiscountPreview & {
  discountedPriceCents: number;
};

function discountedCents(priceCents: number, pct: number): number {
  if (!(priceCents > 0) || !(pct > 0)) return priceCents;
  return Math.max(0, Math.round(priceCents * (100 - pct) / 100));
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
        setDiscount({
          ...preview,
          discountedPriceCents: discountedCents(base, preview.discount_pct),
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
