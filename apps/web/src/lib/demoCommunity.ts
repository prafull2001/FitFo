/**
 * Seed content for the community tier surfaces of /demo: chat channels, the
 * running challenge + giveaway, content prompts, and the member history feed.
 *
 * Everything here is synthetic fixture data. The demo appends messages in
 * component state only. Nothing on this surface writes anywhere.
 */

export type DemoChatMessage = {
  id: string;
  author: string;
  /** "coach" gets the branded avatar + label; "you" right-aligns the bubble. */
  role: "coach" | "member" | "you";
  time: string;
  text: string;
  attachment?: "video" | "photo";
  reactions?: { emoji: string; count: number }[];
};

export type DemoChannelKey = "wins" | "community" | "form";

export const DEMO_CHANNELS: {
  key: DemoChannelKey;
  label: string;
  hint: string;
}[] = [
  { key: "wins", label: "Wins", hint: "PRs, drops, transformations" },
  { key: "community", label: "Community", hint: "The main room" },
  { key: "form", label: "Form checks", hint: "Post a lift, get coached" },
];

export const DEMO_MESSAGES: Record<DemoChannelKey, DemoChatMessage[]> = {
  wins: [
    {
      id: "w1",
      author: "Maya T.",
      role: "member",
      time: "7:42 AM",
      text: "Down 6 lbs this month. Same jeans from March finally fit again.",
      attachment: "photo",
      reactions: [
        { emoji: "🔥", count: 14 },
        { emoji: "💪", count: 8 },
      ],
    },
    {
      id: "w2",
      author: "Jacob",
      role: "coach",
      time: "7:58 AM",
      text: "Huge, Maya. That's 4 straight weeks of green check-ins doing the work.",
      reactions: [{ emoji: "🧡", count: 6 }],
    },
    {
      id: "w3",
      author: "Danny R.",
      role: "member",
      time: "9:15 AM",
      text: "First unassisted chin-up ever this morning. Been chasing it since week 1.",
      reactions: [{ emoji: "🔥", count: 11 }],
    },
    {
      id: "w4",
      author: "Priya S.",
      role: "member",
      time: "11:03 AM",
      text: "Squat PR 185x3. Challenge week 3 done ✅",
      attachment: "video",
      reactions: [{ emoji: "🎉", count: 9 }],
    },
  ],
  community: [
    {
      id: "c1",
      author: "Nuno",
      role: "coach",
      time: "6:30 AM",
      text: "New lecture went up: cutting without wrecking your training. Post questions here and we will cover them in the next one.",
      reactions: [{ emoji: "👍", count: 18 }],
    },
    {
      id: "c2",
      author: "Sam K.",
      role: "member",
      time: "8:12 AM",
      text: "Anyone else meal prepping Sundays? Looking for 2 more high-protein lunches that reheat well.",
    },
    {
      id: "c3",
      author: "Lena M.",
      role: "member",
      time: "8:31 AM",
      text: "Turkey chili and the sesame chicken bowls from the meal library. Both survive the office microwave.",
      reactions: [{ emoji: "🙌", count: 5 }],
    },
    {
      id: "c4",
      author: "Jacob",
      role: "coach",
      time: "12:05 PM",
      text: "Reminder: July challenge recaps are due Sunday night. Post yours in Wins so it counts.",
    },
  ],
  form: [
    {
      id: "f1",
      author: "Chris B.",
      role: "member",
      time: "Yesterday",
      text: "RDL top set. Felt my lower back on the last two reps. Is my hinge breaking down?",
      attachment: "video",
    },
    {
      id: "f2",
      author: "Jacob",
      role: "coach",
      time: "Yesterday",
      text: "Good news: the hinge is fine. You're rushing the eccentric. Push the hips back sooner, 2-second lower, and keep the bar dragging the thighs.",
      reactions: [{ emoji: "🙏", count: 3 }],
    },
    {
      id: "f3",
      author: "Priya S.",
      role: "member",
      time: "10:20 AM",
      text: "Squat depth check from this morning's session ⬇️",
      attachment: "video",
    },
    {
      id: "f4",
      author: "Nuno",
      role: "coach",
      time: "10:44 AM",
      text: "Depth is there. Brace before you unrack, not after. You'll feel way more stable out of the hole.",
    },
  ],
};

export type DemoChallenge = {
  name: string;
  window: string;
  prize: string;
  blurb: string;
  steps: string[];
};

export const DEMO_CHALLENGE: DemoChallenge = {
  name: "July Consistency Challenge",
  window: "Jul 1 – Jul 31 · week 3 of 4",
  prize: "A free month + FitFo gear box",
  blurb:
    "Hit 4+ workouts a week for the month. Everyone who finishes goes into the draw. Winner announced in here on the 31st.",
  steps: [
    "Post a starting photo or lift in the Wins chat",
    "Log at least 4 workouts a week in the app",
    "Drop a short recap in Wins every Sunday",
  ],
};

export const DEMO_GIVEAWAY = {
  name: "Monthly check-in giveaway",
  detail:
    "Every weekly check-in you submit this month is one entry. Winner posted in here at the end of the month.",
  prize: "$100 gift card",
};

/** The team reaction set: the only reactions available anywhere in the app. */
export const REACTION_SET = ["🔥", "💪", "❤️", "👏", "😂"] as const;

export type DemoVideoRequest = {
  id: string;
  text: string;
  author: string;
  votes: number;
};

/**
 * Member-submitted "what should Jacob & Nuno film next" requests. Rendered
 * sorted by votes, highest first. The order here is just seed data.
 */
export const DEMO_VIDEO_REQUESTS: DemoVideoRequest[] = [
  { id: "v1", text: "Full day of eating on a cut, with the actual macros", author: "Maya T.", votes: 24 },
  { id: "v2", text: "How to warm up when you only have 45 minutes", author: "Chris B.", votes: 18 },
  { id: "v3", text: "Fixing lower-back rounding on RDLs, start to finish", author: "Sam K.", votes: 13 },
  { id: "v4", text: "What you'd both do differently in your first year of training", author: "Lena M.", votes: 7 },
];

/** Two weeks of daily check-in data behind the profile trend graphs. */
export type DemoCheckinPoint = {
  day: string;
  weight: number;
  mood: number; // 0-10
  hunger: number; // 0-10 (satiation inverse)
  quality: number; // 0-10 workout quality
  sleep: number; // hours
};

export const DEMO_CHECKIN_SERIES: DemoCheckinPoint[] = [
  { day: "Jul 7", weight: 181.2, mood: 6, hunger: 5, quality: 6, sleep: 7 },
  { day: "Jul 8", weight: 181.0, mood: 7, hunger: 4, quality: 7, sleep: 7.5 },
  { day: "Jul 9", weight: 180.6, mood: 6, hunger: 5, quality: 6, sleep: 6.5 },
  { day: "Jul 10", weight: 180.8, mood: 5, hunger: 6, quality: 5, sleep: 6 },
  { day: "Jul 11", weight: 180.3, mood: 7, hunger: 5, quality: 8, sleep: 8 },
  { day: "Jul 12", weight: 180.1, mood: 8, hunger: 4, quality: 8, sleep: 8 },
  { day: "Jul 13", weight: 179.9, mood: 7, hunger: 5, quality: 7, sleep: 7 },
  { day: "Jul 14", weight: 179.6, mood: 8, hunger: 5, quality: 8, sleep: 8 },
  { day: "Jul 15", weight: 179.4, mood: 6, hunger: 6, quality: 6, sleep: 6.5 },
  { day: "Jul 16", weight: 179.2, mood: 7, hunger: 6, quality: 7, sleep: 7 },
  { day: "Jul 17", weight: 179.1, mood: 5, hunger: 7, quality: 5, sleep: 6.5 },
  { day: "Jul 18", weight: 178.8, mood: 7, hunger: 6, quality: 8, sleep: 7.5 },
  { day: "Jul 19", weight: 178.6, mood: 8, hunger: 5, quality: 7, sleep: 8 },
  { day: "Jul 20", weight: 178.4, mood: 8, hunger: 5, quality: 8, sleep: 7 },
];

/** Last week of nutrition days for the hit/miss checkmark view. */
export type DemoNutritionDay = {
  date: string;
  kcal: number;
  kcalTarget: number;
  protein: number;
  proteinTarget: number;
};

export const DEMO_NUTRITION_DAYS: DemoNutritionDay[] = [
  { date: "Mon · Jul 20", kcal: 2540, kcalTarget: 2600, protein: 188, proteinTarget: 190 },
  { date: "Sun · Jul 19", kcal: 2780, kcalTarget: 2600, protein: 172, proteinTarget: 190 },
  { date: "Sat · Jul 18", kcal: 2610, kcalTarget: 2600, protein: 176, proteinTarget: 190 },
  { date: "Fri · Jul 17", kcal: 2450, kcalTarget: 2600, protein: 195, proteinTarget: 190 },
  { date: "Thu · Jul 16", kcal: 2590, kcalTarget: 2600, protein: 191, proteinTarget: 190 },
  { date: "Wed · Jul 15", kcal: 2480, kcalTarget: 2600, protein: 181, proteinTarget: 190 },
  { date: "Tue · Jul 14", kcal: 2900, kcalTarget: 2600, protein: 168, proteinTarget: 190 },
];

export type DemoHistoryEntry = {
  id: string;
  date: string;
  kind: "workout" | "checkin" | "nutrition" | "cardio";
  title: string;
  meta: string;
};

/** Newest first. The profile renders this list as-is. */
export const DEMO_HISTORY: DemoHistoryEntry[] = [
  { id: "h1", date: "Mon · Jul 20", kind: "workout", title: "Push Day A", meta: "6 exercises · 52 min" },
  { id: "h2", date: "Mon · Jul 20", kind: "checkin", title: "Daily check-in", meta: "178.4 lb · slept 7h · energy 4/5" },
  { id: "h3", date: "Mon · Jul 20", kind: "nutrition", title: "Nutrition log", meta: "2,540 cal · 188g protein · on target" },
  { id: "h4", date: "Sun · Jul 19", kind: "checkin", title: "Weekly check-in", meta: "Photos + measurements · reviewed by Jacob" },
  { id: "h5", date: "Sun · Jul 19", kind: "cardio", title: "Zone 2 incline walk", meta: "35 min · avg HR 132" },
  { id: "h6", date: "Sat · Jul 18", kind: "workout", title: "Lower Body B", meta: "5 exercises · 58 min" },
  { id: "h7", date: "Sat · Jul 18", kind: "nutrition", title: "Nutrition log", meta: "2,610 cal · 176g protein" },
  { id: "h8", date: "Fri · Jul 17", kind: "checkin", title: "Daily check-in", meta: "179.1 lb · slept 6.5h · energy 3/5" },
  { id: "h9", date: "Thu · Jul 16", kind: "workout", title: "Pull Day A", meta: "6 exercises · 49 min" },
  { id: "h10", date: "Thu · Jul 16", kind: "cardio", title: "Zone 2 bike", meta: "25 min · avg HR 128" },
  { id: "h11", date: "Wed · Jul 15", kind: "nutrition", title: "Nutrition log", meta: "2,480 cal · 181g protein · on target" },
  { id: "h12", date: "Tue · Jul 14", kind: "workout", title: "Push Day B", meta: "6 exercises · 55 min" },
  { id: "h13", date: "Tue · Jul 14", kind: "checkin", title: "Daily check-in", meta: "179.6 lb · slept 8h · energy 5/5" },
  { id: "h14", date: "Sun · Jul 12", kind: "checkin", title: "Weekly check-in", meta: "Photos + measurements · reviewed by Nuno" },
];
