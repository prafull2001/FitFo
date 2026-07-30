/** Minimum lead time before we bother scheduling a local rest ping. */
export const REST_NOTIFICATION_MIN_LEAD_MS = 1_500;

export function resolveRestNotificationFireAtMs(
  endAtMs: number,
  nowMs: number,
  minLeadMs = REST_NOTIFICATION_MIN_LEAD_MS,
): number | null {
  if (!Number.isFinite(endAtMs) || !Number.isFinite(nowMs)) {
    return null;
  }
  if (endAtMs - nowMs < minLeadMs) {
    return null;
  }
  return endAtMs;
}

export function buildRestCompleteNotificationCopy(args: {
  nextExerciseName?: string | null;
}): { title: string; body: string } | null {
  const name = args.nextExerciseName?.trim();
  if (name && /^workout complete$/i.test(name)) {
    // Nothing left to do — a "rest's up" ping would be noise.
    return null;
  }

  return {
    title: "Rest's up",
    // A blank name (mid-swap races, custom exercises) must not silently
    // drop the ping — fall back to generic copy instead.
    body: name ? `Ready for ${name}.` : "Ready for your next set.",
  };
}
