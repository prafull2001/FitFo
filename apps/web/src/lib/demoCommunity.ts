/**
 * Seed content for the community tier surfaces of /demo: chat channels, the
 * running challenge + giveaway, content prompts, and the member history feed.
 *
 * Everything here is synthetic fixture data. The demo appends messages in
 * component state only — nothing on this surface writes anywhere.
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
      text: "Live Q&A Thursday 7pm ET. Drop questions here and we'll hit every one on the call.",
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
      text: "Depth is there. Brace before you unrack, not after — you'll feel way more stable out of the hole.",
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
  prize: "3 months free + FitFo gear box",
  blurb:
    "Hit 4+ workouts a week for the month. Everyone who finishes goes into the draw, winner announced on the last live call.",
  steps: [
    "Post a starting photo or lift in the Wins chat",
    "Log at least 4 workouts a week in the app",
    "Drop a short recap in Wins every Sunday",
  ],
};

export const DEMO_GIVEAWAY = {
  name: "Monthly check-in giveaway",
  detail:
    "Every weekly check-in you submit this month is one entry. Drawn live on the end-of-month community call.",
  prize: "$100 gift card",
};

export const DEMO_CONTENT_IDEAS: { title: string; detail: string; tag: string }[] = [
  {
    title: "Day-1 vs today",
    detail: "Side-by-side photo or lift from your first week against this week.",
    tag: "Wins chat",
  },
  {
    title: "What I eat in a day",
    detail: "Your three meals from the plan, phone camera is plenty.",
    tag: "Story / reel",
  },
  {
    title: "5am club proof",
    detail: "Gym arrival clip. Tag the community and call someone in.",
    tag: "Story / reel",
  },
  {
    title: "One habit that stuck",
    detail: "Tell the room the single change that made this month easier.",
    tag: "Community chat",
  },
];

export type DemoHistoryEntry = {
  id: string;
  date: string;
  kind: "workout" | "checkin" | "nutrition" | "cardio";
  title: string;
  meta: string;
};

/** Newest first — the profile renders this list as-is. */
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
