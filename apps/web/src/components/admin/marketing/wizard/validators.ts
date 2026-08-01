/**
 * Inline range checks mirroring `_validate_campaign_patch` / `_validate_step_patch`
 * in apps/api/app/services/marketing_campaigns.py, so a 422 from the backend is a
 * backstop an operator never actually sees, not the primary feedback loop.
 */

export function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function rangeError(label: string, value: number, min: number, max: number): string | null {
  return inRange(value, min, max) ? null : `${label} must be between ${min} and ${max}.`;
}

export function minError(label: string, value: number, min: number): string | null {
  return Number.isFinite(value) && value >= min ? null : `${label} cannot be less than ${min}.`;
}

// Field-specific helpers so callers read like the rule they enforce.
export const hourError = (label: string, value: number) => rangeError(label, value, 0, 23);
export const minuteError = (label: string, value: number) => rangeError(label, value, 0, 59);
export const delayDaysError = (label: string, value: number) => rangeError(label, value, 0, 365);
export const gapHoursError = (label: string, value: number) => rangeError(label, value, 1, 1440);
export const eventDurationError = (label: string, value: number) => rangeError(label, value, 0, 1440);
export const maxMessagesError = (label: string, value: number) => rangeError(label, value, 0, 10_000);
export const discountPercentError = (label: string, value: number) => rangeError(label, value, 0, 90);
export const trialDaysError = (label: string, value: number) => rangeError(label, value, 0, 90);
export const budgetError = (label: string, value: number) => minError(label, value, 0);

export function isEmailLike(value: string): boolean {
  const bare = value.split("<").pop()?.replace(">", "").trim() ?? value;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bare);
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
