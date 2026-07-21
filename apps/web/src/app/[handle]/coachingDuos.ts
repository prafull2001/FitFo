/**
 * Coaching communities run by two (or more) coaches together. A storefront can
 * be marketed as a joint community — both coaches shown together, one plan, same
 * price/checkout. Purely presentational config for the presale/storefront pages.
 *
 * To onboard a new community, add an entry below keyed by the storefront handle
 * (lowercase, no leading "@"). See ONBOARDING TEMPLATE at the bottom of this file.
 * Photos live in /public/assets/team.
 */
export type DuoCoach = {
  name: string;
  /** Instagram handle, e.g. "@nunoliftz". */
  handle?: string;
  /** Short role/lane, e.g. "Strength" or "Nutrition". */
  role?: string;
  /** One-line of what they bring to the community. */
  specialty?: string;
  /** Public path or absolute URL, e.g. "/assets/team/nuno1.jpeg". */
  photoUrl?: string;
  /** Optional override link; defaults to the IG profile from `handle`. */
  href?: string;
  /** Source coach id when picked from the roster (dashboard-built duos). */
  coachId?: string;
  /** Invite status for a linked partner; only "accepted" partners are shown. */
  status?: "pending" | "accepted" | "declined";
};

/** Static team headshots when the duo snapshot has no photoUrl yet. */
const TEAM_AVATAR_BY_HANDLE: Record<string, string> = {
  jacob: "/assets/team/jacob1.jpeg",
  jacoboestreichercoaching: "/assets/team/jacob1.jpeg",
  nuno: "/assets/team/nuno1.jpeg",
  nunoliftz: "/assets/team/nuno1.jpeg",
};

const TEAM_AVATAR_BY_FIRST_NAME: Record<string, string> = {
  jacob: "/assets/team/jacob1.jpeg",
  nuno: "/assets/team/nuno1.jpeg",
};

/** Resolve a coach's hero photo — snapshot url, then known team assets. */
export function resolveDuoCoachPhotoUrl(coach: DuoCoach): string | undefined {
  const url = coach.photoUrl?.trim();
  if (url) return url;
  const handle = coach.handle?.replace(/^@/, "").trim().toLowerCase();
  if (handle && TEAM_AVATAR_BY_HANDLE[handle]) return TEAM_AVATAR_BY_HANDLE[handle];
  const first = coach.name?.trim().split(/\s+/)[0]?.toLowerCase();
  if (first && TEAM_AVATAR_BY_FIRST_NAME[first]) return TEAM_AVATAR_BY_FIRST_NAME[first];
  return undefined;
}

/** Hero avatars for the brand panel from a duo config. */
export function duoPhotosFor(
  duo: CoachingDuo,
): { name: string; photoUrl?: string }[] {
  return duo.coaches.map((c) => ({
    name: c.name,
    photoUrl: resolveDuoCoachPhotoUrl(c),
  }));
}

function enrichCoachPhotos(coaches: DuoCoach[]): DuoCoach[] {
  return coaches.map((c) => ({
    ...c,
    photoUrl: resolveDuoCoachPhotoUrl(c),
  }));
}

export type CoachingDuo = {
  /** Dashboard-built duos carry an on/off flag; hardcoded ones are always on. */
  enabled?: boolean;
  /**
   * How the pair is shown in the hero:
   *  • "equal" (default) — co-hosts shown side by side at the same size, and the
   *    hero title becomes their combined name (e.g. "Jesse & Justin").
   *  • "lead" — the storefront owner stays the big main photo and the partners
   *    render as small accent avatars beside it.
   */
  layout?: "equal" | "lead";
  /** Override the community/hero name. Defaults to the coaches' first names joined with " & ". */
  name?: string | null;
  /** Override the pricing-card / band headline. */
  headline?: string | null;
  /** Short pitch line. */
  tagline?: string | null;
  /** Transformation outcomes for the pricing card (not feature bullets). */
  pricingOutcomes?: string[];
  /** Two coaches read best; the system supports more. */
  coaches: DuoCoach[];
};

/** Default duo pricing bullets (outcomes, not features). */
export const DEFAULT_DUO_PRICING_OUTCOMES: readonly string[] = [
  "Certainty in what to train, every session",
  "A plan that matches where you're at today",
  "Progress you can feel, not guesswork",
  "Accountability that keeps you showing up",
];

/** Strip em/en dashes from public copy. */
function withoutMdash(text: string): string {
  return text
    .replace(/[\u2014\u2013]/g, ",")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

export function duoPricingOutcomes(
  duo: CoachingDuo | null | undefined,
): readonly string[] {
  const source = duo?.pricingOutcomes?.length
    ? duo.pricingOutcomes
    : DEFAULT_DUO_PRICING_OUTCOMES;
  return source.map(withoutMdash);
}

/**
 * Mix-and-match communities here. Each key is a storefront handle.
 */
export const COACHING_DUOS: Record<string, CoachingDuo> = {
  jesse: {
    // Jesse owns this storefront, so he stays the main photo.
    layout: "lead",
    headline: "Train with Jesse, and finally train with certainty.",
    tagline:
      "Not another program you'll quit in three weeks. A coached path where you always know what to do next.",
    pricingOutcomes: [
      "Certainty every time you walk into the gym",
      "A plan built for your life, not a template",
      "Progress you can see week to week",
      "Coaching that keeps you consistent when life gets messy",
    ],
    coaches: [
      {
        name: "Nuno",
        handle: "@nunoliftz",
        role: "Training",
        specialty: "Programming & progression",
        photoUrl: "/assets/team/nuno1.jpeg",
      },
      {
        name: "Jacob",
        handle: "@jacoboestreichercoaching",
        role: "Nutrition",
        specialty: "Nutrition & accountability",
        photoUrl: "/assets/team/jacob1.jpeg",
      },
    ],
  },

  // ── ONBOARDING TEMPLATE — copy this for two co-hosts running a community ──
  // "their-handle": {
  //   layout: "equal", // both shown side by side, hero title = "A & B"
  //   tagline: "One community, two coaches, all in the FitFo app.",
  //   coaches: [
  //     { name: "Coach A", handle: "@coacha", role: "Training", specialty: "Strength & hypertrophy", photoUrl: "/assets/team/coacha.jpg" },
  //     { name: "Coach B", handle: "@coachb", role: "Nutrition", specialty: "Nutrition & accountability", photoUrl: "/assets/team/coachb.jpg" },
  //   ],
  // },
};

/** IG profile URL from a handle like "@nunoliftz". */
export function instagramUrlFromDuoHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return `https://instagram.com/${clean}`;
}

/** Combined community name, e.g. "Jesse & Justin" (or the `name` override). */
export function communityNameFor(duo: CoachingDuo): string {
  if (duo.name) return duo.name;
  const firsts = duo.coaches.map((c) => c.name.split(/\s+/)[0]);
  if (firsts.length <= 2) return firsts.join(" & ");
  return `${firsts.slice(0, -1).join(", ")} & ${firsts[firsts.length - 1]}`;
}

/**
 * Rephrase a coach's one-line promise in the plural for equal communities
 * ("I'm going to get you jacked" → "We're going to get you jacked").
 */
export function toCommunityVoice(motto?: string): string | undefined {
  if (!motto) return motto;
  return motto
    .replace(/\bI'm\b/gi, "We're")
    .replace(/\bI'll\b/gi, "We'll")
    .replace(/\bI've\b/gi, "We've")
    .replace(/\bI'd\b/gi, "We'd")
    .replace(/\bI\b/g, "We")
    .replace(/\bMy\b/g, "Our")
    .replace(/\bmy\b/g, "our")
    .replace(/\bme\b/g, "us")
    .replace(/\bmine\b/g, "ours");
}

/** The configured community for a handle, or null when it's a solo storefront. */
export function coachingDuoFor(
  handle: string | null | undefined,
): CoachingDuo | null {
  const key = (handle || "").replace(/^@/, "").toLowerCase();
  const duo = COACHING_DUOS[key];
  if (!duo || duo.coaches.length < 2) return null;
  return { ...duo, coaches: enrichCoachPhotos(duo.coaches) };
}

/**
 * Normalize a dashboard-built duo (from the storefront API) into a renderable
 * CoachingDuo, or null when it's off / incomplete. Takes precedence over the
 * hardcoded map when present.
 */
function isPublicDuoCoach(
  coach: DuoCoach,
  ownerCoachId?: string | null,
): boolean {
  if (!coach?.name) return false;
  const id = coach.coachId;
  // Manually-typed partners (no roster link) always show.
  if (!id) return true;
  // Owner is always visible — matches backend _coach_status / _visible_duo.
  if (ownerCoachId && id === ownerCoachId) return true;
  return coach.status === "accepted";
}

export function normalizeStoredDuo(
  raw: CoachingDuo | null | undefined,
  ownerCoachId?: string | null,
): CoachingDuo | null {
  if (!raw || raw.enabled === false) return null;
  // Only show the owner + partners who accepted. Linked partners without a
  // status (legacy) or with pending/declined stay hidden on the public page.
  const coaches = Array.isArray(raw.coaches)
    ? raw.coaches.filter((c) => isPublicDuoCoach(c, ownerCoachId))
    : [];
  // "lead" shows this coach as the main photo + partner accents (1 partner is a
  // valid duo); "equal" lists everyone side by side (needs 2).
  const minNeeded = raw.layout === "lead" ? 1 : 2;
  if (coaches.length < minNeeded) return null;
  return { ...raw, coaches: enrichCoachPhotos(coaches) };
}
