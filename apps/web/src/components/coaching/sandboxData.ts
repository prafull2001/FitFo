/**
 * Fake, deterministic data for the coach dashboard sandbox demo at
 * /coaching/applications/sandbox. Nothing here is fetched, random, or
 * time-dependent — every value is a hardcoded constant so server and
 * client renders always match (no hydration mismatches).
 *
 * None of the names, numbers, or messages below represent real FitFo
 * coaches, clients, or earnings. Everything is illustrative.
 */

export type RevenuePoint = {
  month: string;
  revenueCents: number;
};

/** Six months of illustrative MRR growth, oldest first. */
export const REVENUE_HISTORY: RevenuePoint[] = [
  { month: "Feb", revenueCents: 520_000 },
  { month: "Mar", revenueCents: 610_000 },
  { month: "Apr", revenueCents: 740_000 },
  { month: "May", revenueCents: 830_000 },
  { month: "Jun", revenueCents: 960_000 },
  { month: "Jul", revenueCents: 1_120_000 },
];

export const OVERVIEW_STATS = {
  mrrCents: 1_120_000,
  mrrDeltaPct: 16.7,
  activeClients: 47,
  newClientsThisMonth: 6,
  retentionPct: 91,
  nextPayoutCents: 342_000,
  nextPayoutDateLabel: "Aug 5",
} as const;

export type SandboxClientStatus = "active" | "paused" | "trial";

export type SandboxClient = {
  id: string;
  name: string;
  plan: string;
  status: SandboxClientStatus;
  lastCheckIn: string;
  adherencePct: number;
};

/** Eight fictional clients — none of these are real FitFo coaches or clients. */
export const SANDBOX_CLIENTS: SandboxClient[] = [
  { id: "c1", name: "Maya Torres", plan: "Premium · 1:1", status: "active", lastCheckIn: "Today", adherencePct: 94 },
  { id: "c2", name: "Owen Blake", plan: "Growth · 1:1", status: "active", lastCheckIn: "Today", adherencePct: 88 },
  { id: "c3", name: "Priya Nandan", plan: "Group cohort", status: "active", lastCheckIn: "Yesterday", adherencePct: 76 },
  { id: "c4", name: "Derek Soto", plan: "Growth · 1:1", status: "trial", lastCheckIn: "Yesterday", adherencePct: 62 },
  { id: "c5", name: "Lena Whitfield", plan: "Premium · 1:1", status: "active", lastCheckIn: "2 days ago", adherencePct: 97 },
  { id: "c6", name: "Malik Grant", plan: "Starter", status: "paused", lastCheckIn: "9 days ago", adherencePct: 41 },
  { id: "c7", name: "Sofia Reyes", plan: "Growth · 1:1", status: "active", lastCheckIn: "Today", adherencePct: 82 },
  { id: "c8", name: "Theo Bianchi", plan: "Group cohort", status: "active", lastCheckIn: "3 days ago", adherencePct: 70 },
];

export type PayoutRow = {
  id: string;
  dateLabel: string;
  amountCents: number;
  method: string;
  status: "Paid" | "Processing";
};

export const SANDBOX_PAYOUTS: PayoutRow[] = [
  { id: "p1", dateLabel: "Jul 5, 2026", amountCents: 318_000, method: "Direct deposit", status: "Paid" },
  { id: "p2", dateLabel: "Jun 5, 2026", amountCents: 289_500, method: "Direct deposit", status: "Paid" },
  { id: "p3", dateLabel: "May 5, 2026", amountCents: 261_000, method: "Direct deposit", status: "Paid" },
  { id: "p4", dateLabel: "Apr 5, 2026", amountCents: 228_400, method: "Direct deposit", status: "Paid" },
  { id: "p5", dateLabel: "Mar 5, 2026", amountCents: 205_900, method: "Direct deposit", status: "Paid" },
  { id: "p6", dateLabel: "Feb 5, 2026", amountCents: 179_300, method: "Direct deposit", status: "Paid" },
];

export type ChatMessageFrom = "coach" | "client";

export type SandboxChatMessage = {
  id: string;
  from: ChatMessageFrom;
  text: string;
  timeLabel: string;
};

export type MessageThread = {
  id: string;
  clientName: string;
  preview: string;
  unread: boolean;
  messages: SandboxChatMessage[];
};

/** Fake, pre-scripted conversations — none of these clients are real. */
export const MESSAGE_THREADS: MessageThread[] = [
  {
    id: "t1",
    clientName: "Maya Torres",
    preview: "Hit a new deadlift PR today!!",
    unread: true,
    messages: [
      { id: "t1-1", from: "client", text: "Hit a new deadlift PR today!! 225lbs, up from 195 last month", timeLabel: "9:14 AM" },
      { id: "t1-2", from: "coach", text: "Let's go Maya! That's a huge jump — your form on the last session looked really clean too.", timeLabel: "9:16 AM" },
      { id: "t1-3", from: "client", text: "Felt way more stable, the cue about bracing before the pull really helped", timeLabel: "9:17 AM" },
    ],
  },
  {
    id: "t2",
    clientName: "Owen Blake",
    preview: "Can we push our call to Thursday?",
    unread: true,
    messages: [
      { id: "t2-1", from: "client", text: "Hey, work trip came up — can we push our check-in call to Thursday?", timeLabel: "8:02 AM" },
      { id: "t2-2", from: "coach", text: "No problem, Thursday at 5pm works on my end. I'll send a new invite.", timeLabel: "8:10 AM" },
    ],
  },
  {
    id: "t3",
    clientName: "Priya Nandan",
    preview: "Thank you so much for the plan update",
    unread: false,
    messages: [
      { id: "t3-1", from: "coach", text: "Swapped week 4 to a deload — your sleep numbers this week said you needed it.", timeLabel: "Yesterday, 6:40 PM" },
      { id: "t3-2", from: "client", text: "Thank you so much for the plan update, honestly needed that", timeLabel: "Yesterday, 7:02 PM" },
      { id: "t3-3", from: "coach", text: "Anytime — that's literally what I'm here for. Rest up this week.", timeLabel: "Yesterday, 7:05 PM" },
    ],
  },
  {
    id: "t4",
    clientName: "Derek Soto",
    preview: "Started week 3, feeling good so far",
    unread: false,
    messages: [
      { id: "t4-1", from: "client", text: "Started week 3, feeling good so far. Knee's holding up on the split squats.", timeLabel: "Mon, 7:55 AM" },
      { id: "t4-2", from: "coach", text: "Great to hear — keep the range of motion where it's comfortable, no need to force depth yet.", timeLabel: "Mon, 8:30 AM" },
    ],
  },
];

/** Canned auto-replies for the sandbox messages composer, cycled deterministically. */
export const AUTO_REPLIES: string[] = [
  "This is a simulated reply — in the real dashboard, your client would see and respond to this instantly.",
  "Simulated client: Sounds good, thank you for the update!",
  "Simulated client: Got it, I'll follow the plan and check back in tomorrow.",
  "Simulated client: Appreciate you checking in on this.",
];

export const REVENUE_SIMULATOR_DEFAULTS = {
  clients: 42,
  pricePerClientDollars: 149,
  premiumMixPct: 30,
} as const;

export const REVENUE_SIMULATOR_LIMITS = {
  clients: { min: 1, max: 200, step: 1 },
  price: { min: 20, max: 400, step: 5 },
  premiumMix: { min: 0, max: 100, step: 5 },
} as const;

/** Illustrative only — actual FitFo platform fees vary by plan and are set at contract time. */
export const ILLUSTRATIVE_PLATFORM_FEE_PCT = 15;

/** Premium-tier clients are modeled as paying this multiple of the base price. */
export const PREMIUM_PRICE_MULTIPLIER = 1.6;
