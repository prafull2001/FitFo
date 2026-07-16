import type { UserOnboarding, UserProfile } from "../types";

/**
 * Merge a profile payload from `PUT /auth/onboarding` (or `/auth/me`) onto the
 * in-memory user, preserving identity fields the API can omit on partial reads.
 */
export function mergeProfilePreservingIdentity(
  previous: UserProfile | null,
  incoming: UserProfile | null | undefined,
): UserProfile {
  if (!incoming || typeof incoming !== "object") {
    if (previous) {
      return previous;
    }
    throw new Error("Cannot merge profile: missing payload.");
  }

  const prevOnboarding = previous?.onboarding ?? null;
  const nextOnboarding = incoming.onboarding;

  const mergedOnboarding: UserOnboarding | null = nextOnboarding
    ? {
        ...nextOnboarding,
        birth_date:
          nextOnboarding.birth_date ??
          prevOnboarding?.birth_date ??
          null,
        available_equipment:
          nextOnboarding.available_equipment?.length
            ? nextOnboarding.available_equipment
            : prevOnboarding?.available_equipment,
      }
    : prevOnboarding;

  const incomingUsername = incoming.username?.trim();
  const previousUsername = previous?.username?.trim();

  return {
    ...incoming,
    username: incomingUsername || previousUsername || incoming.username,
    onboarding: mergedOnboarding,
  };
}
