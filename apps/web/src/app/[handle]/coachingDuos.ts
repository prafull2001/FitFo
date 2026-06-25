/**
 * 2-on-1 ("2:1") co-coaching duos. A storefront can be presented as TWO coaches
 * working together on a single plan — same price, same checkout. This is purely
 * presentational config for the presale/storefront pages; to spin up a new duo
 * (or remix who's paired with whom) just add/edit an entry below, keyed by the
 * storefront handle (lowercase, no leading "@"). Photos live in /public/assets/team.
 */
export type DuoCoach = {
  name: string;
  /** Instagram handle, e.g. "@nunoliftz". */
  handle?: string;
  /** Short role/lane, e.g. "Strength" or "Nutrition". */
  role?: string;
  /** One-line of what they bring to the pairing. */
  specialty?: string;
  /** Public path or absolute URL, e.g. "/assets/team/nuno.png". */
  photoUrl?: string;
  /** Optional override link; defaults to the IG profile from `handle`. */
  href?: string;
};

export type CoachingDuo = {
  /** Override the band headline. Defaults to "Two coaches. One plan." */
  headline?: string;
  /** Short pitch under the headline. */
  tagline?: string;
  /** Exactly two coaches read best, but the band renders any 2+. */
  coaches: DuoCoach[];
};

/**
 * Mix-and-match duos here. Each key is a storefront handle. The buyer sees both
 * coaches framed as one 2-on-1 coaching plan.
 */
export const COACHING_DUOS: Record<string, CoachingDuo> = {
  jesse: {
    tagline:
      "Two coaches in your corner — combined programming, double the accountability, one membership.",
    coaches: [
      {
        name: "Nuno",
        handle: "@nunoliftz",
        role: "Training",
        specialty: "Programming & progression",
        photoUrl: "/assets/team/nuno.png",
      },
      {
        name: "Jacob",
        handle: "@jacoboestreichercoaching",
        role: "Nutrition",
        specialty: "Nutrition & accountability",
        photoUrl: "/assets/team/jacob.jpg",
      },
    ],
  },
};

/** IG profile URL from a handle like "@nunoliftz". */
export function instagramUrlFromDuoHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return `https://instagram.com/${clean}`;
}

/** The configured 2-on-1 duo for a handle, or null when it's a solo storefront. */
export function coachingDuoFor(
  handle: string | null | undefined,
): CoachingDuo | null {
  const key = (handle || "").replace(/^@/, "").toLowerCase();
  const duo = COACHING_DUOS[key];
  return duo && duo.coaches.length >= 2 ? duo : null;
}
