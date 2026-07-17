import { formatCoachPrice } from "@fitfo/coach-profile";

import {
  getCreatorCommunityDisplayName,
  type CreatorWorkoutCatalog,
} from "./creatorWorkouts";

const LARGEST_COACH_FALLBACK = "Jacob & Nuno";

export type CoachDiscoverSort =
  | "recommended"
  | "members"
  | "rated"
  | "programs"
  | "price";

export const COACH_DISCOVER_SORT_OPTIONS: readonly {
  id: CoachDiscoverSort;
  label: string;
}[] = [
  { id: "recommended", label: "Recommended" },
  { id: "members", label: "Most members" },
  { id: "rated", label: "Top rated" },
  { id: "programs", label: "Most programs" },
  { id: "price", label: "Lowest price" },
];

export function coachRatingScore(creator: CreatorWorkoutCatalog): number {
  const testimonials = creator.publicProfile?.testimonials ?? [];
  const testimonialCount = testimonials.filter((entry) => entry?.trim()).length;
  const clientsHelped = creator.publicProfile?.clients_helped ?? 0;
  return testimonialCount * 10 + clientsHelped;
}

/** Coach with the highest member count (same ordering as the "Most members" sort). */
export function largestCoachByMembers(
  coaches: readonly CreatorWorkoutCatalog[],
): CreatorWorkoutCatalog | null {
  if (coaches.length === 0) {
    return null;
  }
  return sortDiscoverCoaches([...coaches], "members")[0] ?? null;
}

/** Public community label for the largest coach — used in upgrade / marketing copy. */
export function largestCoachCommunityName(
  coaches: readonly CreatorWorkoutCatalog[],
  fallback = LARGEST_COACH_FALLBACK,
): string {
  const coach = largestCoachByMembers(coaches);
  return coach ? getCreatorCommunityDisplayName(coach) : fallback;
}

export function sortDiscoverCoaches(
  coaches: CreatorWorkoutCatalog[],
  sort: CoachDiscoverSort,
): CreatorWorkoutCatalog[] {
  const copy = [...coaches];
  switch (sort) {
    case "members":
      return copy.sort(
        (a, b) => (b.memberCount ?? 0) - (a.memberCount ?? 0),
      );
    case "rated":
      return copy.sort(
        (a, b) => coachRatingScore(b) - coachRatingScore(a),
      );
    case "programs":
      return copy.sort(
        (a, b) => b.workouts.length - a.workouts.length,
      );
    case "price":
      return copy.sort((a, b) => {
        const priceA = a.coachingPriceCents ?? Number.MAX_SAFE_INTEGER;
        const priceB = b.coachingPriceCents ?? Number.MAX_SAFE_INTEGER;
        return priceA - priceB;
      });
    case "recommended":
    default:
      return copy.sort((a, b) => {
        const featuredA = a.featured ? 0 : 1;
        const featuredB = b.featured ? 0 : 1;
        if (featuredA !== featuredB) return featuredA - featuredB;
        const orderA = a.sortOrder ?? 999;
        const orderB = b.sortOrder ?? 999;
        if (orderA !== orderB) return orderA - orderB;
        return (b.memberCount ?? 0) - (a.memberCount ?? 0);
      });
  }
}

export function formatCoachDiscoverPrice(
  creator: CreatorWorkoutCatalog,
): string | null {
  return formatCoachPrice(creator.coachingPriceCents, creator.pricingModel);
}

export function formatProgramSummary(creator: CreatorWorkoutCatalog): string | null {
  const count = creator.workouts.length;
  if (count === 0) return null;
  return `${count} ${count === 1 ? "program" : "programs"}`;
}

export function formatMemberCount(count: number | null | undefined): string {
  const n = count ?? 0;
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M members`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K members`;
  }
  if (n === 1) return "1 member";
  return `${n} members`;
}

/** Shorter label for tight discover-card member pills. */
export function formatMemberCountCompact(count: number | null | undefined): string {
  const n = count ?? 0;
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  return String(n);
}

export function coachDiscoverMetaLine(creator: CreatorWorkoutCatalog): string {
  const parts = [formatMemberCount(creator.memberCount)];
  const price = formatCoachDiscoverPrice(creator);
  if (price) parts.push(price);
  const programs = formatProgramSummary(creator);
  if (programs) parts.push(programs);
  return parts.join(" · ");
}
