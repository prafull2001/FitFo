import type { Ionicons } from "@expo/vector-icons";

export type UpgradePromptKey =
  | "generic"
  | "import_limit"
  | "save_limit"
  | "schedule_limit"
  | "program_generation"
  | "recovery"
  | "recovery_tips"
  | "coach"
  | "ai_coach"
  | "history"
  | "full_program"
  | "sample_workout"
  | "voice_workout"
  | "document_workout"
  | "exercise_limit"
  | "custom_exercise"
  | "machine_scan"
  | "calendar_sync"
  | "workout_share"
  | "warmup_calculator"
  | "plate_calculator"
  | "workout_score"
  | "body_progress"
  | "friend_challenges"
  | "friend_limit"
  | "workout_together"
  | "nutrition";

export type ProFeatureId =
  | "imports"
  | "structure"
  | "coach"
  | "programs"
  | "progress"
  | "library"
  | "nutrition";

type IoniconName = keyof typeof Ionicons.glyphMap;

export interface ProFeatureCard {
  id: ProFeatureId;
  icon: IoniconName;
  title: string;
  description: string;
}

export interface FreeVsProRow {
  label: string;
  free: string;
  pro: string;
}

export interface ProPitch {
  title: string;
  subtitle: string;
  /** Shown as a highlighted callout when the user hit a specific gate. */
  highlightTitle?: string;
  highlightBody?: string;
  /** Feature cards to emphasize first (others follow in default order). */
  spotlightIds?: ProFeatureId[];
}

export const PRO_FEATURE_CARDS: readonly ProFeatureCard[] = [
  {
    id: "imports",
    icon: "logo-tiktok",
    title: "Unlimited imports",
    description: "Paste TikTok or Instagram links and get a real workout in seconds.",
  },
  {
    id: "structure",
    icon: "barbell-outline",
    title: "Structured sessions",
    description: "Sets, reps, rest, and logging. Not a folder of saved clips.",
  },
  {
    id: "coach",
    icon: "chatbubbles-outline",
    title: "AI coach in every workout",
    description: "Form cues, swaps, and set advice while you train.",
  },
  {
    id: "programs",
    icon: "calendar-outline",
    title: "Full programs on your calendar",
    description: "Schedule multi-week plans and follow them day by day.",
  },
  {
    id: "progress",
    icon: "trending-up-outline",
    title: "Complete progress history",
    description: "Strength charts, PRs, volume trends, and every past session.",
  },
  {
    id: "library",
    icon: "folder-open-outline",
    title: "Unlimited saved library",
    description: "Keep every import, custom workout, and coach plan in one place.",
  },
  {
    id: "nutrition",
    icon: "nutrition-outline",
    title: "Nutrition tracking",
    description:
      "Log meals, hit macros, and track fuel the same way coached athletes do in FitFo.",
  },
] as const;

export const FREE_VS_PRO_ROWS: readonly FreeVsProRow[] = [
  { label: "Video imports", free: "1 try", pro: "Unlimited" },
  { label: "AI coach", free: "Limited", pro: "Unlimited" },
  { label: "Recovery", free: "None", pro: "Recovery map" },
  { label: "Logs", free: "None", pro: "History + charts" },
  { label: "Nutrition tracking", free: "—", pro: "Meals + macros" },
  { label: "Coach programs", free: "1 week", pro: "All weeks" },
  { label: "Scheduling", free: "1 plan", pro: "Full calendar" },
  { label: "Calendar sync", free: "—", pro: "Phone calendar" },
  { label: "Saved library", free: "5 workouts", pro: "Unlimited" },
  { label: "Exercises per workout", free: "15", pro: "Unlimited" },
  { label: "Custom exercises", free: "4", pro: "Unlimited" },
] as const;

const PRO_PITCHES: Record<UpgradePromptKey, ProPitch> = {
  generic: {
    title: "Train with the full Fitfo toolkit",
    subtitle:
      "Free Fitfo covers logging and communities. Pro is for athletes who import, program, and track progress seriously.",
  },
  import_limit: {
    title: "Keep importing workouts",
    subtitle:
      "You've used your free import. Pro unlocks unlimited TikTok and Instagram imports.",
    highlightTitle: "Unlimited imports",
    highlightBody:
      "Drop any link and Fitfo builds the sets, reps, and rest so you can start training immediately.",
    spotlightIds: ["imports", "structure"],
  },
  save_limit: {
    title: "Build your workout library",
    subtitle:
      "Saving workouts is a Pro feature. Upgrade to keep unlimited stored workouts.",
    highlightTitle: "Unlimited library",
    highlightBody:
      "Save imports, custom workouts, and coach plans without deleting old favorites.",
    spotlightIds: ["library", "imports"],
  },
  schedule_limit: {
    title: "Plan your whole training week",
    subtitle:
      "Free covers one active plan. Pro unlocks your full calendar and multiple programs.",
    highlightTitle: "Full calendar",
    highlightBody:
      "Stack coach programs, imports, and custom splits. Know exactly what's on every day.",
    spotlightIds: ["programs", "library"],
  },
  program_generation: {
    title: "Generate complete programs",
    subtitle:
      "Turn your goals and equipment into multi-week training that adapts as you progress.",
    highlightTitle: "Custom programming",
    highlightBody:
      "Pro builds the split, schedules the sessions, and keeps the plan moving with you.",
    spotlightIds: ["programs", "progress"],
  },
  recovery: {
    title: "Track muscle recovery with Pro",
    subtitle:
      "See what's ready to train and what's still fatigued based on your logged sessions.",
    highlightTitle: "Train smarter",
    highlightBody:
      "Muscle-by-muscle recovery maps update as you log workouts so you know when to push and when to rest.",
    spotlightIds: ["progress", "structure"],
  },
  recovery_tips: {
    title: "Unlock personalized recovery tips",
    subtitle:
      "Get stretch, nutrition, sleep, and hydration guidance tailored to your goals, body, and workout history.",
    highlightTitle: "Recover like you train",
    highlightBody:
      "Pro blends your profile, fatigue map, and recent sessions into actionable recovery steps after every workout.",
    spotlightIds: ["progress", "structure"],
  },
  coach: {
    title: "Your coach knows everything about you",
    subtitle:
      "Pro unlocks unlimited coach chats with your history, goals, and workouts.",
    highlightTitle: "AI coach on demand",
    highlightBody:
      "Ask follow-ups, plan your next session, and get advice that actually knows your training log.",
    spotlightIds: ["coach", "structure"],
  },
  ai_coach: {
    title: "Keep your coach going",
    subtitle:
      "You've used your free AI coach messages. Pro gives unlimited in-workout coaching.",
    highlightTitle: "Coach in every session",
    highlightBody:
      "Ask for swaps, form cues, and what to hit next without stopping your workout.",
    spotlightIds: ["coach", "structure"],
  },
  history: {
    title: "See your full training story",
    subtitle:
      "Free shows recent sessions. Pro unlocks complete history, charts, and strength trends.",
    highlightTitle: "Progress that compounds",
    highlightBody:
      "Track PRs, volume, and consistency over months, not just your last few workouts.",
    spotlightIds: ["progress", "structure"],
  },
  full_program: {
    title: "Unlock the full program",
    subtitle:
      "Free includes a one-week preview. Pro opens every session in the plan.",
    highlightTitle: "Follow the whole plan",
    highlightBody:
      "Train every prescribed workout with scheduling, logging, and coach support built in.",
    spotlightIds: ["programs", "coach"],
  },
  sample_workout: {
    title: "Train every workout",
    subtitle:
      "You've tried your free sample session. Pro unlocks unlimited training every day.",
    highlightTitle: "No more one-and-done",
    highlightBody:
      "Import, schedule, and log as many sessions as you want. Pro removes the caps.",
    spotlightIds: ["structure", "imports"],
  },
  voice_workout: {
    title: "Build workouts by voice",
    subtitle:
      "Say exercises, sets, and reps out loud and Fitfo turns it into a structured session.",
    highlightTitle: "Hands-free workout creation",
    highlightBody:
      "Pro unlocks voice workouts when you're mid-session or building a custom plan.",
    spotlightIds: ["structure", "coach"],
  },
  document_workout: {
    title: "Import from notes and PDFs",
    subtitle:
      "Turn screenshots, photos, and PDF workout plans into structured sessions you can log.",
    highlightTitle: "Snap or upload your plan",
    highlightBody:
      "Pro reads up to 5 photos or PDFs and builds the exercises, sets, and reps for you.",
    spotlightIds: ["imports", "structure"],
  },
  exercise_limit: {
    title: "Add more exercises to this workout",
    subtitle:
      "Free Fitfo caps workouts at 15 exercises. Pro removes the limit so you can build full sessions.",
    highlightTitle: "Unlimited exercises",
    highlightBody:
      "Stack every movement you need — supersets, accessories, and finishers — without trimming your workout.",
    spotlightIds: ["structure", "library"],
  },
  custom_exercise: {
    title: "Unlock unlimited custom exercises",
    subtitle:
      "Free Fitfo includes 4 custom exercises. Pro removes the cap so you can save every gym-specific movement.",
    highlightTitle: "Your exercises, your way",
    highlightBody:
      "Name any movement, tag the muscles it hits, and reuse it across workouts — built for lifters whose gym doesn't match our catalog.",
    spotlightIds: ["structure", "library"],
  },
  machine_scan: {
    title: "Scan the machine",
    subtitle:
      "Snap a photo of the equipment you're on and Fitfo picks the exercise for you.",
    highlightTitle: "Point. Shoot. Log.",
    highlightBody:
      "Pro reads the machine or setup in your photo and matches it to the right exercise — no scrolling through the catalog mid-set.",
    spotlightIds: ["structure", "coach"],
  },
  calendar_sync: {
    title: "Sync workouts to your calendar",
    subtitle:
      "Pro automatically adds scheduled workouts to your phone's calendar app.",
    highlightTitle: "Never miss a session",
    highlightBody:
      "Every scheduled workout shows up alongside your other plans in Apple or Google Calendar.",
    spotlightIds: ["programs", "structure"],
  },
  workout_share: {
    title: "Unlock Pro share cards",
    subtitle:
      "Free includes one workout share card. Pro unlocks muscle maps, radar charts, and full customization.",
    highlightTitle: "Share like a pro",
    highlightBody:
      "Pick from multiple card styles, customize every stat, and post your best sessions to Stories.",
    spotlightIds: ["progress", "structure"],
  },
  warmup_calculator: {
    title: "Warm up smarter",
    subtitle:
      "Pro builds percentage-based warm-up sets from your working weight and inserts them in one tap.",
    highlightTitle: "Warm-up calculator",
    highlightBody:
      "Customize your ramp formula, get plate-friendly weights, and add warm-up sets to any lift.",
    spotlightIds: ["structure", "progress"],
  },
  plate_calculator: {
    title: "Load the bar faster",
    subtitle:
      "Pro shows plate math per side from your target total — or builds the total from what's on the bar.",
    highlightTitle: "Plate calculator",
    highlightBody:
      "Enter a working weight and get clean loading options. Swap between lb and kg with your settings.",
    spotlightIds: ["structure", "progress"],
  },
  workout_score: {
    title: "See your AI FitFo Score",
    subtitle:
      "Pro unlocks a personalized, AI-powered session score shaped by your goals, body profile, and training history.",
    highlightTitle: "AI FitFo Score",
    highlightBody:
      "Most solid sessions land in the high 70s–80s. Get a tap-to-explain breakdown after every workout.",
    spotlightIds: ["progress", "structure"],
  },
  body_progress: {
    title: "Track the metrics that matter",
    subtitle:
      "Pro unlocks weight and BMI trends with goals and periodic check-ins.",
    highlightTitle: "Body progress over time",
    highlightBody:
      "Set targets, see trends, and get a friendly check-in every 15 workouts.",
    spotlightIds: ["progress", "structure"],
  },
  friend_challenges: {
    title: "Unlimited challenges with Pro",
    subtitle:
      "Free includes 3 challenges you create and 5 you join. Pro unlocks unlimited — every feature (video proof, dashboards, chat) is included either way.",
    highlightTitle: "Compete and train with friends",
    highlightBody:
      "Race to goals, team up on shared lift or volume targets, and verify attempts with group-voted video proof.",
    spotlightIds: ["progress", "structure"],
  },
  friend_limit: {
    title: "Unlimited friends with Pro",
    subtitle:
      "Free includes up to 20 friends. Pro removes the cap so you can build your whole training crew.",
    highlightTitle: "Grow your crew",
    highlightBody:
      "Add everyone you train with, compare streaks, and take each other's workouts.",
    spotlightIds: ["progress", "structure"],
  },
  workout_together: {
    title: "Train live with friends",
    subtitle:
      "Workout Together is Pro-only. Up to 20 people can share live progress and chat during the same session.",
    highlightTitle: "Same workout, same time",
    highlightBody:
      "See exactly what set everyone is on, follow their pace, and keep a group chat open while you lift.",
    spotlightIds: ["progress", "structure"],
  },
  nutrition: {
    title: "Track nutrition with Pro",
    subtitle:
      "Log meals and macros with the same Fuel flow coached athletes use — targets, food search, and daily progress.",
    highlightTitle: "Nutrition tracking",
    highlightBody:
      "Hit protein and calorie goals, reuse saved meals, and see your day fill in as you eat.",
    spotlightIds: ["nutrition", "progress"],
  },
};

/** @deprecated Use getProPitch instead — kept for App.tsx UPGRADE_PROMPTS compat. */
export function getLegacyUpgradePrompt(
  key: UpgradePromptKey,
): { title: string; subtitle: string } {
  const pitch = getProPitch(key);
  return { title: pitch.title, subtitle: pitch.subtitle };
}

export function getProPitch(key: UpgradePromptKey = "generic"): ProPitch {
  return PRO_PITCHES[key] ?? PRO_PITCHES.generic;
}

export function orderFeatureCards(
  spotlightIds: ProFeatureId[] | undefined,
): ProFeatureCard[] {
  if (!spotlightIds?.length) {
    return [...PRO_FEATURE_CARDS];
  }
  const spotlight = new Set(spotlightIds);
  const prioritized = PRO_FEATURE_CARDS.filter((card) => spotlight.has(card.id));
  const rest = PRO_FEATURE_CARDS.filter((card) => !spotlight.has(card.id));
  return [...prioritized, ...rest];
}
