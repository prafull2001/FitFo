"use client";

import { useEffect } from "react";

import { captureReferralFromSearch } from "@/lib/referralTracking";

/** Persist ?ref= from the storefront URL for checkout attribution. */
export function CaptureReferralParam() {
  useEffect(() => {
    captureReferralFromSearch(window.location.search);
  }, []);
  return null;
}
