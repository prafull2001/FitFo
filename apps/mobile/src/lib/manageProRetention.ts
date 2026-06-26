import { Platform } from "react-native";

import type { CancelReasonId } from "./cancelFeedback";

const DEFAULT_PROMO_CODE = "KEEPTRAINING50";

export function getCancelRetentionPromoCode(): string {
  const configured = (process.env.EXPO_PUBLIC_CANCEL_RETENTION_PROMO_CODE ?? "").trim();
  return configured || DEFAULT_PROMO_CODE;
}

export function getCancelRetentionHeadline(reason: CancelReasonId | null): string {
  switch (reason) {
    case "too_expensive":
      return "Here's 50% off your next month to keep training!";
    case "missing_features":
      return "Stay on Pro at 50% off while we keep building.";
    case "bugs_or_issues":
      return "Here's 50% off next month. Give us another shot.";
    case "didnt_understand_app":
      return "Here's 50% off your next month to keep training!";
    case "didnt_need_it":
      return "Before you go, get 50% off your next month.";
    case "just_testing":
      return "Keep training at half price next month.";
    default:
      return "Here's 50% off your next month to keep training!";
  }
}

export function getCancelRetentionBody(reason: CancelReasonId | null): string {
  if (reason === "too_expensive") {
    return "We'd hate to lose you. Use this code on your next renewal before you cancel.";
  }
  if (reason === "missing_features") {
    return "We're shipping fast. Stay on Pro at half price next month while we keep building.";
  }
  const storeName =
    Platform.OS === "android" ? "Google Play" : "Apple Subscriptions";
  return `Use this code on your next month before you finish canceling in ${storeName}.`;
}
