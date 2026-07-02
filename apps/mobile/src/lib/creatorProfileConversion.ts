import {
  buildCoachDisplayProfile,
  type CoachPublicProfileJson,
  type CoachTrustStat,
} from "@fitfo/coach-profile";

import type { CreatorWorkoutCatalog } from "./creatorWorkouts";
import {
  coachSpecialtyLabel,
  getCreatorCommunityDisplayName,
  isDuoCommunityCreator,
  isJacobNunoCommunityName,
} from "./creatorWorkouts";

export interface CreatorProgramOffer {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  recommended?: boolean;
  /** When set, Start Program can open this catalog workout. */
  linkedWorkoutId?: string | null;
}

export interface CreatorTestimonial {
  quote: string;
  author: string;
}

export interface CreatorConversionProfile {
  specialtyLabel: string;
  heroPromise: string;
  metaSuffix: string;
  aboutText: string;
  aboutTraits: string[];
  bestFor: string[];
  notBestFor: string[];
  showNotBestFor: boolean;
  includes: string[];
  trustStats: CoachTrustStat[];
  trustSignals: string[];
  testimonials: CreatorTestimonial[];
  clientRequirements: string | null;
  programOffers: CreatorProgramOffer[];
  afterJoinText: string;
  offerLabel: string;
  primaryCta: string;
  programsSectionTitle: string;
}

const DEFAULT_INCLUDES = [
  "Weekly training split",
  "Exercise demos",
  "Sets, reps, and rest times",
  "Progression targets",
  "Form notes inside Fitfo",
  "Workout logging",
  "Coach updates when the plan changes",
];

const DEFAULT_AFTER_JOIN =
  "Start the program today. Fitfo gives you every workout, exercise video, sets, reps, and logging. Your coach can update the plan over time so you train exactly how they coach.";

const JACOB_CONVERSION: Partial<CreatorConversionProfile> = {
  heroPromise:
    "Build muscle with structured hypertrophy training, controlled reps, and progressive overload.",
  metaSuffix: "Hypertrophy programs · Monthly coaching",
  aboutText:
    "Jacob helps lifters build muscle with structured hypertrophy training, controlled reps, smart volume, and progressive overload. His programs are best for people with gym access who want to train 4–5 days per week and stop guessing what to do in the gym.",
  bestFor: [
    "Intermediate lifters",
    "People with gym access",
    "Muscle growth goals",
    "Training 4–5x per week",
  ],
  notBestFor: [
    "Complete beginners",
    "Powerlifting-only goals",
    "At-home-only workouts",
  ],
  includes: [
    "Weekly hypertrophy split",
    "Exercise demos",
    "Sets, reps, and rest times",
    "Progression targets",
    "Form notes",
    "Optional check-ins",
    "Direct coach updates when the program changes",
  ],
  trustSignals: [
    "Specializes in hypertrophy",
    "5+ years coaching experience",
    "100+ clients coached",
    "250k+ social following",
  ],
  testimonials: [
    {
      quote: "Finally stopped guessing in the gym. Jacob's structure made every session count.",
      author: "Mike, +18 lb lean mass",
    },
    {
      quote: "The form notes and progression targets are exactly what I needed.",
      author: "Alex, 6-month client",
    },
  ],
  programOffers: [
    {
      id: "jacob-4-day",
      title: "Jacob's 4-Day Hypertrophy Split",
      subtitle: "Recommended starting point",
      description:
        "Build muscle with Jacob's exact weekly training structure. Includes exercises, sets, reps, rest times, videos, and logging inside Fitfo.",
      recommended: true,
      linkedWorkoutId: "jacob-push",
    },
    {
      id: "jacob-5-day",
      title: "Jacob's 5-Day Push Pull Legs",
      subtitle: "More weekly volume",
      description:
        "Best for serious lifters who want more frequency and higher weekly volume across push, pull, and legs.",
      linkedWorkoutId: null,
    },
    {
      id: "jacob-beginner",
      title: "Beginner Muscle Foundation",
      subtitle: "Structure and form first",
      description:
        "Best if you need structure, form guidance, and a simple path into hypertrophy training.",
      linkedWorkoutId: null,
    },
  ],
  afterJoinText:
    "Start the program today. Fitfo gives you every workout, exercise video, sets, reps, and logging. Jacob updates the plan over time so you can train exactly how he coaches.",
  offerLabel: "Monthly coaching · Free sample workout",
  primaryCta: "Join Jacob's community",
  programsSectionTitle: "Start with Jacob's recommended program",
};

const JACOB_NUNO_DUO_CONVERSION: Partial<CreatorConversionProfile> = {
  heroPromise:
    "Two coaches in your corner — structured training, accountability, and programming that moves the needle.",
  aboutText:
    "Jacob & Nuno coach together in one community — structured hypertrophy and strength training, smart volume, and the details that actually move the needle.",
  bestFor: [
    "Intermediate lifters",
    "People with gym access",
    "Muscle growth and strength goals",
    "Training 4–5x per week",
  ],
  trustSignals: [
    "Two coaches, one shared community",
    "Structured weekly programming",
    "Exercise demos and form notes",
    "Active on social media",
  ],
  primaryCta: "Join Jacob & Nuno",
  programsSectionTitle: "Sample workouts from Jacob & Nuno",
};

function joinCommunityCta(creator: CreatorWorkoutCatalog): string {
  if (isDuoCommunityCreator(creator)) {
    return `Join ${getCreatorCommunityDisplayName(creator)}`;
  }
  return `Join ${firstName(creator.name)}'s community`;
}

function creatorKey(creator: CreatorWorkoutCatalog): string {
  return creator.id.toLowerCase();
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "Coach";
}

/** Build a minimal public profile from top-level catalog fields when jsonb is sparse. */
function sparsePublicProfile(creator: CreatorWorkoutCatalog): CoachPublicProfileJson | null {
  const pub = creator.publicProfile;
  if (pub && Object.keys(pub).length > 0) return pub;

  const hasTopLevel =
    creator.tagline?.trim() ||
    creator.bio?.trim() ||
    creator.specialty?.trim();
  if (!hasTopLevel) return null;

  return {
    display_name: creator.name,
    one_line_promise: creator.tagline?.trim() || undefined,
    bio: creator.bio?.trim() || undefined,
    training_specialties: creator.specialty ? [creator.specialty] : undefined,
  };
}

function buildGenericConversion(creator: CreatorWorkoutCatalog): CreatorConversionProfile {
  const specialty = coachSpecialtyLabel(creator.specialty);
  const name = firstName(creator.name);
  const lowerSpecialty = specialty.toLowerCase();

  const workoutOffers: CreatorProgramOffer[] =
    creator.workouts.length > 0
      ? creator.workouts.slice(0, 3).map((workout, index) => ({
          id: workout.id,
          title: workout.title,
          subtitle: index === 0 ? "Recommended starting point" : "Coach workout",
          description: workout.description,
          recommended: index === 0,
          linkedWorkoutId: workout.id,
        }))
      : [
          {
            id: `${creator.id}-program-1`,
            title: `${name}'s Training Program`,
            subtitle: "Recommended starting point",
            description:
              "Structured workouts with exercises, sets, reps, rest times, and logging inside Fitfo.",
            recommended: true,
            linkedWorkoutId: null,
          },
        ];

  const includes =
    creator.offerIncludes && creator.offerIncludes.length > 0
      ? creator.offerIncludes
      : DEFAULT_INCLUDES;

  return {
    specialtyLabel: specialty,
    heroPromise: `${specialty} coaching with structured training, clear progression, and workouts you can log in Fitfo.`,
    metaSuffix: `${specialty} programs · Coaching access`,
    aboutText:
      creator.bio?.trim() ||
      `${name} helps athletes train with structure, smart volume, and coaching details that actually move the needle.`,
    aboutTraits: [],
    bestFor: [
      `${lowerSpecialty} goals`,
      "People with gym access",
      "Intermediate lifters",
      "Training 3–5x per week",
    ],
    notBestFor: creator.notBestFor ?? [],
    showNotBestFor: false,
    includes,
    trustStats: [],
    trustSignals: [
      `Specializes in ${lowerSpecialty}`,
      "Structured weekly programming",
      "Exercise demos and form notes",
      "Active on social media",
    ],
    testimonials: [],
    clientRequirements: null,
    programOffers: workoutOffers,
    afterJoinText: DEFAULT_AFTER_JOIN.replace("Your coach", name),
    offerLabel: "Coaching program · Sample workouts available",
    primaryCta: joinCommunityCta(creator),
    programsSectionTitle: `Start with ${name}'s recommended program`,
  };
}

function conversionFromPublicProfile(
  creator: CreatorWorkoutCatalog,
  pub: CoachPublicProfileJson,
): CreatorConversionProfile {
  const generic = buildGenericConversion(creator);
  const display = buildCoachDisplayProfile({
    publicProfile: pub,
    handle: creator.handle,
    notBestFor: creator.notBestFor,
    priceCents: creator.coachingPriceCents,
    pricingModel: creator.pricingModel,
    workoutCount: creator.workouts.length,
    skipDefaultBestFor: true,
  });

  const name = firstName(display.displayName);
  const offerLabel = display.priceLabel
    ? `Monthly coaching · ${display.priceLabel}`
    : generic.offerLabel;

  const includes =
    creator.offerIncludes && creator.offerIncludes.length > 0
      ? creator.offerIncludes
      : generic.includes;

  return {
    ...generic,
    specialtyLabel: display.specialtyLabel,
    heroPromise: display.heroPromise,
    metaSuffix: display.metaSuffix,
    aboutText: display.aboutText,
    aboutTraits: display.aboutTraits,
    bestFor: display.bestFor,
    notBestFor: display.notBestFor,
    showNotBestFor: display.showNotBestFor,
    includes,
    trustStats: display.trustStats,
    trustSignals: display.trustSignals,
    testimonials:
      display.testimonials.length > 0 ? display.testimonials : generic.testimonials,
    clientRequirements: display.clientRequirements,
    primaryCta: isDuoCommunityCreator(creator)
      ? joinCommunityCta(creator)
      : display.primaryCta,
    offerLabel,
    afterJoinText: DEFAULT_AFTER_JOIN.replace("Your coach", name),
    programsSectionTitle: `Start with ${name}'s recommended program`,
  };
}

export function buildCreatorConversionProfile(
  creator: CreatorWorkoutCatalog,
): CreatorConversionProfile {
  const pub = sparsePublicProfile(creator);
  const genericBase = pub
    ? conversionFromPublicProfile(creator, pub)
    : buildGenericConversion(creator);

  if (
    isDuoCommunityCreator(creator) &&
    isJacobNunoCommunityName(getCreatorCommunityDisplayName(creator))
  ) {
    return { ...genericBase, ...JACOB_NUNO_DUO_CONVERSION };
  }

  if (pub) {
    return genericBase;
  }

  const key = creatorKey(creator);

  if (key === "jacob" || creator.handle.replace(/^@/, "").toLowerCase().includes("jacoboestreich")) {
    return { ...genericBase, ...JACOB_CONVERSION, specialtyLabel: genericBase.specialtyLabel };
  }

  return genericBase;
}

export function resolveProgramWorkoutId(
  offer: CreatorProgramOffer,
  creator: CreatorWorkoutCatalog,
): string | null {
  if (offer.linkedWorkoutId) {
    const exists = creator.workouts.some((workout) => workout.id === offer.linkedWorkoutId);
    if (exists) {
      return offer.linkedWorkoutId;
    }
  }

  if (offer.recommended && creator.workouts[0]) {
    return creator.workouts[0].id;
  }

  return offer.linkedWorkoutId ?? null;
}
