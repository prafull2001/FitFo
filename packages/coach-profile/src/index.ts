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
  /** Clickable "who I help" traits the coach selects; drives the About bubbles. */
  ideal_client_traits?: string[];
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
  /** Optional VSL / sales video shown on the public page when set. */
  vsl_video_url?: string | null;
  social_links?: CoachSocialLinks;
  show_not_best_for_publicly?: boolean;
  /**
   * Free-form marketing landing overrides for fitfo.app/{handle}.
   * Empty fields fall back to product defaults. Tokens: {name} {firstName}
   * {price} {pricePhrase} {monthly} {fullMonthly}.
   */
  landing_copy?: {
    headline?: string;
    subcopy?: string;
    cta_label?: string;
    then_line?: string;
    week_heading?: string;
    week?: { day?: string; title?: string; body?: string }[];
    features_heading?: string;
    features?: { day?: string; title?: string; body?: string }[];
    record_heading?: string;
    record_bullets?: string[];
    pricing_heading?: string;
    pricing_includes?: string[];
    join_title?: string;
    join_blurb?: string;
    faq?: { q?: string; a?: string }[];
    testimonials?: string[];
  };
}

export interface CoachDisplayInput {
  publicProfile: CoachPublicProfileJson;
  handle?: string;
  /** Private onboarding field — only shown when show_not_best_for_publicly is true. */
  notBestFor?: string[];
  priceCents?: number | null;
  pricingModel?: string | null;
  workoutCount?: number;
  /** When true, omit generic best-for fallbacks (onboarding live preview). */
  skipDefaultBestFor?: boolean;
}

export interface CoachDisplayTestimonial {
  quote: string;
  author: string;
}

export interface CoachTrustStat {
  label: string;
  value: string;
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
  /** "Who I help" traits, rendered as bubbles in the About section. */
  aboutTraits: string[];
  bestFor: string[];
  notBestFor: string[];
  /** Structured coaching stats (years, clients) for table rendering. */
  trustStats: CoachTrustStat[];
  /** Free-form trust chips (certifications, proof line). */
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
  bodybuilding_prep: "Bodybuilding Prep",
  athletic_coach: "Athletic Coach",
  hybrid_training: "Hybrid Training",
  powerlifting: "Powerlifting",
  strength_coaching: "Strength Coaching",
  fat_loss: "Fat Loss Coaching",
  general_fitness: "General Fitness",
  // Legacy slugs — keep labels so older profiles still render.
  build_muscle: "Build muscle",
  lose_fat: "Lose fat",
  get_stronger: "Get stronger",
  stay_consistent: "Stay consistent",
  athletic_performance: "Athletic performance",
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

/** Known multi-word motto endings — expand if stored without spaces (e.g. "incontrol"). */
export const MOTTO_MULTIWORD_PHRASES = ["in control"] as const;

/** Repair smashed motto endings so "incontrol" → "in control". */
export function repairMottoEnding(ending: string): string {
  const trailingSpace = ending.endsWith(" ") ? " " : "";
  const core = ending.trim();
  if (!core) return ending;
  const compact = core.toLowerCase().replace(/[^a-z']/g, "");
  for (const phrase of MOTTO_MULTIWORD_PHRASES) {
    if (phrase.toLowerCase().replace(/[^a-z']/g, "") === compact) {
      return phrase + trailingSpace;
    }
  }
  return ending;
}

/** Repair a full "...get you ___." motto string for display. */
export function repairMottoPromise(text: string): string {
  const m = (text || "").match(/^(.*\bget you\s+)(.+?)([.!?]*)$/i);
  if (!m) return text;
  const fixed = repairMottoEnding(m[2]!);
  if (fixed === m[2]) return text;
  return `${m[1]}${fixed}${m[3] ?? ""}`;
}

/**
 * The coach motto is "I'm going to get you ___." — split it into the lead-in,
 * the chosen word (which we render in orange), and any trailing punctuation.
 * Returns null when the text isn't a motto so callers can fall back to plain text.
 */
export function splitMottoPromise(
  text: string,
): { prefix: string; word: string; suffix: string } | null {
  // `word` may be a multi-word phrase (e.g. "in control").
  const m = (text || "").match(/^(.*\bget you\s+)(.+?)([.!?]*)$/i);
  if (!m) return null;
  return { prefix: m[1]!, word: repairMottoEnding(m[2]!), suffix: m[3]! };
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

function buildTrustStats(pub: CoachPublicProfileJson): CoachTrustStat[] {
  const stats: CoachTrustStat[] = [];
  if (pub.years_coaching && pub.years_coaching > 0) {
    stats.push({
      label: "Coaching experience",
      value: `${pub.years_coaching}+ years`,
    });
  }
  if (pub.clients_helped && pub.clients_helped > 0) {
    stats.push({
      label: "Clients coached",
      value: `${pub.clients_helped}+`,
    });
  }
  if (pub.years_training && pub.years_training > 0) {
    stats.push({
      label: "Training",
      value: `${pub.years_training}+ years`,
    });
  }
  return stats;
}

function buildTrustSignals(pub: CoachPublicProfileJson): string[] {
  const signals: string[] = [];
  // Certifications — credentials the coach explicitly entered.
  for (const cert of pub.certifications ?? []) {
    const trimmed = cert.trim();
    if (trimmed) signals.push(trimmed);
  }
  return signals.slice(0, 6);
}

/** Turn selected "who I help" traits into a friendly About sentence. */
export function composeIdealClientSentence(traits: string[]): string {
  const items = traits
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => t.charAt(0).toLowerCase() + t.slice(1));
  if (items.length === 0) return "";
  if (items.length === 1) return `Perfect if you're ${items[0]}.`;
  const last = items[items.length - 1];
  return `Perfect if you're ${items.slice(0, -1).join(", ")}, or ${last}.`;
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
    ? `Programs · ${priceLabel}`
    : workoutCount > 0
      ? `${workoutCount} ${workoutCount === 1 ? "workout" : "workouts"}`
      : `Monthly coaching`;

  const aboutTraits = (pub.ideal_client_traits ?? [])
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);

  const aboutText =
    pub.ideal_client?.trim() ||
    composeIdealClientSentence(aboutTraits) ||
    pub.bio?.trim() ||
    `${firstName(displayName)} helps athletes train with structure, smart volume, and coaching details that move the needle.`;

  const aboutPlaceholder =
    "Pick a few traits and your ideal client will show up here.";

  const bestFor =
    pub.best_for?.length && pub.best_for.some((item) => item.trim())
      ? pub.best_for.filter((item) => item.trim()).slice(0, 6)
      : input.skipDefaultBestFor
        ? []
        : defaultBestFor(specialtyLabel);

  const showNotBestFor = Boolean(pub.show_not_best_for_publicly);
  const notBestFor = showNotBestFor
    ? (input.notBestFor ?? []).filter((item) => item.trim()).slice(0, 4)
    : [];

  const social = pub.social_links ?? {};
  const name = firstName(displayName);
  const primaryCta = `Join ${name}'s community`;

  return {
    displayName,
    handle,
    photoUrl: pub.profile_photo_url ?? null,
    specialtyLabel,
    heroPromise,
    metaSuffix,
    aboutText,
    aboutPlaceholder,
    aboutTraits,
    bestFor,
    notBestFor,
    trustStats: buildTrustStats(pub),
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
