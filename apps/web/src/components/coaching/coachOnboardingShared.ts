import type {
  CoachOnboarding,
  CoachOnboardingUpdate,
  CoachProfile,
} from "@/lib/coachingApi";

export const ONBOARDING_STEP_COUNT = 7;

// ─── Social handle ↔ URL helpers ─────────────────────────────────────────
// Inputs accept a plain handle (@arjunnkulkarni) or a full URL. We store as
// URL; we display as handle. The "Website" field is always a raw URL.

const SOCIAL_PATTERNS: Record<string, { base: string; regex: RegExp }> = {
  instagram: { base: "https://instagram.com/", regex: /(?:instagram\.com|instagr\.am)\/([^/?#]+)/i },
  tiktok: { base: "https://tiktok.com/@", regex: /tiktok\.com\/@?([^/?#]+)/i },
  youtube: { base: "https://youtube.com/@", regex: /youtube\.com\/@?([^/?#]+)/i },
};

/** Extract the display handle from a stored URL (or return raw if it's already a handle). */
export function socialHandleFromUrl(platform: keyof typeof SOCIAL_PATTERNS, raw?: string): string {
  const v = (raw || "").trim();
  if (!v) return "";
  const pat = SOCIAL_PATTERNS[platform];
  if (!pat) return v;
  const m = v.match(pat.regex);
  if (m) return m[1];
  return v.replace(/^@/, "");
}

/** Convert a handle (or URL) into a canonical URL for storage. */
export function socialUrlFromHandle(platform: keyof typeof SOCIAL_PATTERNS, raw?: string): string {
  const v = (raw || "").trim();
  if (!v) return "";
  // Already a URL — normalize and return.
  if (/^https?:\/\//i.test(v)) return v;
  const pat = SOCIAL_PATTERNS[platform];
  if (!pat) return v;
  const handle = v.replace(/^@/, "");
  return `${pat.base}${handle}`;
}

export const STEP_META = [
  { title: "Let's set up your coaching profile", subtitle: "This is how clients will recognize you on Fitfo." },
  { title: "Where do people follow you?", subtitle: "Add the places clients already know you from." },
  { title: "Why should clients trust you?", subtitle: "Add the proof that makes someone confident training with you." },
  { title: "What transformation do you sell?", subtitle: "This becomes the main promise on your public coach page." },
  { title: "Who is this best for?", subtitle: "Help clients know if your coaching is right for them." },
  { title: "Set your coaching price", subtitle: "Clients pay this to train with you on FitFo. You can change it anytime." },
  { title: "Review + publish", subtitle: "Review your public page and finish setup." },
] as const;

export const PRIMARY_RESULTS = [
  { value: "bodybuilding_prep", label: "Bodybuilding Prep" },
  { value: "athletic_coach", label: "Athletic Coach" },
  { value: "hybrid_training", label: "Hybrid Training" },
  { value: "powerlifting", label: "Powerlifting" },
  { value: "strength_coaching", label: "Strength Coaching" },
  { value: "fat_loss", label: "Fat Loss Coaching" },
  { value: "general_fitness", label: "General Fitness" },
] as const;

// The coach motto is always the phrase "I'm going to get you ___" — coaches
// choose the ending (one word or a short phrase like "in control"). It is
// stored as the public `one_line_promise`.
export const MOTTO_PREFIX = "I'm going to get you";

export const MOTTO_SUGGESTIONS = [
  "jacked", "lean", "strong", "shredded", "in control", "unstoppable",
] as const;

/** Sanitize the motto ending: letters/apostrophes/hyphens/spaces, single-spaced.
 * Keeps a trailing space while typing so multi-word phrases are possible.
 * Also expands known smashed phrases ("incontrol" → "in control"). */
export function normalizeMottoWord(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z' -]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^\s+/, "")
    .slice(0, 32);
  const trailingSpace = cleaned.endsWith(" ") ? " " : "";
  const core = cleaned.trim();
  const compact = core.toLowerCase().replace(/[^a-z']/g, "");
  for (const phrase of MOTTO_SUGGESTIONS) {
    if (!phrase.includes(" ")) continue;
    if (phrase.toLowerCase().replace(/[^a-z']/g, "") === compact) {
      return phrase + trailingSpace;
    }
  }
  return cleaned;
}

/** Pull the trailing phrase out of an existing "...get you ___" motto. */
export function mottoWordFromPromise(promise?: string | null): string {
  if (!promise) return "";
  const m = promise.trim().match(/get you\s+(.+?)[.!?]*$/i);
  return m ? normalizeMottoWord(m[1]) : "";
}

/** Build the full motto from the ending phrase, or "" when there is none. */
export function promiseFromMottoWord(word: string): string {
  const w = normalizeMottoWord(word).trim();
  return w ? `${MOTTO_PREFIX} ${w}.` : "";
}

export const TRAINING_SPECIALTIES = [
  "Hypertrophy", "Fat loss", "Strength", "Women's training", "Powerlifting",
  "Calisthenics", "Athletic performance", "Bodybuilding", "Mobility",
  "General fitness", "Lifestyle coaching", "Nutrition",
] as const;

export const IDEAL_CLIENT_TRAITS = [
  "New to training", "Getting back into it", "Busy with work", "A parent",
  "A student", "Over 40", "An athlete", "Plateaued", "Short on time",
  "Training from home", "In a commercial gym", "Prepping for a stage",
] as const;

export const BEST_FOR = [
  "Beginners", "Intermediate lifters", "Advanced lifters", "Any experience level",
  "Full gym access", "Home workouts", "Dumbbells only", "Any training setup",
  "Bodybuilding", "Hybrid athlete", "Powerlifting",
  "3 days/week", "4–5 days/week", "6 days/week", "Any time commitment",
  "People who want accountability", "People who want structure",
] as const;

export const BEST_FOR_GROUPS = [
  {
    label: "Experience level",
    items: ["Beginners", "Intermediate lifters", "Advanced lifters", "Any experience level"],
  },
  { label: "Main goal", items: ["Bodybuilding", "Hybrid athlete", "Powerlifting"] },
  {
    label: "Training setup",
    items: ["Full gym access", "Home workouts", "Dumbbells only", "Any training setup"],
  },
  {
    label: "Weekly commitment",
    items: ["3 days/week", "4–5 days/week", "6 days/week", "Any time commitment"],
  },
] as const satisfies readonly { label: string; items: readonly string[] }[];

/** Flat list of every predefined chip across BEST_FOR_GROUPS (excludes custom entries). */
export const BEST_FOR_GROUP_ITEMS: readonly string[] = BEST_FOR_GROUPS.flatMap((g) => [
  ...g.items,
]);

export function customBestForItems(selected: readonly string[]): string[] {
  const predefined = new Set(BEST_FOR_GROUP_ITEMS);
  return selected.filter((item) => !predefined.has(item));
}

export function predefinedBestForItems(selected: readonly string[]): string[] {
  const predefined = new Set(BEST_FOR_GROUP_ITEMS);
  return selected.filter((item) => predefined.has(item));
}

export const NOT_BEST_FOR = [
  "Complete beginners", "Powerlifting-only goals", "No equipment", "Injury rehab",
  "People who cannot train consistently", "At-home-only workouts", "Contest prep",
  "Extreme weight loss",
] as const;

export const PRIMARY_OFFER_TYPES = [
  { value: "self_guided", label: "Self-guided program" },
  { value: "program_checkins", label: "Program with check-ins" },
  { value: "monthly_coaching", label: "Monthly coaching" },
  { value: "one_on_one", label: "1-on-1 coaching" },
  { value: "team_membership", label: "Team/community membership" },
  { value: "consultation", label: "Consultation call" },
  { value: "challenge", label: "Challenge" },
] as const;

export const OFFER_DURATIONS = [
  "4 weeks", "6 weeks", "8 weeks", "10 weeks", "12 weeks", "Ongoing",
] as const;

export const COACHING_LEVELS = [
  { value: "program_only", label: "Program only" },
  { value: "light_support", label: "Light support" },
  { value: "weekly_checkins", label: "Weekly check-ins" },
  { value: "high_touch", label: "High-touch coaching" },
  { value: "full_access", label: "Full access" },
] as const;

export const INCLUDES_OPTIONS = [
  "Workout plan", "Exercise videos", "Sets and reps", "Rest times", "Workout logging",
  "Progression targets", "Form notes", "Weekly check-ins", "Coach messages",
  "Coach broadcasts", "Nutrition tracking", "Nutrition guidance", "Grocery list",
  "Supplement guidance", "Community access", "Form checks", "Program updates",
  "Sample workout",
] as const;

export const INCLUDES_GROUPS = [
  {
    label: "The program",
    items: ["Workout plan", "Exercise videos", "Sets and reps", "Rest times", "Progression targets", "Form notes", "Sample workout"],
  },
  {
    label: "Tracking & coaching",
    items: ["Workout logging", "Weekly check-ins", "Coach messages", "Coach broadcasts", "Form checks", "Program updates"],
  },
  {
    label: "Nutrition",
    items: ["Nutrition tracking", "Nutrition guidance", "Grocery list", "Supplement guidance"],
  },
  { label: "Community",  items: ["Community access"] },
] as const satisfies readonly { label: string; items: readonly string[] }[];

export const COACH_CAPACITY = ["10 clients", "25 clients", "50 clients", "100 clients", "Unlimited"] as const;
export const RESPONSE_TIMES = ["Same day", "24 hours", "48 hours", "Weekly only", "No direct replies"] as const;
export const CHECK_IN_CADENCE = ["None", "Weekly", "Every 2 weeks", "Monthly"] as const;
export const CHECK_IN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const NUTRITION_LEVELS = ["None", "General guidance", "Macros", "Meal plans", "Full nutrition coaching"] as const;
export const CLIENT_RED_FLAGS = [
  "Injury rehab", "Eating disorder history", "Medical condition", "Pregnancy/postpartum",
  "Under 18", "Contest prep", "Extreme weight loss request",
] as const;

export const AUDIENCE_SIZES = ["1k–10k", "10k–50k", "50k–250k", "250k+", "1M+"] as const;

export const PRICING_MODELS = [
  { value: "free", label: "Free" },
  { value: "monthly", label: "Monthly" },
  { value: "annual", label: "Annual" },
  { value: "one_time", label: "One-time" },
  { value: "application", label: "Application required" },
] as const;

export const CTA_OPTIONS = [
  { value: "start_program", label: "Start Program" },
  { value: "take_fit_check", label: "Take Fit Check" },
  { value: "join_coaching", label: "Join Coaching" },
  { value: "apply_coaching", label: "Apply for Coaching" },
  { value: "train_with_me", label: "Train With Me" },
] as const;

export const DEFAULT_FIT_CHECK_QUESTIONS = [
  "What is your main goal?",
  "What is your training experience?",
  "How many days can you train per week?",
  "What equipment do you have access to?",
  "How long can you train per session?",
  "Any injuries or limitations?",
  "What body parts do you care about most?",
  "Do you want a fixed program or coaching/check-ins?",
  "What have you tried before?",
  "Anything you want your coach to know?",
] as const;

export interface CoachPublicProfile {
  display_name: string;
  handle: string;
  profile_photo_url?: string | null;
  brand_name?: string;
  social_links?: {
    instagram_url?: string;
    tiktok_url?: string;
    youtube_url?: string;
    website_url?: string;
  };
  proof_line?: string;
  years_training?: number | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  certifications?: string[];
  testimonials?: string[];
  transformation_images?: string[];
  /** Optional VSL / sales video on the public page. */
  vsl_video_url?: string | null;
  one_line_promise?: string;
  ideal_client?: string;
  ideal_client_traits?: string[];
  primary_result?: string;
  training_specialties?: string[];
  best_for?: string[];
  client_requirements?: string;
  show_not_best_for_publicly?: boolean;
}

export interface CoachPrivateProfile {
  contact_email?: string;
  legal_name?: string;
  rough_following_size?: string;
  not_best_for?: string[];
  coach_capacity?: string;
  response_time?: string;
  check_in_cadence?: string;
  check_in_day?: string;
  accepts_questions?: boolean;
  allows_form_checks?: boolean;
  nutrition_support_level?: string;
  client_red_flags?: string[];
  internal_notes?: string;
  communication_rules_private?: string;
}

export interface CoachOffer {
  offer_name?: string;
  offer_description?: string;
  primary_offer_type?: string;
  offer_duration?: string;
  coaching_level?: string;
  includes?: string[];
  communication_expectation_public?: string;
  pricing_model?: string;
  price_cents?: number;
  free_trial_enabled?: boolean;
  sample_workout_enabled?: boolean;
  cta_text?: string;
  publish_status?: "draft" | "published";
}

export interface FitCheckConfig {
  enable_fit_check?: boolean;
  selected_questions?: string[];
  require_photos?: boolean;
  require_weight?: boolean;
  require_training_history?: boolean;
  require_dieting_history?: boolean;
}

export interface CoachOnboardingWizardState {
  step: number;
  publicProfile: CoachPublicProfile;
  privateProfile: CoachPrivateProfile;
  /** @deprecated v3 single offer. Kept for back-compat; v4 uses `offers`. */
  offer: CoachOffer;
  fitCheck: FitCheckConfig;
  // v4 multi-offer
  offerTypes: OfferType[];
  offers: OffersByType;
}

export function defaultWizardState(coach?: Partial<CoachProfile>): CoachOnboardingWizardState {
  return {
    step: 0,
    publicProfile: {
      display_name: coach?.name || coach?.brand_name || "",
      handle: (coach?.handle || "").replace(/^@/, ""),
      profile_photo_url: coach?.photo_url ?? null,
      brand_name: coach?.brand_name || "",
      social_links: {
        instagram_url: coach?.instagram_url || "",
        tiktok_url: coach?.tiktok_url || "",
        youtube_url: coach?.youtube_url || "",
        website_url: "",
      },
      proof_line: coach?.proof_line || "",
      years_training: coach?.years_training ?? null,
      years_coaching: coach?.years_coaching ?? null,
      clients_helped: coach?.clients_helped ?? null,
      certifications: [],
      testimonials: [],
      transformation_images: [],
      one_line_promise: coach?.pitch || "",
      ideal_client: coach?.ideal_client || "",
      ideal_client_traits: [],
      primary_result: "bodybuilding_prep",
      training_specialties: [],
      best_for: [],
      client_requirements: "",
      show_not_best_for_publicly: false,
    },
    privateProfile: {
      contact_email: coach?.email || "",
      legal_name: "",
      rough_following_size: "",
      not_best_for: [],
      coach_capacity: "",
      response_time: "",
      check_in_cadence: "Weekly",
      check_in_day: "",
      accepts_questions: true,
      allows_form_checks: false,
      nutrition_support_level: "None",
      client_red_flags: [],
      internal_notes: "",
      communication_rules_private: "",
    },
    offer: {
      offer_name: "8-Week Muscle Builder",
      offer_description: "",
      primary_offer_type: "program_checkins",
      offer_duration: "8 weeks",
      coaching_level: "weekly_checkins",
      includes: ["Workout plan", "Workout logging", "Weekly check-ins"],
      communication_expectation_public: "",
      pricing_model: "monthly",
      price_cents: 0,
      free_trial_enabled: false,
      sample_workout_enabled: true,
      cta_text: "take_fit_check",
      publish_status: "draft",
    },
    fitCheck: {
      enable_fit_check: true,
      selected_questions: [...DEFAULT_FIT_CHECK_QUESTIONS],
      require_photos: false,
      require_weight: false,
      require_training_history: false,
      require_dieting_history: false,
    },
    offerTypes: [],
    offers: {},
  };
}

function parseOptionalInt(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function hydrateWizardState(
  onboarding: CoachOnboarding | null,
  coach?: Partial<CoachProfile>,
): CoachOnboardingWizardState {
  const base = defaultWizardState(coach);
  if (!onboarding) return base;

  const pub = (onboarding.coach_public_profile ?? {}) as Partial<CoachPublicProfile>;
  const priv = (onboarding.coach_private_profile ?? {}) as Partial<CoachPrivateProfile>;
  const offer = (onboarding.coach_offer ?? {}) as Partial<CoachOffer>;
  const fitCheck = (onboarding.fit_check_config ?? {}) as Partial<FitCheckConfig>;

  // v4 multi-offer
  const offerTypes = (onboarding.offer_types ?? []) as OfferType[];
  const offers: OffersByType = {};
  for (const raw of (onboarding.offers ?? []) as unknown as AnyOffer[]) {
    if (raw && (raw.type === "one_on_one" || raw.type === "mass" || raw.type === "program")) {
      offers[raw.type] = raw;
    }
  }

  // Legacy flat-field fallback for coaches mid-migration
  const legacySocial = {
    instagram_url: coach?.instagram_url || "",
    tiktok_url: coach?.tiktok_url || "",
    youtube_url: coach?.youtube_url || "",
    website_url: "",
  };

  return {
    step: onboarding.onboarding_step ?? 0,
    publicProfile: {
      ...base.publicProfile,
      ...pub,
      social_links: { ...legacySocial, ...pub.social_links },
      display_name: pub.display_name || coach?.name || base.publicProfile.display_name,
      handle: pub.handle || base.publicProfile.handle,
      one_line_promise: pub.one_line_promise || onboarding.one_line_promise || base.publicProfile.one_line_promise,
      ideal_client: pub.ideal_client || onboarding.ideal_client || base.publicProfile.ideal_client,
      primary_result: pub.primary_result || onboarding.primary_result || base.publicProfile.primary_result,
      training_specialties: pub.training_specialties?.length
        ? pub.training_specialties
        : onboarding.specialties ?? [],
      best_for: pub.best_for?.length ? pub.best_for : onboarding.best_for ?? [],
      testimonials: pub.testimonials?.length
        ? pub.testimonials
        : (onboarding.testimonials as string[] | undefined) ?? [],
      proof_line: pub.proof_line || coach?.proof_line || "",
      years_training: pub.years_training ?? coach?.years_training ?? null,
      years_coaching: pub.years_coaching ?? coach?.years_coaching ?? null,
      clients_helped: pub.clients_helped ?? coach?.clients_helped ?? null,
    },
    privateProfile: {
      ...base.privateProfile,
      ...priv,
      contact_email: priv.contact_email || coach?.email || base.privateProfile.contact_email,
      rough_following_size: priv.rough_following_size || onboarding.audience_size || "",
      not_best_for: priv.not_best_for?.length ? priv.not_best_for : onboarding.not_best_for ?? [],
    },
    offer: {
      ...base.offer,
      ...offer,
      offer_name: offer.offer_name || onboarding.program_name || base.offer.offer_name,
      offer_description: offer.offer_description || onboarding.program_description || "",
      price_cents: offer.price_cents ?? onboarding.offer_price_cents ?? base.offer.price_cents,
      publish_status: (offer.publish_status || onboarding.publish_status || "draft") as "draft" | "published",
      cta_text: offer.cta_text || onboarding.cta_text || base.offer.cta_text,
      sample_workout_enabled:
        offer.sample_workout_enabled ?? onboarding.free_sample_workout_enabled ?? true,
      pricing_model:
        offer.pricing_model ||
        (onboarding.offer_is_paid === false ? "free" : onboarding.offer_type || "monthly"),
    },
    fitCheck: {
      ...base.fitCheck,
      ...fitCheck,
      selected_questions:
        fitCheck.selected_questions?.length
          ? fitCheck.selected_questions
          : (onboarding.weekly_check_in_questions as string[] | undefined)?.length
            ? (onboarding.weekly_check_in_questions as string[])
            : [...DEFAULT_FIT_CHECK_QUESTIONS],
      enable_fit_check: fitCheck.enable_fit_check ?? onboarding.personalization_enabled ?? true,
    },
    offerTypes,
    offers,
  };
}

export function buildOnboardingSavePayload(
  state: CoachOnboardingWizardState,
  opts?: { complete?: boolean },
): CoachOnboardingUpdate {
  const { publicProfile: pub, privateProfile: priv, offer, fitCheck, step } = state;
  const offers = Object.values(state.offers).filter(Boolean);
  return {
    onboarding_step: step,
    coach_public_profile: pub,
    coach_private_profile: priv,
    coach_offer: offer,
    fit_check_config: fitCheck,
    // v4 multi-offer
    offer_types: state.offerTypes,
    offers: offers as unknown as CoachOnboardingUpdate["offers"],
    // Legacy mirrors for admin/reporting
    audience_size: priv.rough_following_size || undefined,
    specialties: pub.training_specialties?.length ? pub.training_specialties : undefined,
    primary_result: pub.primary_result,
    one_line_promise: pub.one_line_promise,
    ideal_client: pub.ideal_client,
    best_for: pub.best_for?.length ? pub.best_for : undefined,
    not_best_for: priv.not_best_for?.length ? priv.not_best_for : undefined,
    offer_price_cents: offer.price_cents,
    offer_is_paid: offer.pricing_model !== "free" && offer.pricing_model !== "application",
    publish_status: offer.publish_status,
    cta_text: offer.cta_text,
    complete: opts?.complete,
  };
}

export function syncCoachProfilePayload(state: CoachOnboardingWizardState) {
  const pub = state.publicProfile;
  const priv = state.privateProfile;
  return {
    name: pub.display_name.trim() || undefined,
    brand_name: pub.brand_name?.trim() || pub.display_name.trim() || undefined,
    handle: pub.handle.trim() || undefined,
    email: priv.contact_email?.trim() || undefined,
    pitch: pub.one_line_promise?.trim() || undefined,
    instagram_url: pub.social_links?.instagram_url?.trim() || undefined,
    tiktok_url: pub.social_links?.tiktok_url?.trim() || undefined,
    youtube_url: pub.social_links?.youtube_url?.trim() || undefined,
    website_url: pub.social_links?.website_url?.trim() || undefined,
    proof_line: pub.proof_line?.trim() || undefined,
    years_training: pub.years_training ?? undefined,
    years_coaching: pub.years_coaching ?? undefined,
    clients_helped: pub.clients_helped ?? undefined,
    ideal_client: pub.ideal_client?.trim() || undefined,
    legal_name: priv.legal_name?.trim() || undefined,
  };
}

export function labelForValue(
  options: readonly { value: string; label: string }[],
  value: string | undefined,
): string {
  return options.find((o) => o.value === value)?.label ?? value ?? "";
}

export function formatPrice(cents: number | undefined): string {
  if (cents == null) return "Free";
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function pricingSuffix(
  model: string | undefined,
  intervalCount?: number | null,
): string {
  if (model === "annual" || model === "yearly" || model === "year") {
    return "/ year";
  }
  if (model === "one_time" || model === "once" || model === "bundle") {
    return " once";
  }
  if (
    model === "every_n_months" ||
    model === "every" ||
    model === "quarterly" ||
    (typeof intervalCount === "number" && intervalCount > 1)
  ) {
    const n =
      typeof intervalCount === "number" && intervalCount > 1
        ? intervalCount
        : model === "quarterly"
          ? 3
          : 3;
    return ` every ${n} months`;
  }
  if (model === "monthly") return "/ month";
  return "";
}

// ───────────────────────────────────────────────────────────────────────────
// v4 — multi-offer model + branching engine
//
// The unlock: a coach no longer has ONE offer. On the "Offer types" page they
// pick any mix (1:1, group, programs, hybrid), and the wizard branches to show
// only the setup pages that apply. Each concrete offer is self-contained
// (own price, capacity, CTA, application settings).
// ───────────────────────────────────────────────────────────────────────────

export type OfferType = "one_on_one" | "mass" | "program" | "hybrid";
/** Offer types that produce a real sellable offer (hybrid is just a flag). */
export type ConcreteOfferType = "one_on_one" | "mass" | "program";

export const OFFER_TYPE_OPTIONS: {
  value: OfferType;
  label: string;
  description: string;
}[] = [
  { value: "one_on_one", label: "1:1 coaching", description: "Personal, high-touch coaching for individual clients." },
  { value: "mass", label: "Group coaching", description: "Coach many clients at once with programs, check-ins, and community." },
  { value: "program", label: "Programs", description: "Sell self-guided training programs clients follow on their own." },
  { value: "hybrid", label: "Hybrid / custom", description: "Mix offers — e.g. sell a program that upsells into 1:1." },
];

interface CoachOfferBaseV4 {
  id: ConcreteOfferType;
  type: ConcreteOfferType;
  name?: string;
  description?: string;
  pricing_model?: string;
  price_cents?: number;
  cta_text?: string;
  application_required?: boolean;
  publish_status?: "draft" | "published";
}

export interface OneOnOneOffer extends CoachOfferBaseV4 {
  type: "one_on_one";
  services?: string[];
  min_commitment?: string;
  capacity?: string;
  workout_update_frequency?: string;
  check_in_frequency?: string;
  communication_channels?: string[];
  hands_on_level?: string;
}

export interface MassCoachingOffer extends CoachOfferBaseV4 {
  type: "mass";
  mass_type?: string;
  who_for?: string;
  expected_result?: string;
  duration?: string;
  fixed_start_date?: boolean;
  start_date?: string;
  group_size?: string;
  approval_mode?: string;
  includes?: string[];
  post_cadence?: string;
  member_check_in_cadence?: string;
  check_in_submissions?: string[];
  one_on_one_upgrade?: string;
}

export interface ProgramOffer extends CoachOfferBaseV4 {
  type: "program";
  goal?: string;
  length?: string;
  experience_level?: string;
  equipment?: string;
  purchase_type?: string;
  support_level?: string;
  upgrade_path?: string;
}

export type AnyOffer = OneOnOneOffer | MassCoachingOffer | ProgramOffer;
export type OffersByType = Partial<Record<ConcreteOfferType, AnyOffer>>;

/** Sensible starting offer for a given type, so a setup page opens pre-filled. */
export function defaultOffer(type: ConcreteOfferType): AnyOffer {
  if (type === "one_on_one") {
    return {
      id: "one_on_one", type, publish_status: "draft", name: "1:1 Coaching",
      pricing_model: "monthly", price_cents: 30000,
      cta_text: "apply_coaching", application_required: true,
      services: ["Custom workout program", "Weekly check-ins", "Accountability"],
      check_in_frequency: "Weekly", hands_on_level: "weekly_checkins",
      communication_channels: ["fitfo_chat"],
    };
  }
  if (type === "mass") {
    return {
      id: "mass", type, publish_status: "draft", name: "Group Coaching",
      pricing_model: "monthly", price_cents: 4900,
      cta_text: "join_coaching", application_required: false,
      mass_type: "monthly_membership", duration: "Ongoing monthly", approval_mode: "open",
      includes: ["Weekly workouts", "Community chat", "Weekly group check-ins"],
      post_cadence: "weekly", member_check_in_cadence: "weekly",
      check_in_submissions: ["Weight", "Workout completion"], one_on_one_upgrade: "maybe",
    };
  }
  return {
    id: "program", type, publish_status: "draft", name: "Training Program",
    pricing_model: "one_time", price_cents: 4900,
    cta_text: "start_program", application_required: false,
    purchase_type: "one_time", support_level: "program_only", upgrade_path: "maybe",
  };
}

// ── Branching engine ───────────────────────────────────────────────────────

export type PageKey =
  | "basics" | "who_you_help" | "offer_types"
  | "one_on_one_setup" | "mass_setup" | "program_setup"
  | "intake" | "policies" | "preview";

export const PAGE_DEFS: Record<PageKey, { title: string; subtitle: string }> = {
  basics: { title: "Coach basics", subtitle: "How clients recognize you on Fitfo." },
  who_you_help: { title: "Who you help", subtitle: "Your ideal client and the transformation you sell." },
  offer_types: { title: "What do you want to sell?", subtitle: "Pick everything you offer. You can change this later." },
  one_on_one_setup: { title: "1:1 coaching setup", subtitle: "Set up your personal coaching offer." },
  mass_setup: { title: "Group coaching setup", subtitle: "Set up your group / mass coaching offer." },
  program_setup: { title: "Program setup", subtitle: "Set up your program offer. Build the workouts later." },
  intake: { title: "Client application", subtitle: "Choose what clients answer before joining." },
  policies: { title: "Policies & safety", subtitle: "Refunds, disclaimers, and how you work." },
  preview: { title: "Preview & publish", subtitle: "Review your page and go live." },
};

/** Concrete sellable offers implied by the coach's selection (hybrid = all). */
export function concreteOfferTypes(offerTypes: OfferType[]): ConcreteOfferType[] {
  const set = new Set(offerTypes);
  const hybrid = set.has("hybrid");
  const out: ConcreteOfferType[] = [];
  if (set.has("one_on_one") || hybrid) out.push("one_on_one");
  if (set.has("mass") || hybrid) out.push("mass");
  if (set.has("program") || hybrid) out.push("program");
  return out;
}

/** Ordered wizard pages, branched on the coach's selected offer types. */
export function visibleSteps(offerTypes: OfferType[]): PageKey[] {
  const concrete = new Set(concreteOfferTypes(offerTypes));
  const pages: PageKey[] = ["basics", "who_you_help", "offer_types"];
  if (concrete.has("one_on_one")) pages.push("one_on_one_setup");
  if (concrete.has("mass")) pages.push("mass_setup");
  if (concrete.has("program")) pages.push("program_setup");
  pages.push("intake", "policies", "preview");
  return pages;
}

const OFFER_CTA: Record<ConcreteOfferType, { label: string; action: string }> = {
  one_on_one: { label: "Apply for 1:1 coaching", action: "apply_coaching" },
  mass: { label: "Join group coaching", action: "join_coaching" },
  program: { label: "Buy program", action: "buy_program" },
};

/** Public-profile CTAs derived from the coach's set-up offers. */
export function ctasForOffers(
  offers: OffersByType,
): { offerType: ConcreteOfferType; label: string; action: string }[] {
  return (Object.keys(offers) as ConcreteOfferType[])
    .filter((t) => offers[t])
    .map((t) => ({ offerType: t, ...OFFER_CTA[t] }));
}
