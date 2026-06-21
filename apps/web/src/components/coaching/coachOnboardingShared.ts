import type { PlatformLogoId } from "@/components/coaching/PlatformLogos";
import type {
  CoachOnboarding,
  CoachOnboardingUpdate,
} from "@/lib/coachingApi";

export const PLATFORMS: {
  value: "instagram" | "tiktok" | "youtube" | "other";
  label: string;
  logo: PlatformLogoId | "other";
}[] = [
  { value: "instagram", label: "Instagram", logo: "instagram" },
  { value: "tiktok", label: "TikTok", logo: "tiktok" },
  { value: "youtube", label: "YouTube", logo: "youtube" },
  { value: "other", label: "Somewhere else", logo: "other" },
];

export const PLATFORM_HANDLE_FIELDS: Record<
  (typeof PLATFORMS)[number]["value"],
  { label: string; placeholder: string; prefix?: string }
> = {
  instagram: { label: "Instagram handle", placeholder: "yourname", prefix: "@" },
  tiktok: { label: "TikTok handle", placeholder: "yourname", prefix: "@" },
  youtube: { label: "YouTube channel", placeholder: "yourchannel", prefix: "@" },
  other: { label: "Other platform", placeholder: "Substack, newsletter, link…" },
};

export type PlatformValue = (typeof PLATFORMS)[number]["value"];

const PLATFORM_VALUES: PlatformValue[] = ["instagram", "tiktok", "youtube", "other"];

function isPlatformValue(value: string): value is PlatformValue {
  return PLATFORM_VALUES.includes(value as PlatformValue);
}

export function buildAudiencePayload(
  selectedPlatforms: PlatformValue[],
  platformHandles: Partial<Record<PlatformValue, string>>,
  audienceSize: string,
  audienceAsks: string,
) {
  const handles = Object.fromEntries(
    selectedPlatforms
      .map((platform) => [
        platform,
        (platformHandles[platform] || "").trim().replace(/^@/, ""),
      ])
      .filter((entry): entry is [string, string] => Boolean(entry[1])),
  );

  return {
    primary_platform: selectedPlatforms[0] || undefined,
    other_platforms: selectedPlatforms.length ? selectedPlatforms : undefined,
    audience_size: audienceSize || undefined,
    audience_asks: audienceAsks.trim() || undefined,
    raw: Object.keys(handles).length ? { platform_handles: handles } : undefined,
  };
}

export const AUDIENCE_SIZES = ["Under 1k", "1k–10k", "10k–50k", "50k–250k", "250k+"] as const;

export const SPECIALTIES = [
  "Hypertrophy",
  "Fat loss",
  "Strength",
  "Women's training",
  "Powerlifting",
  "Calisthenics",
  "Athletic performance",
  "Bodybuilding",
  "Mobility",
  "General fitness",
] as const;

export const EXPERIENCE = [
  { value: "new", label: "Just starting out" },
  { value: "building", label: "Building it up" },
  { value: "established", label: "Established" },
  { value: "expert", label: "Full-time coach" },
] as const;

export const GOALS = [
  { value: "muscle", label: "Build muscle", short: "Muscle Builder" },
  { value: "fat_loss", label: "Lose fat", short: "Fat Loss Plan" },
  { value: "strength", label: "Get stronger", short: "Strength Program" },
  { value: "general", label: "General fitness", short: "Training Plan" },
] as const;

export const LEVELS = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
] as const;

export const STEP_LABELS = ["Brand", "Audience", "Niche", "Offer", "Launch"] as const;
export const TOTAL_STEPS = STEP_LABELS.length;

export type CoachOnboardingFormState = {
  selectedPlatforms: PlatformValue[];
  platformHandles: Partial<Record<PlatformValue, string>>;
  audienceSize: string;
  audienceAsks: string;
  specialties: string[];
  experience: string;
  whoYouHelp: string;
  coachingStyle: string;
  goal: string;
  level: string;
  lengthWeeks: number;
  daysPerWeek: number;
  isPaid: boolean;
  priceDollars: string;
};

export const DEFAULT_ONBOARDING_FORM: CoachOnboardingFormState = {
  selectedPlatforms: [],
  platformHandles: {},
  audienceSize: "",
  audienceAsks: "",
  specialties: [],
  experience: "",
  whoYouHelp: "",
  coachingStyle: "",
  goal: "muscle",
  level: "beginner",
  lengthWeeks: 8,
  daysPerWeek: 3,
  isPaid: true,
  priceDollars: "29",
};

function formatPriceDollars(cents: number | null | undefined): string {
  if (cents == null) return "29";
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

export function hydrateOnboardingForm(
  onboarding: CoachOnboarding | null,
): CoachOnboardingFormState {
  if (!onboarding) return { ...DEFAULT_ONBOARDING_FORM };

  const rawPlatforms = onboarding.other_platforms?.length
    ? onboarding.other_platforms
    : onboarding.primary_platform
      ? [onboarding.primary_platform]
      : [];
  const selectedPlatforms = rawPlatforms.filter(isPlatformValue);

  const platformHandles: Partial<Record<PlatformValue, string>> = {};
  const rawHandles = onboarding.raw?.platform_handles;
  if (rawHandles && typeof rawHandles === "object" && !Array.isArray(rawHandles)) {
    for (const [platform, handle] of Object.entries(rawHandles as Record<string, string>)) {
      if (isPlatformValue(platform) && handle?.trim()) {
        platformHandles[platform] = handle.trim().replace(/^@/, "");
      }
    }
  }

  const isPaid = onboarding.offer_is_paid !== false;

  return {
    selectedPlatforms,
    platformHandles,
    audienceSize: onboarding.audience_size || "",
    audienceAsks: onboarding.audience_asks || "",
    specialties: onboarding.specialties ?? [],
    experience: onboarding.experience_level || "",
    whoYouHelp: onboarding.who_you_help || "",
    coachingStyle: onboarding.coaching_style || "",
    goal: onboarding.offer_goal || "muscle",
    level: onboarding.offer_level || "beginner",
    lengthWeeks: onboarding.offer_length_weeks ?? 8,
    daysPerWeek: onboarding.offer_days_per_week ?? 3,
    isPaid,
    priceDollars: isPaid ? formatPriceDollars(onboarding.offer_price_cents) : "29",
  };
}

export function previewProgramName(form: CoachOnboardingFormState): string {
  const goal = GOALS.find((item) => item.value === form.goal) ?? GOALS[0];
  return `${form.lengthWeeks}-Week ${goal.short}`;
}

export function buildOnboardingSavePayload(
  form: CoachOnboardingFormState,
): CoachOnboardingUpdate {
  const audience = buildAudiencePayload(
    form.selectedPlatforms,
    form.platformHandles,
    form.audienceSize,
    form.audienceAsks,
  );

  return {
    ...audience,
    specialties: form.specialties.length ? form.specialties : undefined,
    experience_level: form.experience || undefined,
    who_you_help: form.whoYouHelp.trim() || undefined,
    coaching_style: form.coachingStyle.trim() || undefined,
    offer_goal: form.goal,
    offer_level: form.level,
    offer_length_weeks: form.lengthWeeks,
    offer_days_per_week: form.daysPerWeek,
    offer_is_paid: form.isPaid,
    offer_price_cents: form.isPaid
      ? Math.round(parseFloat(form.priceDollars || "0") * 100)
      : 0,
  };
}
