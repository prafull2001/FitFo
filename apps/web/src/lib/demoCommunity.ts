/**
 * Seed content for the community tier surfaces of the member app: chat
 * channels, content prompts, and the member history feed.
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
  { key: "form", label: "Form checks", hint: "Ask about a lift, it shapes next week" },
];

export const DEMO_MESSAGES: Record<DemoChannelKey, DemoChatMessage[]> = {
  // Plain text conversations only: members talk, Jacob and Nuno answer.
  // Nothing staged, no attachments, nothing personal.
  wins: [
    {
      id: "w1",
      author: "Maya T.",
      role: "member",
      time: "7:42 AM",
      text: "Down 6 lbs this month. Same jeans from March finally fit again.",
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
      reactions: [{ emoji: "❤️", count: 6 }],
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
      author: "Nuno",
      role: "coach",
      time: "9:22 AM",
      text: "That one never gets old. Strict reps from here on, they'll come in pairs soon.",
    },
    {
      id: "w5",
      author: "Priya S.",
      role: "member",
      time: "11:03 AM",
      text: "Squat finally moved. 185 for 3 after a month stuck at 175.",
      reactions: [{ emoji: "👏", count: 9 }],
    },
  ],
  community: [
    {
      id: "c1",
      author: "Nuno",
      role: "coach",
      time: "6:30 AM",
      text: "Morning all. Your check-ins are what next week gets written from, keep them coming.",
      reactions: [{ emoji: "💪", count: 18 }],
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
      reactions: [{ emoji: "👏", count: 5 }],
    },
    {
      id: "c4",
      author: "Jacob",
      role: "coach",
      time: "12:05 PM",
      text: "Reminder: get your weekly check-in in before the week closes. Post the win in Wins when it's in.",
    },
  ],
  form: [
    {
      id: "f1",
      author: "Chris B.",
      role: "member",
      time: "Yesterday",
      text: "RDLs felt off today. Lower back doing more than my hamstrings on the last two reps. What should I check?",
    },
    {
      id: "f2",
      author: "Jacob",
      role: "coach",
      time: "Yesterday",
      text: "Usually that's rushing the eccentric. Push the hips back sooner, take a 2-second lower, and keep the bar dragging the thighs. Tell me how the next session feels.",
      reactions: [{ emoji: "❤️", count: 3 }],
    },
    {
      id: "f3",
      author: "Priya S.",
      role: "member",
      time: "10:20 AM",
      text: "Normal to feel split squats way more in the front quad than the glute?",
    },
    {
      id: "f4",
      author: "Nuno",
      role: "coach",
      time: "10:44 AM",
      text: "With a short stance, yes. Take a slightly longer split and drive through the mid-foot and you'll shift it back.",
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

export type DemoHistoryEntry = {
  id: string;
  date: string;
  kind: "workout" | "checkin" | "nutrition" | "cardio";
  title: string;
  meta: string;
};

