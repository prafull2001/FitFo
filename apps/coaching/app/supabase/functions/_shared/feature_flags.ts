// Feature flags shared across edge functions.
//
// 6 tier system: Free, App, App+Calls, Solo Training, Solo+Calls, Group
// Training. Group is the headline paid tier; the others surface as
// step-down options when a Group prospect tries to back out of checkout
// and as the demo-URL surface at ?route=pricing.

export const MULTI_TIER_ENABLED = true as const;

// Tier slugs the customer-facing app and the edge functions both agree on.
// Keep in lockstep with TIER_SLUGS in app/index.html.
export const TIER_SLUGS = ["free", "app", "app_calls", "solo", "solo_calls", "group"] as const;
export type TierSlug = typeof TIER_SLUGS[number];

// Kept exported for back-compat with any importer that still references it.
export const LEGACY_TIER_SLUGS = TIER_SLUGS;

export function allowedTierSlugs(): readonly string[] {
  return TIER_SLUGS;
}

// Per-feature tier gates. Mirror app/index.html TIER_DEFINITIONS.included.

export function tierCanWriteGroupChat(tier: string): boolean {
  return tier === "group";
}

export function tierCanSubmitFormCheck(tier: string): boolean {
  return tier === "group";
}

export function tierCanSubmitCallQA(tier: string): boolean {
  return tier === "group";
}

export function tierCanSpeakOnCall(tier: string): boolean {
  return tier === "group";
}

export function tierCanDMCoach(tier: string): boolean {
  return tier === "group";
}

export function tierHasProgram(tier: string): boolean {
  // Solo / Solo+Calls / Group get programs. App / App+Calls / Free are
  // tools-only or community-only.
  return tier === "solo" || tier === "solo_calls" || tier === "group";
}

export function tierCanListenToCall(tier: string): boolean {
  return tier === "app_calls" || tier === "solo_calls" || tier === "group";
}

export function tierHasAppSurfaces(tier: string): boolean {
  // Everything except Free uses the tracker, nutrition, calendar.
  return tier !== "free";
}

export function tierGetsAdaptiveProgramming(tier: string): boolean {
  return tier === "solo" || tier === "solo_calls" || tier === "group";
}

export function tierGetsCoachReview(tier: string): boolean {
  return tier === "group";
}
