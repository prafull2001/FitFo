import { MANAGE_SUBSCRIPTIONS_PATH } from "./storeCopy";

/** Introductory Fitfo Pro trial length configured in App Store / Play Console. */
export const PRO_INTRO_TRIAL_DAYS = 3;

/**
 * Lead the whole upgrade flow with the 3-day "card down, then billed" trial —
 * trial explainer + "Start 3-day free trial" CTA — even when the live store
 * offering hasn't reported a free introductory offer yet. The real trial must
 * still be configured as an introductory offer on the store products so
 * Apple/Google actually withhold the first charge for {@link PRO_INTRO_TRIAL_DAYS}
 * days; this flag only controls the in-app framing so the paywall never falls
 * back to "billed today".
 */
export const FORCE_PRO_INTRO_TRIAL = true;

/**
 * Whether to present the trial framing, combining the forced flag with live
 * store detection. Pass the result of `packageHasIntroTrial(...)` for the
 * selected package.
 */
export function shouldPresentProIntroTrial(storeHasIntroTrial: boolean): boolean {
  return FORCE_PRO_INTRO_TRIAL || storeHasIntroTrial;
}

export function formatProIntroTrialDays(): string {
  return `${PRO_INTRO_TRIAL_DAYS}-day`;
}

export function proIntroTrialTagline(): string {
  return `${formatProIntroTrialDays()} free trial · Cancel anytime · No commitment today`;
}

export function proIntroTrialCtaLabel(): string {
  return `Start ${formatProIntroTrialDays()} free trial`;
}

export function proIntroTrialHeadline(): string {
  return `Try ${PRO_INTRO_TRIAL_DAYS} days completely free`;
}

export function proIntroTrialPaymentExplainer(): string {
  return `Add your payment method to unlock Pro. You won't be charged for the next ${PRO_INTRO_TRIAL_DAYS} days.`;
}

export function proIntroTrialCancelExplainer(): string {
  return `Cancel anytime in the first ${PRO_INTRO_TRIAL_DAYS} days from ${MANAGE_SUBSCRIPTIONS_PATH} and you won't be charged.`;
}

export function proIntroTrialRenewalExplainer(): string {
  return `${formatProIntroTrialDays()} free trial where eligible. After that, your plan renews until you cancel in ${MANAGE_SUBSCRIPTIONS_PATH}.`;
}

export function proIntroTrialStickyExplainer(priceLine: string): string {
  return `Free for ${PRO_INTRO_TRIAL_DAYS} days, then ${priceLine}. Cancel in ${MANAGE_SUBSCRIPTIONS_PATH} before the trial ends and you won't be charged.`;
}
