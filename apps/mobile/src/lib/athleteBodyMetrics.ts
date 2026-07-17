import type { BodyWeightEntryRecord, UserProfile } from "../types";
import { computeBmi } from "./bodyProgress";

export type AthleteWeightSource = "logged" | "profile" | null;

export interface ResolvedAthleteWeight {
  weightLbs: number | null;
  source: AthleteWeightSource;
}

export interface AthleteBodyMetrics {
  heightInches: number | null;
  weightLbs: number | null;
  weightSource: AthleteWeightSource;
  bmi: number | null;
}

function isPlausibleHeightInches(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value) && value >= 48 && value <= 96;
}

function isPlausibleWeightLbs(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value) && value >= 60 && value <= 700;
}

export function resolveAthleteHeightInches(
  profile?: UserProfile | null,
): number | null {
  const height = profile?.onboarding?.height_inches;
  return isPlausibleHeightInches(height) ? height : null;
}

export function resolveLatestLoggedWeightLbs(
  weightEntries: readonly BodyWeightEntryRecord[],
): number | null {
  if (!weightEntries.length) {
    return null;
  }
  const sorted = [...weightEntries].sort(
    (left, right) =>
      new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime(),
  );
  const latest = sorted[sorted.length - 1]?.weight_lbs;
  return isPlausibleWeightLbs(latest) ? latest : null;
}

export function resolveAthleteWeightLbs(
  profile?: UserProfile | null,
  weightEntries: readonly BodyWeightEntryRecord[] = [],
): ResolvedAthleteWeight {
  const logged = resolveLatestLoggedWeightLbs(weightEntries);
  if (logged != null) {
    return { weightLbs: logged, source: "logged" };
  }

  const profileWeight = profile?.onboarding?.weight_lbs;
  if (isPlausibleWeightLbs(profileWeight)) {
    return { weightLbs: profileWeight, source: "profile" };
  }

  return { weightLbs: null, source: null };
}

export function resolveAthleteBodyMetrics(
  profile?: UserProfile | null,
  weightEntries: readonly BodyWeightEntryRecord[] = [],
): AthleteBodyMetrics {
  const heightInches = resolveAthleteHeightInches(profile);
  const { weightLbs, source: weightSource } = resolveAthleteWeightLbs(
    profile,
    weightEntries,
  );
  const bmi =
    heightInches != null && weightLbs != null
      ? computeBmi(weightLbs, heightInches)
      : null;

  return {
    heightInches,
    weightLbs,
    weightSource,
    bmi: bmi != null && bmi > 0 ? bmi : null,
  };
}

/**
 * Ensures charts and BMI have a baseline point from the athlete's fitness
 * profile when they have not logged weight yet (matches Progress charts).
 */
export function augmentWeightEntriesWithProfile(
  weightEntries: readonly BodyWeightEntryRecord[] | null | undefined,
  profile?: UserProfile | null,
): BodyWeightEntryRecord[] {
  const entries = weightEntries ?? [];
  const onboarding = profile?.onboarding;
  if (!onboarding || !isPlausibleWeightLbs(onboarding.weight_lbs)) {
    return [...entries];
  }

  const hasOnboardingPoint = entries.some((entry) => entry.source === "onboarding");
  if (hasOnboardingPoint) {
    return [...entries];
  }

  const syntheticEntry: BodyWeightEntryRecord = {
    id: `profile-${profile?.id ?? "anonymous"}`,
    user_id: profile?.id ?? "",
    weight_lbs: onboarding.weight_lbs,
    source: "onboarding",
    recorded_at:
      onboarding.completed_at ||
      onboarding.created_at ||
      profile?.created_at ||
      new Date().toISOString(),
    created_at: onboarding.created_at,
    updated_at: onboarding.updated_at,
  };

  return [...entries, syntheticEntry].sort(
    (left, right) =>
      new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime(),
  );
}
