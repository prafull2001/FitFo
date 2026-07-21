import { Linking } from "react-native";
import type { ImageSourcePropType } from "react-native";

import type { CoachingCoachApi, CoachingHubCoach, CreatorWorkoutApiCreator } from "./api";
import { formatCoachingCommunityName } from "./coachingCommunityDisplay";
import type { CoachPublicProfileJson, CoachSocialLinks } from "@fitfo/coach-profile";
import { countExercisesInPlan } from "./fitfo";
import type { SavedRoutinePreview, WorkoutExercise, WorkoutPlan } from "../types";

const DEFAULT_CREATOR_AVATAR: ImageSourcePropType = require("../../assets/team/jacob.jpg");

export interface CreatorWorkoutCatalogEntry {
  id: string;
  title: string;
  description: string;
  plan: WorkoutPlan;
  sourceUrl?: string | null;
  /** Poster frame from the source video (DB-backed entries only). */
  thumbnailUrl?: string | null;
}

export interface CreatorWorkoutCatalog {
  id: string;
  name: string;
  specialty: string;
  handle: string;
  avatar: ImageSourcePropType;
  profileUrls: readonly string[];
  /** Signature color that gives each creator page its own identity. */
  accent?: string;
  /** Short, aspirational one-liner shown under the name. */
  tagline?: string;
  /** Longer "about" paragraph that makes the page feel human. */
  bio?: string;
  /** Remote avatar from the creators table when set in admin. */
  avatarUrl?: string | null;
  /** Merged onboarding public profile from the Coaching API. */
  publicProfile?: CoachPublicProfileJson | null;
  notBestFor?: string[];
  coachingPriceCents?: number | null;
  pricingModel?: string | null;
  /** Coach-defined offer inclusions from onboarding (coach_offer.includes). */
  offerIncludes?: string[];
  /** Active clients + presale waitlist members (community-pooled). */
  memberCount?: number | null;
  /** Real member profile photos when available (Discover facepile). */
  memberAvatarUrls?: readonly string[] | null;
  /** Public community / brand label for discover cards. */
  communityName?: string | null;
  /** Side-by-side headshots for duo communities (e.g. Jacob & Nuno). */
  duoAvatarUrls?: string[] | null;
  /** Admin creators library — featured coaches surface first in discover. */
  featured?: boolean;
  /** Admin creators library — lower values rank higher within featured tier. */
  sortOrder?: number;
  workouts: readonly CreatorWorkoutCatalogEntry[];
}

export interface CreatorStats {
  workoutCount: number;
  exerciseCount: number;
  muscleGroups: string[];
}

export interface CreatorSocialLinks {
  tiktok: string | null;
  instagram: string | null;
}

function metaForPlan(plan: WorkoutPlan): { metaLeft: string; metaRight: string } {
  const exerciseCount = countExercisesInPlan(plan);
  const blockCount = plan.blocks.length;
  return {
    metaLeft:
      exerciseCount > 0
        ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
        : "Workout",
    metaRight: blockCount === 1 ? "1 block" : `${blockCount} blocks`,
  };
}

function exercise(
  name: string,
  sets: number,
  reps: number,
): WorkoutExercise {
  return {
    name,
    sets,
    reps,
    duration_sec: null,
    rest_sec: null,
    notes: null,
  };
}

const JACOB_PUSH_PLAN: WorkoutPlan = {
  title: "Jacob's Push Day",
  workout_type: "hypertrophy",
  muscle_groups: ["chest", "shoulders", "arms"],
  equipment: ["machines", "cables", "dumbbells"],
  blocks: [
    {
      name: "Push",
      exercises: [
        exercise("Cable Lateral Raises", 3, 12),
        exercise("Pec Deck", 3, 10),
        exercise("Incline Press", 3, 8),
        exercise("Machine Shoulder Press", 3, 8),
        exercise("JM Press", 3, 8),
        exercise("Single Arm Cable Extension", 2, 12),
      ],
    },
  ],
  notes: null,
};

const JACOB_PULL_PLAN: WorkoutPlan = {
  title: "Jacob's Pull Day",
  workout_type: "hypertrophy",
  muscle_groups: ["back", "arms"],
  equipment: ["machines", "cables", "barbell"],
  blocks: [
    {
      name: "Pull",
      exercises: [
        exercise("Wide-Grip Lat Pulldown", 3, 8),
        exercise("T-Bar Row", 3, 8),
        exercise("Lat Pullover", 3, 10),
        exercise("Preacher Curl", 3, 10),
        exercise("Hammer Curl", 2, 12),
      ],
    },
  ],
  notes: null,
};

const NUNO_PUSH_PLAN: WorkoutPlan = {
  title: "Nuno push workout",
  workout_type: "strength",
  muscle_groups: ["chest", "shoulders", "arms"],
  equipment: ["dumbbells", "machines", "cables"],
  blocks: [
    {
      name: "Push day",
      exercises: [
        exercise("Single arm lateral raise", 3, 8),
        exercise("Pec dec", 3, 8),
        exercise("Incline press", 3, 8),
        exercise("Shoulder press machine", 3, 8),
        exercise("Tricep dip machine", 2, 8),
        exercise("Single arm cable extension", 2, 10),
      ],
    },
  ],
  notes: null,
};

const NUNO_PULL_PLAN: WorkoutPlan = {
  title: "Nuno pull workout",
  workout_type: "strength",
  muscle_groups: ["back", "arms"],
  equipment: ["machines", "cables"],
  blocks: [
    {
      name: "Pull day",
      exercises: [
        exercise("Lat pulldown", 3, 8),
        exercise("T-bar row", 3, 8),
        exercise("Lat pullover", 3, 10),
        exercise("Preacher curl", 3, 10),
        exercise("Hammer curl", 2, 12),
      ],
    },
  ],
  notes: null,
};

const NIRV_LOWER_PLAN: WorkoutPlan = {
  title: "Nirv's Lower Day",
  workout_type: "strength",
  muscle_groups: ["legs"],
  equipment: ["barbell", "machines", "dumbbells"],
  blocks: [
    {
      name: "Lower",
      exercises: [
        exercise("Hack Squat", 4, 8),
        exercise("Romanian Deadlift", 3, 8),
        exercise("Leg Extensions", 3, 12),
        exercise("Seated Hamstring Curls", 3, 12),
        exercise("Standing Calf Raises", 3, 15),
      ],
    },
  ],
  notes: null,
};

const NIRV_UPPER_PLAN: WorkoutPlan = {
  title: "Nirv's Upper Day",
  workout_type: "strength",
  muscle_groups: ["chest", "back", "shoulders"],
  equipment: ["dumbbells", "machines", "cables"],
  blocks: [
    {
      name: "Upper",
      exercises: [
        exercise("Flat Press", 3, 8),
        exercise("Chest-Supported Row", 3, 8),
        exercise("Shoulder Press", 3, 8),
        exercise("Cable Lateral Raises", 3, 12),
        exercise("Face Pulls", 3, 15),
      ],
    },
  ],
  notes: null,
};

export const CREATOR_WORKOUT_CATALOG: readonly CreatorWorkoutCatalog[] = [
  {
    id: "jacob",
    name: "Jacob",
    specialty: "Hypertrophy",
    handle: "@jacoboestreichercoaching",
    avatar: require("../../assets/team/jacob.jpg"),
    accent: "#FF6F22",
    tagline: "Let's go, let's get jacked.",
    bio: "Jacob is a hypertrophy coach obsessed with the details that actually move the needle. Controlled reps, smart volume, and showing up. Run his splits to train the exact way he coaches his own clients.",
    profileUrls: [
      "https://www.tiktok.com/@jacoboestreichercoaching",
      "https://www.instagram.com/jacoboestreichercoaching",
    ],
    workouts: [
      {
        id: "jacob-push",
        title: JACOB_PUSH_PLAN.title ?? "Jacob's Push Day",
        description: "Chest, shoulders, and triceps from Jacob's hypertrophy split.",
        plan: JACOB_PUSH_PLAN,
        sourceUrl: "https://www.tiktok.com/@jacoboestreichercoaching",
      },
      {
        id: "jacob-pull",
        title: JACOB_PULL_PLAN.title ?? "Jacob's Pull Day",
        description: "Back and biceps session built around Jacob's coaching style.",
        plan: JACOB_PULL_PLAN,
        sourceUrl: "https://www.tiktok.com/@jacoboestreichercoaching",
      },
    ],
  },
  {
    id: "nuno",
    name: "Nuno",
    specialty: "Athletic",
    handle: "@nunoliftz",
    avatar: require("../../assets/team/nuno.png"),
    accent: "#16C2A3",
    tagline: "Train athletic. Move like it matters.",
    bio: "Nuno blends strength and athleticism into sessions you feel the next day. His push and pull days stay simple, heavy, and effective, exactly how he trains himself.",
    profileUrls: [
      "https://www.tiktok.com/@nunoliftz",
      "https://www.instagram.com/nunoliftz",
    ],
    workouts: [
      {
        id: "nuno-push",
        title: NUNO_PUSH_PLAN.title ?? "Nuno push workout",
        description: "Push-day staples from Nuno's reel-to-routine library.",
        plan: NUNO_PUSH_PLAN,
        sourceUrl: "https://www.tiktok.com/@nunoliftz",
      },
      {
        id: "nuno-pull",
        title: NUNO_PULL_PLAN.title ?? "Nuno pull workout",
        description: "Back and arm work pulled from Nuno's training content.",
        plan: NUNO_PULL_PLAN,
        sourceUrl: "https://www.tiktok.com/@nunoliftz",
      },
    ],
  },
  {
    id: "nirv",
    name: "Nirv",
    specialty: "Hybrid",
    handle: "@nirvdoesfitness",
    avatar: require("../../assets/team/nirv.png"),
    accent: "#7C5CFC",
    tagline: "Strong everywhere. Hybrid by design.",
    bio: "Nirv trains for all of it: strength, size, and conditioning. These upper and lower days are the backbone of his hybrid approach, built to make you well-rounded and hard to break.",
    profileUrls: [
      "https://www.tiktok.com/@nirvdoesfitness",
      "https://www.instagram.com/nirvdoesfitness",
    ],
    workouts: [
      {
        id: "nirv-lower",
        title: NIRV_LOWER_PLAN.title ?? "Nirv's Lower Day",
        description: "Lower-body strength session from Nirv's programming.",
        plan: NIRV_LOWER_PLAN,
        sourceUrl: "https://www.tiktok.com/@nirvdoesfitness",
      },
      {
        id: "nirv-upper",
        title: NIRV_UPPER_PLAN.title ?? "Nirv's Upper Day",
        description: "Upper-body push and pull work from Nirv's library.",
        plan: NIRV_UPPER_PLAN,
        sourceUrl: "https://www.tiktok.com/@nirvdoesfitness",
      },
    ],
  },
] as const;

const LOCAL_AVATAR_BY_HANDLE = new Map(
  CREATOR_WORKOUT_CATALOG.map((creator) => [
    creator.handle.replace(/^@/, "").toLowerCase(),
    creator.avatar,
  ]),
);

// Coaches with a team photo who aren't in the discover catalog yet.
for (const [handle, avatar] of [
  ["gabeoreki", require("../../assets/team/gabe.jpg")],
  ["gabe", require("../../assets/team/gabe.jpg")],
] as const) {
  if (!LOCAL_AVATAR_BY_HANDLE.has(handle)) {
    LOCAL_AVATAR_BY_HANDLE.set(handle, avatar);
  }
}

const LOCAL_AVATAR_BY_ID = new Map(
  CREATOR_WORKOUT_CATALOG.map((creator) => [creator.id.toLowerCase(), creator.avatar]),
);

function bundledCatalogMatch(
  handle?: string | null,
  id?: string | null,
): CreatorWorkoutCatalog | undefined {
  const handleKey = (handle ?? "").replace(/^@/, "").toLowerCase();
  if (handleKey) {
    const byHandle = CREATOR_WORKOUT_CATALOG.find(
      (creator) => creator.handle.replace(/^@/, "").toLowerCase() === handleKey,
    );
    if (byHandle) return byHandle;
  }
  const idKey = (id ?? "").toLowerCase();
  if (idKey) {
    return CREATOR_WORKOUT_CATALOG.find((creator) => creator.id.toLowerCase() === idKey);
  }
  return undefined;
}

function isHostedAvatarUrl(url: string): boolean {
  const host = url.toLowerCase();
  return host.includes("supabase.co") || host.includes("fitfo.app");
}

function isEphemeralAvatarUrl(url: string): boolean {
  const host = url.toLowerCase();
  return (
    host.includes("tiktokcdn") ||
    host.includes("cdninstagram") ||
    host.includes("fbcdn.net") ||
    host.includes("instagram.com")
  );
}

/**
 * Resolve a creator's real avatar (remote URL or a bundled/local asset for known
 * creators) or null when they simply don't have one. Callers that render their
 * own placeholder (e.g. initials) should use this instead of the jacob default.
 */
export function resolveCreatorAvatarOrNull(args: {
  handle?: string | null;
  id?: string | null;
  avatarUrl?: string | null;
  thumbnailUrl?: string | null;
  preferRemote?: boolean;
  /** When false, only use the explicit remote URL (dashboard upload) — no bundled team photos. */
  allowBundledFallback?: boolean;
}): ImageSourcePropType | null {
  const remote = args.avatarUrl?.trim() || "";
  const allowBundled = args.allowBundledFallback !== false;
  const bundled = allowBundled ? bundledCatalogMatch(args.handle, args.id) : undefined;

  if (remote && isHostedAvatarUrl(remote)) {
    return { uri: remote };
  }

  if (remote && isEphemeralAvatarUrl(remote) && bundled && !args.preferRemote) {
    return bundled.avatar;
  }

  if (remote) return { uri: remote };
  if (args.thumbnailUrl?.trim()) return { uri: args.thumbnailUrl.trim() };

  if (!allowBundled) return null;

  const handleKey = (args.handle ?? "").replace(/^@/, "").toLowerCase();
  const localByHandle = handleKey ? LOCAL_AVATAR_BY_HANDLE.get(handleKey) : undefined;
  if (localByHandle) return localByHandle;

  const localById = args.id
    ? LOCAL_AVATAR_BY_ID.get(args.id.toLowerCase())
    : undefined;
  if (localById) return localById;

  if (bundled) return bundled.avatar;

  return null;
}

export function resolveCreatorAvatar(args: {
  handle?: string | null;
  id?: string | null;
  avatarUrl?: string | null;
  thumbnailUrl?: string | null;
  preferRemote?: boolean;
}): ImageSourcePropType {
  return resolveCreatorAvatarOrNull(args) ?? DEFAULT_CREATOR_AVATAR;
}

export function resolveCreatorAvatarFallback(
  args: Parameters<typeof resolveCreatorAvatar>[0],
): ImageSourcePropType {
  return resolveCreatorAvatar({
    ...args,
    avatarUrl: null,
    thumbnailUrl: null,
    preferRemote: false,
  });
}

export function getCreatorWorkoutCatalog(
  creatorId: string,
): CreatorWorkoutCatalog | undefined {
  return CREATOR_WORKOUT_CATALOG.find((creator) => creator.id === creatorId);
}

/** Prefer remote avatar_url; fall back to bundled team photos. */
function stableSpotlightAvatar(
  creator: CreatorWorkoutCatalog,
): ImageSourcePropType {
  return resolveCreatorAvatar({
    handle: creator.handle,
    id: creator.id,
    avatarUrl: creator.avatarUrl,
  });
}

export function pickSpotlightCreators(
  catalog: readonly CreatorWorkoutCatalog[],
  options?: { limit?: number },
): Array<{ id: string; source: ImageSourcePropType }> {
  const limit = options?.limit ?? 3;
  const source = catalog.length > 0 ? catalog : CREATOR_WORKOUT_CATALOG;
  return source.slice(0, limit).map((creator) => ({
    id: creator.id,
    source: stableSpotlightAvatar(creator),
  }));
}

export function coachSpecialtyLabel(specialty?: string): string {
  const trimmed = specialty?.trim();
  return trimmed && trimmed !== "Coach" ? trimmed : "Coach";
}

export function coachWorkoutsMeta(count: number): string {
  if (count <= 0) return "Programs coming soon";
  return `${count} ${count === 1 ? "workout" : "workouts"}`;
}

export function formatCreatorHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return clean ? `@${clean}` : "@creator";
}

export function coachTaglinePlaceholder(tagline?: string): string {
  return (
    tagline?.trim() || "Programs and coaching content coming soon."
  );
}

export function coachBioPlaceholder(bio?: string): string {
  return (
    bio?.trim() ||
    "This coach is setting up their profile. Check back soon for bio and program details."
  );
}

const MUSCLE_GROUP_LABELS: Record<string, string> = {
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  arms: "Arms",
  legs: "Legs",
  core: "Core",
  glutes: "Glutes",
  fullbody: "Full body",
};

function formatMuscleGroup(group: string): string {
  return (
    MUSCLE_GROUP_LABELS[group.toLowerCase()] ??
    group.charAt(0).toUpperCase() + group.slice(1)
  );
}

export function getCreatorStats(creator: CreatorWorkoutCatalog): CreatorStats {
  const muscles = new Set<string>();
  let exerciseCount = 0;
  for (const workout of creator.workouts) {
    exerciseCount += countExercisesInPlan(workout.plan);
    for (const group of workout.plan.muscle_groups ?? []) {
      muscles.add(formatMuscleGroup(group));
    }
  }
  return {
    workoutCount: creator.workouts.length,
    exerciseCount,
    muscleGroups: Array.from(muscles),
  };
}

type SocialPlatform = "instagram" | "tiktok" | "youtube" | "website";

type SocialLinksRecord =
  | CoachSocialLinks
  | Partial<Record<string, string | null | undefined>>;

function readSocialUrl(
  links: SocialLinksRecord | null | undefined,
  platform: SocialPlatform,
): string | null {
  if (!links) {
    return null;
  }
  const keyed = links as Partial<Record<string, string | null | undefined>>;
  const urlKey = `${platform}_url`;
  const val = keyed[urlKey] ?? keyed[platform];
  if (typeof val === "string" && val.trim()) {
    return val.trim();
  }
  return null;
}

function socialUrlFromProfileUrls(
  urls: readonly string[],
  platform: "instagram" | "tiktok",
): string | null {
  const needle = platform === "instagram" ? "instagram.com" : "tiktok.com";
  for (const url of urls) {
    if (url.toLowerCase().includes(needle)) {
      return url;
    }
  }
  return null;
}

function collectExplicitSocialUrls(
  sources: Array<SocialLinksRecord | null | undefined>,
): string[] {
  const urls: string[] = [];
  for (const platform of ["tiktok", "instagram", "youtube", "website"] as const) {
    for (const source of sources) {
      const url = readSocialUrl(source, platform);
      if (url) {
        urls.push(url);
        break;
      }
    }
  }
  return urls;
}

export function getCreatorSocialLinks(
  creator: CreatorWorkoutCatalog,
): CreatorSocialLinks {
  const pubLinks = creator.publicProfile?.social_links;
  const instagram =
    readSocialUrl(pubLinks, "instagram") ??
    socialUrlFromProfileUrls(creator.profileUrls, "instagram");
  const tiktok =
    readSocialUrl(pubLinks, "tiktok") ??
    socialUrlFromProfileUrls(creator.profileUrls, "tiktok");

  return { tiktok, instagram };
}

export async function openCreatorProfileUrl(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    // Swallow: the link simply won't open if no handler is available.
  }
}

// Where the web storefront + Stripe checkout live. Selling happens on the web;
// the app is the "sell vibes" surface that hands off to it.
const WEB_BASE_URL = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(
  /\/+$/,
  "",
);

/** Full-page web checkout for a coach: fitfo.app/<handle>/checkout. */
export function coachCheckoutUrl(handle: string | null | undefined): string | null {
  const clean = (handle ?? "").replace(/^@/, "").trim();
  return clean ? `${WEB_BASE_URL}/${clean}/checkout` : null;
}

function absolutizePublicAssetUrl(url: string | null | undefined): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${WEB_BASE_URL}${path}`;
}

const KNOWN_DUO_TEAM_PHOTOS = {
  jacob: `${WEB_BASE_URL}/assets/team/jacob1.jpeg`,
  nuno: `${WEB_BASE_URL}/assets/team/nuno1.jpeg`,
} as const;

function isJacobNunoCommunityName(name: string | null | undefined): boolean {
  const lower = (name ?? "").toLowerCase();
  return lower.includes("nuno") && lower.includes("jacob");
}

export { isJacobNunoCommunityName };

export const FITFO_BRAND_ACCENT = "#FF6F22";

function isJacobNunoBrandedCreator(
  creator: Pick<
    CreatorWorkoutCatalog,
    "communityName" | "name" | "handle" | "duoAvatarUrls"
  >,
): boolean {
  if (getCreatorCommunityDisplayName(creator) === "Jacob & Nuno") {
    return true;
  }
  if ((creator.duoAvatarUrls?.length ?? 0) >= 2) {
    return true;
  }
  const blob = [creator.communityName, creator.name, creator.handle]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return (
    blob.includes("jacob") ||
    blob.includes("jacoboestreicher") ||
    blob.includes("nuno") ||
    blob.includes("nunoliftz")
  );
}

/** Jacob & Nuno share FitFo orange; solo coaches keep their own accent. */
export function resolveCreatorAccent(
  creator: Pick<
    CreatorWorkoutCatalog,
    "accent" | "communityName" | "name" | "handle" | "duoAvatarUrls"
  >,
): string {
  if (isJacobNunoBrandedCreator(creator)) {
    return FITFO_BRAND_ACCENT;
  }
  return creator.accent ?? FITFO_BRAND_ACCENT;
}

function withResolvedAccent(catalog: CreatorWorkoutCatalog): CreatorWorkoutCatalog {
  return {
    ...catalog,
    accent: resolveCreatorAccent(catalog),
  };
}

export function getCreatorCommunityDisplayName(
  creator: Pick<CreatorWorkoutCatalog, "communityName" | "name" | "handle">,
): string {
  return formatCoachingCommunityName({
    communityName: creator.communityName,
    brandName: creator.name,
    coachName: creator.name,
    handle: creator.handle,
  });
}

export function isDuoCommunityCreator(
  creator: Pick<
    CreatorWorkoutCatalog,
    "duoAvatarUrls" | "communityName" | "name" | "handle"
  >,
): boolean {
  if ((creator.duoAvatarUrls?.length ?? 0) >= 2) {
    return true;
  }
  return isJacobNunoCommunityName(getCreatorCommunityDisplayName(creator));
}

/** Web checkout / presale handoff — duo communities may use a shared slug. */
export function coachCheckoutUrlForCreator(
  creator: Pick<
    CreatorWorkoutCatalog,
    "handle" | "communityName" | "name" | "duoAvatarUrls"
  >,
): string | null {
  if (
    isDuoCommunityCreator(creator) &&
    isJacobNunoCommunityName(getCreatorCommunityDisplayName(creator))
  ) {
    return `${WEB_BASE_URL}/coaching/jacob-and-nuno`;
  }
  return coachCheckoutUrl(creator.handle);
}

/** Ensure discover cards get two headshots for duo communities. */
export function resolveDuoAvatarUrls(args: {
  apiUrls?: string[] | null;
  communityName?: string | null;
  avatarUrl?: string | null;
  handle?: string | null;
}): string[] | null {
  const urls = (args.apiUrls ?? [])
    .map((url) => absolutizePublicAssetUrl(url))
    .filter(Boolean);

  if (isJacobNunoCommunityName(args.communityName)) {
    const handleKey = (args.handle ?? "").replace(/^@/, "").toLowerCase();
    const primary = absolutizePublicAssetUrl(args.avatarUrl);
    const nunoUrl =
      urls.find((url) => /nuno/i.test(url)) ||
      (handleKey.includes("nuno") ? primary : "") ||
      KNOWN_DUO_TEAM_PHOTOS.nuno;
    const jacobUrl =
      urls.find((url) => /jacob/i.test(url)) ||
      (handleKey.includes("jacob") ? primary : "") ||
      KNOWN_DUO_TEAM_PHOTOS.jacob;
    if (nunoUrl && jacobUrl) {
      return [nunoUrl, jacobUrl];
    }
  }

  if (urls.length >= 2) {
    return urls.slice(0, 2);
  }

  const primary = absolutizePublicAssetUrl(args.avatarUrl);
  if (primary && urls.length === 1 && primary !== urls[0]) {
    return [primary, urls[0]];
  }

  return null;
}

// ─── DB-backed catalog ──────────────────────────────────────────────────────
// Maps the public /creator-workouts API response into the same
// CreatorWorkoutCatalog shape the screens already consume, so the UI is
// unchanged. Display-only fields the DB doesn't have (accent, tagline, bio)
// are left undefined; the screens already treat them as optional.

const SPECIALTY_BY_GOAL: Record<string, string> = {
  hypertrophy: "Hypertrophy",
  strength: "Strength",
  fat_loss: "Fat loss",
  endurance: "Endurance",
  mobility: "Mobility",
  mindset: "Mindset",
  recovery: "Recovery",
};

const COACH_TYPE_LABELS: Record<string, string> = {
  hypertrophy: "Hypertrophy",
  strength: "Strength",
  athletic: "Athletic",
  hybrid: "Hybrid",
  bodybuilding: "Bodybuilding",
  powerlifting: "Powerlifting",
  calisthenics: "Calisthenics",
  fat_loss: "Fat loss",
  mobility: "Mobility",
  general_fitness: "General fitness",
  mindset: "Mindset",
  recovery: "Recovery",
};

function titleCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "";
}

function formatCoachType(type: string | null | undefined): string {
  if (!type) return "";
  return COACH_TYPE_LABELS[type] ?? titleCase(type.replaceAll("_", " "));
}

function deriveSpecialty(workouts: CreatorWorkoutApiCreator["workouts"]): string {
  const tally = new Map<string, number>();
  for (const workout of workouts) {
    for (const goal of workout.goals ?? []) {
      tally.set(goal, (tally.get(goal) ?? 0) + 1);
    }
  }
  let top: string | null = null;
  let topCount = 0;
  for (const [goal, count] of tally) {
    if (count > topCount) {
      top = goal;
      topCount = count;
    }
  }
  return (top && SPECIALTY_BY_GOAL[top]) || "Coach";
}

function deriveDescription(
  workout: CreatorWorkoutApiCreator["workouts"][number],
): string {
  const parts: string[] = [];
  if (workout.workout_type) parts.push(titleCase(workout.workout_type));
  const muscles = (workout.muscle_groups ?? []).map(formatMuscleGroup);
  if (muscles.length) parts.push(muscles.slice(0, 3).join(", "));
  return parts.join(" · ") || "Creator workout";
}

function defaultProfileUrlsForHandle(handle: string | null | undefined): string[] {
  if (!handle?.trim()) {
    return [];
  }

  const clean = handle.replace(/^@/, "").trim();
  return [
    `https://www.tiktok.com/@${clean}`,
    `https://www.instagram.com/${clean}`,
  ];
}

function dedupeProfileUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const url of urls) {
    const trimmed = url.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    deduped.push(trimmed);
  }

  return deduped;
}

function buildProfileUrls(creator: CreatorWorkoutApiCreator): string[] {
  const bundled = bundledCatalogMatch(creator.handle, creator.id);
  const urls = collectExplicitSocialUrls([creator.social_links]);

  if (bundled?.profileUrls?.length) {
    urls.push(...bundled.profileUrls);
  }

  if (urls.length === 0) {
    urls.push(...defaultProfileUrlsForHandle(creator.handle));
  }

  return dedupeProfileUrls(urls);
}

export function buildCreatorWorkoutCatalogFromApi(
  creators: CreatorWorkoutApiCreator[],
): CreatorWorkoutCatalog[] {
  return creators
    .map((creator) => {
      const entries: CreatorWorkoutCatalogEntry[] = creator.workouts
        .filter((workout) => Array.isArray(workout.plan?.blocks))
        .map((workout) => ({
          id: workout.id,
          title: workout.title || "Untitled workout",
          description: deriveDescription(workout),
          plan: workout.plan as WorkoutPlan,
          sourceUrl: workout.source_url,
          thumbnailUrl: workout.thumbnail_url,
        }));

      const firstThumb = entries.find((entry) => entry.thumbnailUrl)?.thumbnailUrl;
      const bundled = bundledCatalogMatch(creator.handle, creator.id);
      const avatar = resolveCreatorAvatar({
        handle: creator.handle,
        id: creator.id,
        avatarUrl: creator.avatar_url,
        thumbnailUrl: firstThumb,
      });

      const name =
        creator.display_name ||
        bundled?.name ||
        creator.handle ||
        "Creator";

      return withResolvedAccent({
        id: creator.id,
        name,
        specialty:
          formatCoachType(creator.coach_type) ||
          deriveSpecialty(creator.workouts) ||
          bundled?.specialty ||
          "Coach",
        handle: (creator.handle || bundled?.handle || "").replace(/^@/, ""),
        avatar,
        avatarUrl: creator.avatar_url,
        profileUrls: buildProfileUrls(creator),
        accent: creator.accent_color ?? bundled?.accent,
        tagline: creator.tagline ?? bundled?.tagline,
        bio: creator.bio ?? bundled?.bio,
        communityName: name,
        featured: creator.featured ?? false,
        sortOrder: creator.sort_order ?? 999,
        workouts: entries,
      } satisfies CreatorWorkoutCatalog);
    });
}

function normalizeCreatorHandle(handle: string | null | undefined): string {
  return (handle ?? "").replace(/^@/, "").trim().toLowerCase();
}

/**
 * Builds the Discover coach catalog from the coaching admin roster
 * (`/coaching/coaches`), which is the single source of truth for who appears
 * as a coach in the app. The creators library is used only to overlay programs
 * and profile assets onto coaches that already exist in the admin roster
 * (matched by handle). Creator-library rows that have no matching coaching
 * coach are intentionally excluded, so removing a coach in the admin dashboard
 * removes them from the app.
 */
export function mergeCoachingAndCreatorCatalogs(
  coachingCoaches: CoachingCoachApi[],
  creatorRows: CreatorWorkoutApiCreator[],
): CreatorWorkoutCatalog[] {
  const libraryByHandle = new Map<string, CreatorWorkoutCatalog>();
  for (const row of creatorRows) {
    const handle = normalizeCreatorHandle(row.handle);
    if (!handle) continue;
    libraryByHandle.set(handle, buildCreatorWorkoutCatalogFromApi([row])[0]!);
  }

  const merged: CreatorWorkoutCatalog[] = [];

  for (const coach of coachingCoaches) {
    const base = buildCatalogFromCoachingCoaches([coach])[0]!;
    const handle = normalizeCreatorHandle(base.handle);
    const library = libraryByHandle.get(handle);
    if (library) {
      const avatarUrl = base.avatarUrl ?? library.avatarUrl ?? null;
      merged.push(
        withResolvedAccent({
          ...base,
          workouts: library.workouts,
          accent: library.accent ?? base.accent,
          avatar: avatarUrl
            ? resolveCreatorAvatarOrNull({
                handle,
                id: base.id,
                avatarUrl,
                preferRemote: true,
                allowBundledFallback: false,
              }) ?? base.avatar
            : base.avatar,
          avatarUrl,
          tagline: base.tagline ?? library.tagline,
          bio: base.bio ?? library.bio,
          specialty: base.specialty || library.specialty,
          featured: library.featured ?? false,
          sortOrder: library.sortOrder ?? 999,
          duoAvatarUrls:
            resolveDuoAvatarUrls({
              apiUrls: base.duoAvatarUrls ?? library.duoAvatarUrls,
              communityName:
                base.communityName ?? library.communityName ?? base.name,
              avatarUrl,
              handle,
            }) ?? base.duoAvatarUrls,
        }),
      );
      continue;
    }
    merged.push(withResolvedAccent({ ...base, featured: false, sortOrder: 999 }));
  }

  return merged;
}

function normalizeCoachName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function coachNamesMatch(
  hubName: string,
  entry: CreatorWorkoutCatalog,
): boolean {
  if (!hubName) return false;
  const candidates = [
    normalizeCoachName(entry.name),
    normalizeCoachName(entry.communityName),
  ].filter(Boolean);
  return candidates.some(
    (candidate) =>
      candidate === hubName ||
      candidate.startsWith(hubName) ||
      hubName.startsWith(candidate),
  );
}

/**
 * Resolve a hub entitlement coach to a discover/catalog profile. Hub coaches
 * may be absent from the public roster (or use a different id) — fall back to
 * hub card data so "Your coach" always opens a profile.
 */
export function resolveCoachProfileFromHub(
  coach: CoachingHubCoach,
  catalog: readonly CreatorWorkoutCatalog[],
): CreatorWorkoutCatalog {
  const byId = catalog.find((entry) => entry.id === coach.id);
  if (byId) return byId;

  const hubHandle = normalizeCreatorHandle(coach.handle);
  if (hubHandle) {
    const byHandle = catalog.find(
      (entry) => normalizeCreatorHandle(entry.handle) === hubHandle,
    );
    if (byHandle) return byHandle;
  }

  const hubName = normalizeCoachName(coach.name);
  if (hubName) {
    const byName = catalog.find((entry) => coachNamesMatch(hubName, entry));
    if (byName) return byName;
  }

  const handle = hubHandle || "coach";
  const name = coach.name?.trim() || "Your coach";
  const avatarUrl = coach.avatarUrl?.trim() || null;
  const communityName = formatCoachingCommunityName({
    coachName: name,
    handle,
  });
  return withResolvedAccent({
    id: coach.id,
    name,
    specialty: "Coaching",
    handle,
    avatar:
      resolveCreatorAvatarOrNull({
        handle,
        id: coach.id,
        avatarUrl,
        preferRemote: true,
        allowBundledFallback: true,
      }) ?? DEFAULT_CREATOR_AVATAR,
    avatarUrl,
    profileUrls: [],
    communityName,
    duoAvatarUrls: resolveDuoAvatarUrls({
      apiUrls: null,
      communityName,
      avatarUrl,
      handle,
    }),
    workouts: [],
  });
}

/**
 * Maps the public Coaching-admin coaches (`/coaching/coaches`) into the same
 * CreatorWorkoutCatalog shape the Discover screen consumes. These are real
 * coaches an operator created in the admin — no bundled/hardcoded fallback.
 * Programs are empty until a coach publishes one, which the UI renders as
 * "Programs coming soon".
 */
export function buildCatalogFromCoachingCoaches(
  coaches: CoachingCoachApi[],
): CreatorWorkoutCatalog[] {
  return coaches
    .filter((coach) => {
      const handle = (coach.handle ?? "").replace(/^@/, "").toLowerCase();
      // Platform FitFo Pro nutrition owner — not a discoverable coach.
      return handle !== "fitfo-pro";
    })
    .map((coach) => {
    const handle = (coach.handle ?? "").replace(/^@/, "");
    const pub = coach.public_profile as CoachPublicProfileJson | null | undefined;
    const avatarUrl =
      coach.avatar_url?.trim() ||
      pub?.profile_photo_url?.trim() ||
      null;
    const urls = collectExplicitSocialUrls([
      pub?.social_links,
      coach.social_links,
    ]);

    const communityName =
        coach.community_name?.trim() ||
        coach.brand_name?.trim() ||
        coach.name?.trim() ||
        handle ||
        "Community";

    return withResolvedAccent({
      id: coach.id,
      name: coach.brand_name || coach.name || handle || "Coach",
      specialty: coach.specialty || "Coaching",
      handle,
      avatar: resolveCreatorAvatarOrNull({
        handle,
        id: coach.id,
        avatarUrl,
        preferRemote: true,
        allowBundledFallback: false,
      }) ?? DEFAULT_CREATOR_AVATAR,
      avatarUrl,
      profileUrls: dedupeProfileUrls(urls),
      tagline: coach.tagline ?? undefined,
      bio: coach.bio ?? undefined,
      publicProfile: (coach.public_profile as CoachPublicProfileJson | null) ?? null,
      notBestFor: coach.not_best_for ?? [],
      coachingPriceCents: coach.coaching_price_cents ?? null,
      pricingModel: coach.pricing_model ?? null,
      offerIncludes: coach.offer_includes ?? [],
      memberCount: coach.member_count ?? null,
      memberAvatarUrls: coach.member_avatar_urls ?? null,
      communityName,
      duoAvatarUrls: resolveDuoAvatarUrls({
        apiUrls: coach.duo_avatar_urls,
        communityName,
        avatarUrl,
        handle,
      }),
      workouts: [],
    } satisfies CreatorWorkoutCatalog);
  });
}

export function createCreatorWorkoutPreview(
  creator: CreatorWorkoutCatalog,
  workout: CreatorWorkoutCatalogEntry,
): SavedRoutinePreview {
  const meta = metaForPlan(workout.plan);
  return {
    id: `creator:${creator.id}:${workout.id}`,
    title: workout.title,
    description: workout.description,
    metaLeft: meta.metaLeft,
    metaRight: meta.metaRight,
    badgeLabel: creator.name,
    workoutPlan: workout.plan,
    sourceUrl: workout.sourceUrl ?? null,
    thumbnailUrl: workout.thumbnailUrl ?? null,
  };
}
