/**
 * Canonical public-profile JSON stored in coaching_coach_onboarding.coach_public_profile
 * and merged by the API's _build_public_profile. Both web live preview and the mobile
 * Discover coach page consume the same shape via buildCoachDisplayProfile().
 */

export interface CoachSocialLinks {
  instagram_url?: string;
  tiktok_url?: string;
  youtube_url?: string;
  website_url?: string;
}

export interface CoachPublicProfileJson {
  display_name?: string;
  brand_name?: string;
  handle?: string;
  profile_photo_url?: string | null;
  bio?: string;
  one_line_promise?: string;
  primary_result?: string;
  ideal_client?: string;
  client_requirements?: string;
  proof_line?: string;
  years_training?: number | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  certifications?: string[];
  training_specialties?: string[];
  best_for?: string[];
  testimonials?: string[];
  transformation_images?: string[];
  social_links?: CoachSocialLinks;
  show_not_best_for_publicly?: boolean;
}

export interface CoachDisplayInput {
  publicProfile: CoachPublicProfileJson;
  handle?: string;
  /** Private onboarding field — only shown when show_not_best_for_publicly is true. */
  notBestFor?: string[];
  priceCents?: number | null;
  pricingModel?: string | null;
  workoutCount?: number;
}

export interface CoachDisplayTestimonial {
  quote: string;
  author: string;
}

export interface CoachDisplayProfile {
  displayName: string;
  handle: string;
  photoUrl: string | null;
  specialtyLabel: string;
  heroPromise: string;
  metaSuffix: string;
  aboutText: string;
  aboutPlaceholder: string;
  bestFor: string[];
  notBestFor: string[];
  trustSignals: string[];
  testimonials: CoachDisplayTestimonial[];
  primaryCta: string;
  priceLabel: string | null;
  social: {
    instagram: string | null;
    tiktok: string | null;
    youtube: string | null;
    website: string | null;
  };
  clientRequirements: string | null;
  showNotBestFor: boolean;
}

export const PRIMARY_RESULT_LABELS: Record<string, string> = {
  build_muscle: "Build muscle",
  lose_fat: "Lose fat",
  get_stronger: "Get stronger",
  stay_consistent: "Stay consistent",
  general_fitness: "General fitness",
  athletic_performance: "Athletic performance",
  bodybuilding_prep: "Bodybuilding prep",
};

export function formatCoachPrice(
  cents: number | null | undefined,
  model?: string | null,
): string | null {
  if (cents == null || cents <= 0) return null;
  const dollars = cents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  if (model === "annual") return `${amount}/year`;
  if (model === "one_time") return `${amount} once`;
  if (model === "monthly" || !model) return `${amount}/mo`;
  return amount;
}

export function formatCoachHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return clean ? `@${clean}` : "@coach";
}

/**
 * The coach motto is "I'm going to get you ___." — split it into the lead-in,
 * the chosen word (which we render in orange), and any trailing punctuation.
 * Returns null when the text isn't a motto so callers can fall back to plain text.
 */
export function splitMottoPromise(
  text: string,
): { prefix: string; word: string; suffix: string } | null {
  const m = (text || "").match(/^(.*\bget you\s+)(\S+?)([.!?]*)$/i);
  if (!m) return null;
  return { prefix: m[1]!, word: m[2]!, suffix: m[3]! };
}

export function coachSpecialtyFromProfile(pub: CoachPublicProfileJson): string {
  const specialties = pub.training_specialties ?? [];
  if (specialties[0]?.trim()) return specialties[0].trim();
  const primary = pub.primary_result
    ? PRIMARY_RESULT_LABELS[pub.primary_result]
    : null;
  return primary?.trim() || "Coaching";
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "Coach";
}

function buildTrustSignals(pub: CoachPublicProfileJson): string[] {
  const signals: string[] = [];
  const specialty = coachSpecialtyFromProfile(pub).toLowerCase();
  if (specialty && specialty !== "coaching") {
    signals.push(`Specializes in ${specialty}`);
  }
  if (pub.years_coaching && pub.years_coaching > 0) {
    signals.push(`${pub.years_coaching}+ years coaching experience`);
  }
  if (pub.clients_helped && pub.clients_helped > 0) {
    signals.push(`${pub.clients_helped}+ clients coached`);
  }
  if (pub.years_training && pub.years_training > 0 && signals.length < 4) {
    signals.push(`${pub.years_training}+ years training`);
  }
  for (const cert of pub.certifications ?? []) {
    const trimmed = cert.trim();
    if (trimmed && signals.length < 4) signals.push(trimmed);
  }
  if (pub.proof_line?.trim() && signals.length < 4) {
    signals.push(pub.proof_line.trim());
  }
  return signals;
}

function defaultBestFor(specialty: string): string[] {
  const lower = specialty.toLowerCase();
  return [
    `${lower} goals`,
    "People with gym access",
    "Intermediate lifters",
    "Training 3–5x per week",
  ];
}

function parseTestimonials(raw: string[] | undefined): CoachDisplayTestimonial[] {
  return (raw ?? [])
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((quote) => ({ quote, author: "Client" }));
}

/** Map onboarding / API public_profile JSON into the fields both UIs render. */
export function buildCoachDisplayProfile(input: CoachDisplayInput): CoachDisplayProfile {
  const pub = input.publicProfile;
  const displayName =
    pub.display_name?.trim() || pub.brand_name?.trim() || "Your name";
  const handle = (input.handle || pub.handle || "").replace(/^@/, "");
  const specialtyLabel = coachSpecialtyFromProfile(pub);
  const priceLabel = formatCoachPrice(input.priceCents, input.pricingModel);
  const workoutCount = input.workoutCount ?? 0;

  const heroPromise =
    pub.one_line_promise?.trim() ||
    `${specialtyLabel} coaching with structured training, clear progression, and workouts you can log in Fitfo.`;

  const metaSuffix = priceLabel
    ? `${specialtyLabel} programs · ${priceLabel}`
    : workoutCount > 0
      ? `${specialtyLabel} programs · ${workoutCount} ${workoutCount === 1 ? "workout" : "workouts"}`
      : `${specialtyLabel} programs · Monthly coaching`;

  const aboutText =
    pub.ideal_client?.trim() ||
    pub.bio?.trim() ||
    `${firstName(displayName)} helps athletes train with structure, smart volume, and coaching details that move the needle.`;

  const aboutPlaceholder =
    "Your ideal client description will appear here as you type it.";

  const bestFor =
    pub.best_for?.length && pub.best_for.some((item) => item.trim())
      ? pub.best_for.filter((item) => item.trim()).slice(0, 6)
      : defaultBestFor(specialtyLabel);

  const showNotBestFor = Boolean(pub.show_not_best_for_publicly);
  const notBestFor = showNotBestFor
    ? (input.notBestFor ?? []).filter((item) => item.trim()).slice(0, 4)
    : [];

  const social = pub.social_links ?? {};
  const name = firstName(displayName);
  const primaryCta =
    workoutCount > 0
      ? `Start ${name}'s Program`
      : priceLabel
        ? `Get coaching · ${priceLabel}`
        : `Start ${name}'s Program`;

  return {
    displayName,
    handle,
    photoUrl: pub.profile_photo_url ?? null,
    specialtyLabel,
    heroPromise,
    metaSuffix,
    aboutText,
    aboutPlaceholder,
    bestFor,
    notBestFor,
    trustSignals: buildTrustSignals(pub),
    testimonials: parseTestimonials(pub.testimonials),
    primaryCta,
    priceLabel,
    social: {
      instagram: social.instagram_url?.trim() || null,
      tiktok: social.tiktok_url?.trim() || null,
      youtube: social.youtube_url?.trim() || null,
      website: social.website_url?.trim() || null,
    },
    clientRequirements: pub.client_requirements?.trim() || null,
    showNotBestFor,
  };
}

/** Build the public_profile json from onboarding wizard state (web). */
export function wizardStateToPublicProfile(state: {
  publicProfile: CoachPublicProfileJson;
  handle?: string;
}): CoachPublicProfileJson {
  return {
    ...state.publicProfile,
    handle: state.publicProfile.handle || state.handle,
  };
}
