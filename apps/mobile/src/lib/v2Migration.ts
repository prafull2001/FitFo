import type { SaveOnboardingRequest, UserProfile } from "../types";
import { computeAgeFromBirthDate } from "./measurementUnits";

/**
 * Per-user flag marking the one-time v2 welcome + missing-info migration as
 * complete. Follows the app's `@fitfo:<key>:v1:${id}` show-once convention
 * (see `getPostPaywallWelcomeDismissedStorageKey` in `starterHubWelcome.ts`).
 */
export function getV2MigrationDoneKey(profileId: string): string {
  return `@fitfo:v2-migration-done:v1:${profileId}`;
}

/**
 * True when this profile predates v2 and still needs the migration flow.
 *
 * Returning athletes who already finished onboarding and claimed a username
 * should not be blocked from signing back in — birth_date can be collected
 * later from fitness profile.
 */
export function isV2MigrationNeeded(profile: UserProfile): boolean {
  if (!profile.onboarding) {
    return false;
  }
  const hasUsername = Boolean(profile.username?.trim());
  if (hasUsername && profile.onboarding.completed_at) {
    return false;
  }
  const hasBirthDate = Boolean(profile.onboarding.birth_date);
  return !hasUsername || !hasBirthDate;
}

/**
 * Which conditional steps the wizard renders for this profile. Weight/height is
 * always re-asked by the wizard and so is not represented here.
 */
export function computeMissingV2Steps(profile: UserProfile): {
  username: boolean;
  birthday: boolean;
  instagram: boolean;
} {
  return {
    username: !profile.username?.trim(),
    birthday: !profile.onboarding?.birth_date,
    instagram: !profile.instagram_handle?.trim(),
  };
}

/**
 * Builds a complete `saveOnboarding` payload by merging the user's existing
 * onboarding with the re-confirmed birthday / weight / height, recomputing age
 * from the new birth date. Mirrors `getOnboardingReviewPayload` in `App.tsx`.
 *
 * Returns null only when there is no onboarding to merge into — which should
 * not happen for migration users, who are past onboarding by definition.
 */
export function buildMergedOnboardingPayload(
  profile: UserProfile,
  input: { birthDateIso: string; weightLbs: number; heightInches: number },
): SaveOnboardingRequest | null {
  const onboarding = profile.onboarding;
  if (!onboarding) {
    return null;
  }

  const [year, month, day] = input.birthDateIso.split("-").map(Number);
  const age = computeAgeFromBirthDate(year, month, day) ?? onboarding.age ?? 0;

  return {
    goals: onboarding.goals ?? [],
    sex: onboarding.sex ?? "prefer_not_to_say",
    training_split: onboarding.training_split,
    custom_split_notes: onboarding.custom_split_notes,
    days_per_week: onboarding.days_per_week,
    weight_lbs: input.weightLbs,
    height_inches: input.heightInches,
    experience_level: onboarding.experience_level,
    age,
    birth_date: input.birthDateIso,
    measurement_unit:
      onboarding.measurement_unit === "metric" ||
      onboarding.measurement_unit === "imperial"
        ? onboarding.measurement_unit
        : undefined,
  };
}
