/**
 * Deterministic fake data for the sandboxed coach dashboard
 * (/coaching/applications/sandbox).
 *
 * The sandbox renders the REAL dashboard chrome and roster panels
 * (CoachDashboardShell, TodayPanel, ClientsPanel, ClientDrawer) against this
 * data, so the shapes here must satisfy the real `CohortOverview` /
 * `CohortClient` contracts from coachingApi — type-only imports, never
 * runtime ones. None of the names, numbers, or messages below represent real
 * FitFo coaches, clients, or earnings.
 *
 * Timestamps are generated relative to a minute-snapped "now" so the health
 * and attention classifiers (which compare against Date.now()) always see the
 * states this file stages: the at-risk client stays at risk, the "new" client
 * stays inside the 14-day window, and relative labels ("2h ago") agree
 * between server render and hydration except at exact minute boundaries.
 */

import type {
  CoachNotification,
  CohortClient,
  CohortLead,
  CohortOverview,
} from "@/lib/coachingApi";
import {
  SANDBOX_PLATFORM_FEE_PCT,
  type SandboxEconomics,
} from "@/lib/coachApplicationDraft";

/* ------------------------------------------------------------------ */
/* Clock helpers                                                       */
/* ------------------------------------------------------------------ */

const NOW = (() => {
  const d = new Date();
  d.setSeconds(0, 0);
  return d.getTime();
})();

const MS_HOUR = 3_600_000;
const MS_DAY = 24 * MS_HOUR;

function hoursAgo(h: number): string {
  return new Date(NOW - h * MS_HOUR).toISOString();
}

function daysAgo(d: number, extraHours = 0): string {
  return new Date(NOW - d * MS_DAY - extraHours * MS_HOUR).toISOString();
}

function daysAhead(d: number, extraHours = 0): string {
  return new Date(NOW + d * MS_DAY + extraHours * MS_HOUR).toISOString();
}

/* ------------------------------------------------------------------ */
/* Coach + roster                                                      */
/* ------------------------------------------------------------------ */

export const SANDBOX_COACH = {
  id: "sandbox-coach",
  name: "Jordan Blake",
  first_name: "Jordan",
  brand_name: "Blake Performance",
  handle: "coachjordan",
} as const;

function baseClient(
  overrides: Partial<CohortClient> & Pick<CohortClient, "id" | "name">,
): CohortClient {
  return {
    preferred_name: null,
    email: null,
    phone: null,
    username: null,
    profile_id: null,
    has_unclaimed_access_code: false,
    status: "active",
    tier: "Premium coaching",
    client_type: "one_on_one",
    source: "access_code",
    created_at: daysAgo(60),
    timezone: "America/New_York",
    instagram_handle: null,
    goal_statement: null,
    check_in_interval_days: 7,
    coach_welcome_sent_at: daysAgo(59),
    last_activity_at: hoursAgo(5),
    hit_yesterday: true,
    checked_in_today: false,
    workouts_this_week: 3,
    adherence: {
      workout_adherence_pct: 85,
      days_checked_in: 5,
      cycle_number: 3,
      end_date: daysAhead(9),
    },
    weight_today: null,
    daily_log_today: null,
    weekly_check_ins: [],
    review_flags: [],
    unread_message_count: 0,
    pending_message_preview: null,
    pending_message_at: null,
    awaiting_coach_reply: false,
    awaiting_coach_reply_preview: null,
    awaiting_coach_reply_at: null,
    last_direct_message_at: null,
    private_chat_room_id: null,
    launch_billing: null,
    ...overrides,
  };
}

/**
 * Ten clients staged so every health / attention state the real dashboard can
 * show is represented at least once: on-track, at-risk, needs-attention
 * (flag), unread DMs, code-sent, brand new, paused, community tier, and a
 * failed-billing case.
 */
export const SANDBOX_ROSTER: CohortClient[] = [
  baseClient({
    id: "sb-maya",
    name: "Maya Chen",
    email: "maya@example.com",
    username: "mayalifts",
    profile_id: "sb-profile-maya",
    instagram_handle: "mayalifts",
    goal_statement: "Build muscle and hit a 200 lb squat",
    created_at: daysAgo(142),
    last_activity_at: hoursAgo(3),
    hit_yesterday: true,
    checked_in_today: true,
    workouts_this_week: 4,
    adherence: { workout_adherence_pct: 92, days_checked_in: 7, cycle_number: 5, end_date: daysAhead(6) },
    weight_today: { weight_lbs: 141.8, rolling_7day_lbs: 142.6 },
    daily_log_today: {
      date: daysAgo(0).slice(0, 10),
      weight: 141.8,
      daily_steps: 9800,
      workout_completed: "yes",
      nutrition_on_plan: "yes",
      submitted_at: hoursAgo(4),
    },
  }),
  baseClient({
    id: "sb-jake",
    name: "Jake Morrison",
    email: "jake@example.com",
    username: "jakemorrison",
    profile_id: "sb-profile-jake",
    goal_statement: "Cut to 12% body fat without losing strength",
    created_at: daysAgo(88),
    last_activity_at: hoursAgo(19),
    hit_yesterday: true,
    workouts_this_week: 3,
    adherence: { workout_adherence_pct: 81, days_checked_in: 6, cycle_number: 4, end_date: daysAhead(12) },
    weight_today: { weight_lbs: 183.2, rolling_7day_lbs: 184.1 },
    unread_message_count: 2,
    awaiting_coach_reply: true,
    awaiting_coach_reply_preview:
      "Knee felt a bit off on squats today — should I swap tomorrow's session?",
    awaiting_coach_reply_at: hoursAgo(2),
    pending_message_preview:
      "Knee felt a bit off on squats today — should I swap tomorrow's session?",
    pending_message_at: hoursAgo(2),
    last_direct_message_at: hoursAgo(2),
    private_chat_room_id: "sb-room-jake",
  }),
  baseClient({
    id: "sb-sofia",
    name: "Sofia Reyes",
    email: "sofia@example.com",
    username: "sofiareyes",
    profile_id: "sb-profile-sofia",
    goal_statement: "Train consistently 3x a week",
    created_at: daysAgo(51),
    last_activity_at: daysAgo(4),
    hit_yesterday: true,
    workouts_this_week: 1,
    adherence: { workout_adherence_pct: 58, days_checked_in: 2, cycle_number: 2, end_date: daysAhead(16) },
    weight_today: { weight_lbs: 128.4, rolling_7day_lbs: 128.9 },
  }),
  baseClient({
    id: "sb-liam",
    name: "Liam Patel",
    email: "liam@example.com",
    username: "liampatel",
    profile_id: "sb-profile-liam",
    goal_statement: "Add 50 lb to my bench in 6 months",
    created_at: daysAgo(120),
    last_activity_at: hoursAgo(26),
    hit_yesterday: true,
    workouts_this_week: 2,
    adherence: { workout_adherence_pct: 77, days_checked_in: 5, cycle_number: 6, end_date: daysAhead(3) },
    review_flags: [
      { flag_kind: "injury", flag_reason: "Reported shoulder pain on overhead presses", severity: 2 },
    ],
    private_chat_room_id: "sb-room-liam",
  }),
  baseClient({
    id: "sb-emma",
    name: "Emma Walsh",
    email: "emma@example.com",
    profile_id: null,
    has_unclaimed_access_code: true,
    created_at: daysAgo(3),
    last_activity_at: null,
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: null,
    coach_welcome_sent_at: daysAgo(3),
  }),
  baseClient({
    id: "sb-noah",
    name: "Noah Kim",
    email: "noah@example.com",
    username: "noahkim",
    profile_id: "sb-profile-noah",
    goal_statement: "First pull-up, then five",
    created_at: daysAgo(4),
    last_activity_at: hoursAgo(8),
    hit_yesterday: true,
    workouts_this_week: 2,
    adherence: { workout_adherence_pct: 100, days_checked_in: 4, cycle_number: 1, end_date: daysAhead(24) },
  }),
  baseClient({
    id: "sb-ava",
    name: "Ava Thompson",
    email: "ava@example.com",
    username: "avathompson",
    profile_id: "sb-profile-ava",
    status: "paused",
    goal_statement: "Marathon prep — resuming in September",
    created_at: daysAgo(210),
    last_activity_at: daysAgo(18),
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: { workout_adherence_pct: 88, days_checked_in: 0, cycle_number: 8, end_date: daysAgo(14) },
  }),
  baseClient({
    id: "sb-marcus",
    name: "Marcus Lee",
    email: "marcus@example.com",
    username: "marcuslee",
    profile_id: "sb-profile-marcus",
    goal_statement: "Stay athletic year-round",
    created_at: daysAgo(97),
    last_activity_at: daysAgo(1, 4),
    hit_yesterday: true,
    workouts_this_week: 3,
    adherence: { workout_adherence_pct: 83, days_checked_in: 6, cycle_number: 4, end_date: daysAhead(8) },
    launch_billing: {
      status: "lapsed",
      launch_paid_at: daysAgo(35),
      cancel_at_period_end: false,
      current_period_end: daysAgo(2),
    },
  }),
  baseClient({
    id: "sb-grace",
    name: "Grace Okafor",
    email: "grace@example.com",
    username: "graceokafor",
    profile_id: "sb-profile-grace",
    goal_statement: "Lose 15 lb before my wedding",
    created_at: daysAgo(44),
    last_activity_at: daysAgo(6),
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: { workout_adherence_pct: 71, days_checked_in: 1, cycle_number: 2, end_date: daysAhead(19) },
    weight_today: { weight_lbs: 156.3, rolling_7day_lbs: 157.1 },
  }),
  baseClient({
    id: "sb-daniel",
    name: "Daniel Park",
    email: "daniel@example.com",
    username: "danielpark",
    profile_id: "sb-profile-daniel",
    client_type: "community",
    tier: "Community",
    goal_statement: "Keep the streak alive",
    created_at: daysAgo(75),
    last_activity_at: hoursAgo(1),
    hit_yesterday: true,
    checked_in_today: true,
    workouts_this_week: 5,
    adherence: { workout_adherence_pct: 96, days_checked_in: 7, cycle_number: 3, end_date: daysAhead(11) },
  }),
];

export const SANDBOX_LEADS: CohortLead[] = [
  {
    id: "sb-lead-tori",
    name: "Tori Alvarez",
    phone: "+1 (555) 010-7812",
    email: "tori@example.com",
    source: "storefront",
    kind: "presale",
    created_at: daysAgo(2, 5),
    pipeline_status: "in_conversation",
    texted_in_at: daysAgo(2, 4),
    last_inbound_at: hoursAgo(7),
    last_inbound_text: "Ok I'm in — how do payment plans work?",
    card_saved_at: null,
    outreach_count: 2,
    inbound_count: 3,
  },
  {
    id: "sb-lead-ben",
    name: "Ben Carter",
    phone: "+1 (555) 010-4455",
    email: "ben@example.com",
    source: "waitlist",
    kind: "presale",
    created_at: daysAgo(5),
    pipeline_status: "needs_help",
    texted_in_at: daysAgo(4, 20),
    last_inbound_at: hoursAgo(11),
    last_inbound_text: "The checkout link keeps saying my card was declined?",
    outreach_count: 3,
    inbound_count: 4,
  },
];

export const SANDBOX_NOTIFICATIONS: CoachNotification[] = [
  {
    id: "sb-notif-1",
    kind: "message",
    title: "Jake Morrison sent you a message",
    body: "Knee felt a bit off on squats today — should I swap tomorrow's session?",
    client_id: "sb-jake",
    read_at: null,
    created_at: hoursAgo(2),
  },
  {
    id: "sb-notif-2",
    kind: "check_in",
    title: "Maya Chen submitted her weekly check-in",
    body: "Weight trending down 0.8 lb — photos attached.",
    client_id: "sb-maya",
    read_at: null,
    created_at: hoursAgo(4),
  },
  {
    id: "sb-notif-3",
    kind: "sale",
    title: "New sale — Premium coaching",
    body: "Tori Alvarez saved a card for launch day.",
    read_at: hoursAgo(20),
    created_at: daysAgo(1, 2),
  },
  {
    id: "sb-notif-4",
    kind: "billing",
    title: "Marcus Lee's card was declined",
    body: "Renewal failed — FitFo will retry twice, then pause access.",
    client_id: "sb-marcus",
    read_at: hoursAgo(20),
    created_at: daysAgo(2),
  },
];

/** Assembled overview consumed by the real TodayPanel / ClientsPanel. */
export const SANDBOX_OVERVIEW: CohortOverview = {
  coach: { ...SANDBOX_COACH },
  creator: null,
  clients: SANDBOX_ROSTER,
  clients_pagination: { total: SANDBOX_ROSTER.length, limit: 50, offset: 0, has_more: false },
  pending_reviews: [{ id: "sb-review-1" }, { id: "sb-review-2" }],
  leads: SANDBOX_LEADS,
  upcoming_sessions: [
    {
      id: "sb-call-1",
      title: "Group form review",
      scheduled_for: daysAhead(1, 3),
      duration_min: 45,
      cancelled: false,
    },
    {
      id: "sb-call-2",
      title: "1:1 — Sofia Reyes reset call",
      scheduled_for: daysAhead(4, 6),
      duration_min: 30,
      cancelled: false,
    },
  ],
  stats: {
    active_clients: 8,
    hit_yesterday: 6,
    checked_in_today: 2,
    missing_checkins_today: 4,
    unread_messages: 2,
    leads: { total: 2 },
    pending_programs: 2,
    nutrition_plans_needed: 1,
    coaching_price_cents: 19900,
    projected_sales_cents: 486_000,
    creator_brain_enabled: true,
    launch: {
      total: 24,
      paid: 18,
      joined: 16,
      needs_help: 1,
      need_first_text: 2,
      in_conversation: 3,
      collected_mrr_cents: 412_800,
      projected_mrr_cents: 486_000,
    },
  },
  notifications: SANDBOX_NOTIFICATIONS,
  notifications_unread: 2,
};

/**
 * The overview with every revenue figure re-derived from the applicant's own
 * numbers (price, monthly estimate) so TodayPanel / GrowthPanel show THEIR
 * projected business, not Jordan Blake's.
 */
export function buildSandboxOverview(economics: SandboxEconomics): CohortOverview {
  const base = SANDBOX_OVERVIEW;
  return {
    ...base,
    stats: {
      ...base.stats,
      coaching_price_cents: economics.monthlyPriceCents,
      projected_sales_cents: economics.projectedMrrCents,
      launch: {
        ...(base.stats?.launch ?? {}),
        total: economics.launch.total,
        paid: economics.launch.paid,
        joined: economics.launch.joined,
        collected_mrr_cents: economics.collectedMrrCents,
        projected_mrr_cents: economics.projectedMrrCents,
      },
    },
  } as CohortOverview;
}

/* ------------------------------------------------------------------ */
/* Plans (workout-plan builder + delivery)                             */
/* ------------------------------------------------------------------ */

export interface SandboxPlanExercise {
  name: string;
  sets: number;
  reps: string;
}

export interface SandboxPlanDay {
  label: string;
  exercises: SandboxPlanExercise[];
}

export interface SandboxProgramTemplate {
  id: string;
  title: string;
  focus: string;
  daysPerWeek: number;
  days: SandboxPlanDay[];
}

export const SANDBOX_EXERCISES: string[] = [
  "Back squat",
  "Front squat",
  "Romanian deadlift",
  "Barbell bench press",
  "Incline dumbbell press",
  "Overhead press",
  "Weighted pull-up",
  "Lat pulldown",
  "Seated cable row",
  "Barbell row",
  "Hip thrust",
  "Walking lunge",
  "Leg press",
  "Lateral raise",
  "Face pull",
  "Plank",
  "Zone 2 incline walk",
  "Assault bike intervals",
];

export const SANDBOX_TEMPLATES: SandboxProgramTemplate[] = [
  {
    id: "sb-template-hypertrophy",
    title: "Hypertrophy Block — Phase 2",
    focus: "Muscle growth",
    daysPerWeek: 4,
    days: [
      {
        label: "Day 1 · Lower",
        exercises: [
          { name: "Back squat", sets: 4, reps: "6-8" },
          { name: "Romanian deadlift", sets: 3, reps: "8-10" },
          { name: "Walking lunge", sets: 3, reps: "12/leg" },
          { name: "Plank", sets: 3, reps: "45s" },
        ],
      },
      {
        label: "Day 2 · Push",
        exercises: [
          { name: "Barbell bench press", sets: 4, reps: "6-8" },
          { name: "Overhead press", sets: 3, reps: "8-10" },
          { name: "Incline dumbbell press", sets: 3, reps: "10-12" },
          { name: "Lateral raise", sets: 3, reps: "12-15" },
        ],
      },
      {
        label: "Day 3 · Pull",
        exercises: [
          { name: "Weighted pull-up", sets: 4, reps: "5-7" },
          { name: "Barbell row", sets: 3, reps: "8-10" },
          { name: "Seated cable row", sets: 3, reps: "10-12" },
          { name: "Face pull", sets: 3, reps: "15" },
        ],
      },
      {
        label: "Day 4 · Lower + arms",
        exercises: [
          { name: "Hip thrust", sets: 4, reps: "8-10" },
          { name: "Leg press", sets: 3, reps: "10-12" },
          { name: "Lat pulldown", sets: 3, reps: "10-12" },
        ],
      },
    ],
  },
  {
    id: "sb-template-strength",
    title: "Strength Base",
    focus: "Top-end strength",
    daysPerWeek: 3,
    days: [
      {
        label: "Day 1 · Squat",
        exercises: [
          { name: "Back squat", sets: 5, reps: "5" },
          { name: "Romanian deadlift", sets: 3, reps: "8" },
          { name: "Plank", sets: 3, reps: "60s" },
        ],
      },
      {
        label: "Day 2 · Bench",
        exercises: [
          { name: "Barbell bench press", sets: 5, reps: "5" },
          { name: "Barbell row", sets: 4, reps: "6" },
          { name: "Face pull", sets: 3, reps: "15" },
        ],
      },
      {
        label: "Day 3 · Deadlift",
        exercises: [
          { name: "Romanian deadlift", sets: 5, reps: "5" },
          { name: "Overhead press", sets: 4, reps: "6" },
          { name: "Weighted pull-up", sets: 3, reps: "6" },
        ],
      },
    ],
  },
  {
    id: "sb-template-cut",
    title: "Cut Prep — Conditioning",
    focus: "Fat loss + conditioning",
    daysPerWeek: 5,
    days: [
      {
        label: "Day 1 · Full body",
        exercises: [
          { name: "Front squat", sets: 3, reps: "8" },
          { name: "Incline dumbbell press", sets: 3, reps: "10" },
          { name: "Seated cable row", sets: 3, reps: "12" },
        ],
      },
      {
        label: "Day 2 · Conditioning",
        exercises: [
          { name: "Assault bike intervals", sets: 8, reps: "30s on / 90s off" },
          { name: "Zone 2 incline walk", sets: 1, reps: "25 min" },
        ],
      },
      {
        label: "Day 3 · Upper",
        exercises: [
          { name: "Barbell bench press", sets: 3, reps: "8" },
          { name: "Lat pulldown", sets: 3, reps: "10" },
          { name: "Lateral raise", sets: 3, reps: "15" },
        ],
      },
      {
        label: "Day 4 · Lower",
        exercises: [
          { name: "Hip thrust", sets: 3, reps: "10" },
          { name: "Walking lunge", sets: 3, reps: "12/leg" },
          { name: "Plank", sets: 3, reps: "45s" },
        ],
      },
      {
        label: "Day 5 · Conditioning",
        exercises: [{ name: "Zone 2 incline walk", sets: 1, reps: "40 min" }],
      },
    ],
  },
];

export interface SandboxAssignedPlan {
  clientId: string;
  clientName: string;
  planTitle: string;
  week: number;
  status: "active" | "pending_review" | "draft";
  sentAgoLabel: string;
}

export const SANDBOX_ASSIGNED_PLANS: SandboxAssignedPlan[] = [
  { clientId: "sb-maya", clientName: "Maya Chen", planTitle: "Hypertrophy Block — Phase 2", week: 3, status: "active", sentAgoLabel: "2 weeks ago" },
  { clientId: "sb-jake", clientName: "Jake Morrison", planTitle: "Cut Prep — Conditioning", week: 5, status: "active", sentAgoLabel: "5 weeks ago" },
  { clientId: "sb-liam", clientName: "Liam Patel", planTitle: "Strength Base", week: 6, status: "pending_review", sentAgoLabel: "6 weeks ago" },
  { clientId: "sb-sofia", clientName: "Sofia Reyes", planTitle: "Strength Base", week: 2, status: "pending_review", sentAgoLabel: "2 weeks ago" },
  { clientId: "sb-noah", clientName: "Noah Kim", planTitle: "Hypertrophy Block — Phase 2", week: 1, status: "active", sentAgoLabel: "4 days ago" },
];

/* ------------------------------------------------------------------ */
/* Check-ins                                                           */
/* ------------------------------------------------------------------ */

export interface SandboxCheckIn {
  id: string;
  clientId: string;
  clientName: string;
  submittedLabel: string;
  weightChangeLbs: number;
  workoutsCompleted: number;
  workoutsPlanned: number;
  energy: "low" | "ok" | "high";
  win: string;
  struggle: string;
  photoCount: number;
}

export const SANDBOX_CHECKINS: SandboxCheckIn[] = [
  {
    id: "sb-checkin-maya",
    clientId: "sb-maya",
    clientName: "Maya Chen",
    submittedLabel: "4h ago",
    weightChangeLbs: -0.8,
    workoutsCompleted: 4,
    workoutsPlanned: 4,
    energy: "high",
    win: "Squatted 185×5 — an all-time PR, felt smooth.",
    struggle: "Sleep was rough two nights (work deadline).",
    photoCount: 3,
  },
  {
    id: "sb-checkin-jake",
    clientId: "sb-jake",
    clientName: "Jake Morrison",
    submittedLabel: "Yesterday",
    weightChangeLbs: -1.2,
    workoutsCompleted: 3,
    workoutsPlanned: 4,
    energy: "ok",
    win: "Nutrition was dialed all week — zero off-plan meals.",
    struggle: "Knee felt off on squats; skipped the last leg day.",
    photoCount: 2,
  },
  {
    id: "sb-checkin-grace",
    clientId: "sb-grace",
    clientName: "Grace Okafor",
    submittedLabel: "3d ago",
    weightChangeLbs: 0.4,
    workoutsCompleted: 1,
    workoutsPlanned: 3,
    energy: "low",
    win: "Got steps in every day even though the gym didn't happen.",
    struggle: "Motivation dipped hard — wedding planning is eating evenings.",
    photoCount: 0,
  },
];

/* ------------------------------------------------------------------ */
/* Inbox                                                               */
/* ------------------------------------------------------------------ */

export interface SandboxChatMessage {
  id: string;
  from: "coach" | "client";
  text: string;
  timeLabel: string;
}

export interface SandboxThread {
  id: string;
  clientId: string | null;
  clientName: string;
  preview: string;
  unread: boolean;
  messages: SandboxChatMessage[];
}

export const MESSAGE_THREADS: SandboxThread[] = [
  {
    id: "thread-jake",
    clientId: "sb-jake",
    clientName: "Jake Morrison",
    preview: "Knee felt a bit off on squats today…",
    unread: true,
    messages: [
      { id: "jk-1", from: "client", text: "Morning coach! Finished the push day — bench moved great.", timeLabel: "9:14 AM" },
      { id: "jk-2", from: "coach", text: "Love it. How did the last set of incline feel — anything left in the tank?", timeLabel: "9:41 AM" },
      { id: "jk-3", from: "client", text: "Maybe 1 rep. Solid 8/10 effort.", timeLabel: "9:44 AM" },
      { id: "jk-4", from: "client", text: "Knee felt a bit off on squats today — should I swap tomorrow's session?", timeLabel: "2h ago" },
    ],
  },
  {
    id: "thread-maya",
    clientId: "sb-maya",
    clientName: "Maya Chen",
    preview: "Check-in submitted — squat PR!",
    unread: false,
    messages: [
      { id: "my-1", from: "client", text: "Check-in submitted — squat PR! 185×5 🎉", timeLabel: "4h ago" },
      { id: "my-2", from: "coach", text: "HUGE. That's the strongest you've ever been. Reviewing the full check-in tonight.", timeLabel: "3h ago" },
    ],
  },
  {
    id: "thread-sofia",
    clientId: "sb-sofia",
    clientName: "Sofia Reyes",
    preview: "You: Checking in — how was the week?",
    unread: false,
    messages: [
      { id: "sf-1", from: "coach", text: "Checking in — how was the week? Haven't seen a session logged since Monday.", timeLabel: "Yesterday" },
    ],
  },
  {
    id: "thread-noah",
    clientId: "sb-noah",
    clientName: "Noah Kim",
    preview: "Negatives felt way stronger today",
    unread: false,
    messages: [
      { id: "nh-1", from: "client", text: "Negatives felt way stronger today. Two more weeks and I think I've got a full pull-up.", timeLabel: "8h ago" },
      { id: "nh-2", from: "coach", text: "You're ahead of schedule. Keep the tempo slow on the way down — that's where the strength is coming from.", timeLabel: "7h ago" },
    ],
  },
];

export const AUTO_REPLIES: string[] = [
  "Sounds good coach, I'll do that 💪",
  "Got it — thank you! That makes a lot of sense.",
  "Perfect, adding it to tomorrow's session.",
  "Appreciate you! I'll report back after the workout.",
  "Okay trying that this week — will let you know how it goes.",
];

/* ------------------------------------------------------------------ */
/* Revenue texts (sale → SMS notification simulator)                   */
/* ------------------------------------------------------------------ */

export interface SandboxRevenueText {
  id: string;
  text: string;
  amountCents: number;
}

const REVENUE_TEXT_BUYERS = [
  "Sarah M.",
  "Devon R.",
  "Maya C.",
  "Priya K.",
  "Tori A.",
] as const;

function dollars(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}

/**
 * Modeled on the launch-day SMS notifications coaches get for real sales —
 * priced off the applicant's own offer so the moment feels like THEIR launch.
 * The simulator replays these one per "sale".
 */
export function buildRevenueTexts(economics: SandboxEconomics): SandboxRevenueText[] {
  const price1 = economics.seed.tier1PriceDollars;
  const price2 = economics.seed.singleTierOffer
    ? price1
    : economics.seed.tier2PriceDollars;
  const saleCents = price1 * 100;
  const sale2Cents = price2 * 100;
  // "Collected this month" climbs sale by sale toward the collected MRR.
  const base = Math.max(0, economics.collectedMrrCents - saleCents * 4);
  const running = (n: number) => dollars(base + saleCents * n);

  return [
    {
      id: "rt-1",
      text: `💰 New sale — ${REVENUE_TEXT_BUYERS[0]} just joined your coaching ($${price1}/mo). Collected this month: ${running(1)}.`,
      amountCents: saleCents,
    },
    {
      id: "rt-2",
      text: `💰 New sale — ${REVENUE_TEXT_BUYERS[1]} took the ${economics.seed.singleTierOffer ? "monthly plan" : "premium tier"} ($${price2}/mo). Collected this month: ${running(2)}.`,
      amountCents: sale2Cents,
    },
    {
      id: "rt-3",
      text: `🔁 Renewal — ${REVENUE_TEXT_BUYERS[2]} renewed ($${price1}/mo). MRR is now ${dollars(economics.collectedMrrCents - saleCents)}.`,
      amountCents: saleCents,
    },
    {
      id: "rt-4",
      text: `💰 New sale — ${REVENUE_TEXT_BUYERS[3]} joined ($${price1}/mo). Collected this month: ${running(3)}.`,
      amountCents: saleCents,
    },
    {
      id: "rt-5",
      text: `💰 New sale — ${REVENUE_TEXT_BUYERS[4]} just converted from the waitlist ($${price1}/mo). That's 3 sales today.`,
      amountCents: saleCents,
    },
    {
      id: "rt-6",
      text: `📈 Milestone — you crossed ${dollars(economics.collectedMrrCents)} MRR. Your ${dollars(economics.nextPayoutCents)} FitFo payout lands Friday.`,
      amountCents: 0,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Payouts + revenue history + simulator                               */
/* ------------------------------------------------------------------ */

export interface RevenuePoint {
  month: string;
  revenueCents: number;
}

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** Six months ending now, ramping to the applicant's collected MRR. */
export function buildRevenueHistory(economics: SandboxEconomics): RevenuePoint[] {
  const nowMonth = new Date(NOW).getMonth();
  return economics.revenueHistoryCents.map((revenueCents, index) => {
    const monthsBack = economics.revenueHistoryCents.length - 1 - index;
    return {
      month: MONTH_LABELS[(nowMonth - monthsBack + 24) % 12],
      revenueCents,
    };
  });
}

export interface SandboxPayout {
  id: string;
  dateLabel: string;
  amountCents: number;
  method: string;
  status: string;
}

/** Four most recent weekly deposits (take-home basis — after the 30% fee). */
export function buildSandboxPayouts(economics: SandboxEconomics): SandboxPayout[] {
  return economics.payoutHistoryCents.map((amountCents, index) => {
    const when = new Date(NOW - (index * 7 + 4) * MS_DAY);
    return {
      id: `sb-payout-${index + 1}`,
      dateLabel: `${MONTH_LABELS[when.getMonth()]} ${when.getDate()}`,
      amountCents,
      method: "Direct deposit ••4821",
      status: "Paid",
    };
  });
}

// Re-exported so every sandbox surface quotes the same fee as the real
// product (platform_fee_bps = 3000 → coaches keep 70%).
export const ILLUSTRATIVE_PLATFORM_FEE_PCT = SANDBOX_PLATFORM_FEE_PCT;

export const REVENUE_SIMULATOR_LIMITS = {
  tierClients: { min: 0, max: 200, step: 1 },
  tierPrice: { min: 19, max: 999, step: 5 },
} as const;

/* ------------------------------------------------------------------ */
/* Growth / materials / landing / brain                                */
/* ------------------------------------------------------------------ */

export const SANDBOX_FUNNEL = [
  { label: "Landing page views", value: 1_840 },
  { label: "Applications started", value: 212 },
  { label: "Contact captured", value: 164 },
  { label: "Checkout started", value: 58 },
  { label: "Paid clients", value: 24 },
] as const;

export interface SandboxMaterial {
  id: string;
  title: string;
  kind: string;
  detail: string;
}

export const SANDBOX_MATERIALS: SandboxMaterial[] = [
  { id: "sb-mat-1", title: "Launch announcement reel", kind: "Video script", detail: "30-second script + shot list for launch day." },
  { id: "sb-mat-2", title: "Client win carousel", kind: "IG template", detail: "5-slide before/after template with your branding." },
  { id: "sb-mat-3", title: "Story countdown pack", kind: "Story set", detail: "3-2-1 day countdown stickers sized for IG stories." },
  { id: "sb-mat-4", title: "FAQ auto-replies", kind: "DM scripts", detail: "Canned answers for price, refunds, and what's included." },
];

export const SANDBOX_BRAIN_QA: { q: string; a: string }[] = [
  {
    q: "Which clients are most likely to churn this month?",
    a: "Sofia Reyes (adherence 58%, no session since Monday) and Grace Okafor (0 workouts this week, energy trending low). Both respond well to a short voice note — Sofia re-engaged within a day the last two times you sent one.",
  },
  {
    q: "Draft a reply to Jake about his knee",
    a: "\"Good call flagging it. Skip tomorrow's back squats — swap in leg press at RPE 7 and keep everything pain-free. If the knee still talks to you Thursday, we'll pull volume for the week. Ice + easy walking tonight.\"",
  },
  {
    q: "What should this week's content be about?",
    a: "Your check-ins mention sleep 6 times this month — film a 45-second \"sleep is a training day\" reel. Post Maya's squat PR (with her okay) as social proof, and a story poll asking followers their biggest gym fear to fill next week's queue.",
  },
];

export const SANDBOX_LANDING = {
  headline: "Coaching that actually sticks",
  subhead:
    "1:1 programming, weekly check-ins, and a coach in your pocket — built on FitFo.",
  priceLabel: "$199/mo · Premium coaching",
  bullets: [
    "Custom training block updated every 4 weeks",
    "Weekly video check-in reviews",
    "Direct messaging, 7 days a week",
    "Nutrition targets that adjust with your progress",
  ],
} as const;
