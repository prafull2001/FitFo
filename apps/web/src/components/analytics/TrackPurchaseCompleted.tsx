"use client";

import { useEffect, useRef } from "react";

import {
  track,
  trackCardHoldPaymentCompleted,
  type CreatorContext,
} from "@/lib/analytics";

/** Fires purchase + card-hold completion events once on the success page. */
export function TrackPurchaseCompleted({
  props,
}: {
  props?: CreatorContext & Record<string, unknown>;
}) {
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    trackCardHoldPaymentCompleted({
      ...(props ?? {}),
      flow: "paid",
      page: "creator_storefront",
    });
    // Fire-once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
