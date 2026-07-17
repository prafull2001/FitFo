/**
 * Free community API client — the app-wide social layer opened from the home FAB.
 *
 * Talks to the `/community/*` endpoints (apps/api/app/routers/community.py). To
 * keep the feed alive the moment you open it — even before the backend migration
 * (sql/152_free_community.sql) is deployed — reads fall back to a local seed that
 * mirrors the server's seed rows. Writes are optimistic and best-effort.
 */

import { getApiBaseUrl } from "./api";

export type ReactionKind = "fire" | "flex" | "clap" | "strong";
export type CommunityRole = "member" | "creator" | "coach" | "staff" | "moderator";
export type ChannelKey =
  | "general"
  | "wins"
  | "questions"
  | "events"
  | "getting_started";
export type PostKind =
  | "text"
  | "win"
  | "question"
  | "progress"
  | "workout"
  | "pr"
  | "announcement"
  | "event";

export const REACTION_EMOJI: Record<ReactionKind, string> = {
  fire: "🔥",
  flex: "💪",
  clap: "👏",
  strong: "💯",
};

/** One reaction per post — keep the feed simple (tap fire / “did it”). */
export const PRIMARY_REACTIONS: ReactionKind[] = ["fire"];

export interface CommunityAuthor {
  profile_id: string | null;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  role: CommunityRole;
  verified: boolean;
}

export interface WorkoutSummary {
  title?: string;
  duration_min?: number;
  volume?: number;
  streak?: number;
  pr?: string;
}

export interface CommunityPost {
  id: string;
  kind: PostKind;
  body: string | null;
  media_urls: string[];
  workout_summary?: WorkoutSummary | null;
  pinned: boolean;
  status: string;
  author: CommunityAuthor;
  reaction_counts: Record<ReactionKind, number>;
  reaction_count: number;
  my_reactions: ReactionKind[];
  comment_count: number;
  created_at: string;
}

export interface CommunityChannel {
  key: ChannelKey;
  name: string;
  description: string | null;
  icon: string | null;
  is_read_only: boolean;
  post_min_role: "member" | "staff";
}

export interface CommunityEvent {
  id: string;
  title: string;
  host_names: string | null;
  description: string | null;
  starts_at: string | null;
  access: "free" | "paid";
  status: "scheduled" | "live" | "ended" | "canceled";
  join_url: string | null;
  replay_url: string | null;
}

export interface CommunityMe {
  member: {
    role: CommunityRole;
    status: string;
    interests: string[];
    joined_at: string | null;
  };
  total_members: number;
}

export type FunnelEvent =
  | "fab_impression"
  | "community_opened"
  | "joined"
  | "engaged"
  | "viewed_paid"
  | "checkout_started"
  | "converted";

// ─── HTTP ──────────────────────────────────────────────────────────────────

class CommunityApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "CommunityApiError";
    this.status = status;
  }
}

async function req<T>(
  path: string,
  accessToken: string | null | undefined,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: init?.body != null ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = (JSON.parse(raw).detail as string) || message;
    } catch {
      if (raw) message = raw;
    }
    throw new CommunityApiError(res.status, message);
  }
  return (await res.json()) as T;
}

// ─── Reads (with local seed fallback) ────────────────────────────────────────

export async function getCommunityChannels(
  accessToken: string | null,
): Promise<CommunityChannel[]> {
  try {
    const data = await req<{ channels: CommunityChannel[] }>(
      "/community/channels",
      accessToken,
    );
    return data.channels?.length ? data.channels : COMMUNITY_CHANNELS;
  } catch {
    return COMMUNITY_CHANNELS;
  }
}

export async function getCommunityMe(
  accessToken: string | null,
): Promise<CommunityMe> {
  try {
    return await req<CommunityMe>("/community/me", accessToken);
  } catch {
    return {
      member: { role: "member", status: "active", interests: [], joined_at: null },
      total_members: SEED_MEMBER_COUNT,
    };
  }
}

export async function getCommunityFeed(
  accessToken: string | null,
  channel: ChannelKey,
  limit = 40,
): Promise<CommunityPost[]> {
  try {
    const data = await req<{ posts: CommunityPost[] }>(
      `/community/feed?channel=${channel}&limit=${limit}`,
      accessToken,
    );
    return data.posts ?? [];
  } catch {
    return seedFeed(channel);
  }
}

export async function getCommunityEvents(
  accessToken: string | null,
): Promise<CommunityEvent[]> {
  try {
    const data = await req<{ events: CommunityEvent[] }>(
      "/community/events",
      accessToken,
    );
    return data.events?.length ? data.events : COMMUNITY_EVENTS_SEED;
  } catch {
    return COMMUNITY_EVENTS_SEED;
  }
}

// ─── Writes ──────────────────────────────────────────────────────────────────

export async function createCommunityPost(
  accessToken: string | null,
  input: {
    channel: ChannelKey;
    kind: PostKind;
    body: string;
    media_urls?: string[];
    workout_summary?: WorkoutSummary | null;
  },
): Promise<CommunityPost> {
  const data = await req<{ post: CommunityPost }>("/community/posts", accessToken, {
    method: "POST",
    body: {
      channel: input.channel,
      kind: input.kind,
      body: input.body,
      ...(input.media_urls?.length ? { media_urls: input.media_urls } : {}),
      ...(input.workout_summary ? { workout_summary: input.workout_summary } : {}),
    },
  });
  return data.post;
}

export async function reactToCommunityPost(
  accessToken: string | null,
  postId: string,
  kind: ReactionKind,
): Promise<{
  reacted: boolean;
  reaction_counts: Record<ReactionKind, number>;
  reaction_count: number;
  my_reactions: ReactionKind[];
}> {
  return req("/community/posts/" + postId + "/react", accessToken, {
    method: "POST",
    body: { kind },
  });
}

/** Fire-and-forget funnel tracking (FAB impression -> opened -> ... -> converted). */
export function trackCommunity(
  accessToken: string | null,
  name: FunnelEvent,
  meta: Record<string, unknown> = {},
): void {
  void req("/community/track", accessToken, {
    method: "POST",
    body: { name, meta },
  }).catch(() => {});
}

// ─── Local seed (mirrors sql/152_free_community.sql) ─────────────────────────

export const SEED_MEMBER_COUNT = 22431;

export const COMMUNITY_CHANNELS: CommunityChannel[] = [
  { key: "general", name: "General", description: "Training talk, questions, memes, and community chat.", icon: "chatbubbles-outline", is_read_only: false, post_min_role: "member" },
  { key: "wins", name: "Wins", description: "PRs, physique updates, streaks, and progress.", icon: "trophy-outline", is_read_only: false, post_min_role: "member" },
  { key: "questions", name: "Questions", description: "Ask anything. Creators and coaches jump in with answers.", icon: "help-circle-outline", is_read_only: false, post_min_role: "member" },
  { key: "events", name: "Events", description: "Webinars, live calls, challenges, and creator appearances.", icon: "calendar-outline", is_read_only: true, post_min_role: "staff" },
  { key: "getting_started", name: "Getting Started", description: "How the community works and what to post.", icon: "sparkles-outline", is_read_only: true, post_min_role: "staff" },
];

function minsAgo(mins: number): string {
  return new Date(Date.now() - mins * 60_000).toISOString();
}

function seedAuthor(
  name: string,
  handle: string,
  role: CommunityRole,
): CommunityAuthor {
  return {
    profile_id: null,
    name,
    handle,
    avatar_url: null,
    role,
    verified: role !== "member",
  };
}

function seedPost(p: {
  id: string;
  kind: PostKind;
  body: string;
  author: CommunityAuthor;
  ageMin: number;
  pinned?: boolean;
  status?: string;
  reactions?: Partial<Record<ReactionKind, number>>;
  comments?: number;
  workout?: WorkoutSummary;
}): CommunityPost {
  const counts: Record<ReactionKind, number> = {
    fire: p.reactions?.fire ?? 0,
    flex: p.reactions?.flex ?? 0,
    clap: p.reactions?.clap ?? 0,
    strong: p.reactions?.strong ?? 0,
  };
  return {
    id: p.id,
    kind: p.kind,
    body: p.body,
    media_urls: [],
    workout_summary: p.workout ?? null,
    pinned: p.pinned ?? false,
    status: p.status ?? "open",
    author: p.author,
    reaction_counts: counts,
    reaction_count: counts.fire + counts.flex + counts.clap + counts.strong,
    my_reactions: [],
    comment_count: p.comments ?? 0,
    created_at: minsAgo(p.ageMin),
  };
}

const FITFO = seedAuthor("FitFo Team", "fitfo", "staff");
const JACOB = seedAuthor("Jacob", "coachjacob", "coach");
const NUNO = seedAuthor("Nuno", "coachnuno", "coach");

const SEED_BY_CHANNEL: Record<ChannelKey, CommunityPost[]> = {
  getting_started: [
    seedPost({
      id: "seed_welcome",
      kind: "announcement",
      pinned: true,
      author: FITFO,
      ageMin: 4320,
      reactions: { fire: 214, clap: 96 },
      comments: 38,
      body: "Welcome to the FitFo Community. This is your space to talk training, share wins, ask anything, and cheer each other on. Post a workout, drop a PR, or just say hey. Community posts are not medical advice — for personalized programming, check out coaching.",
    }),
  ],
  general: [
    seedPost({
      id: "seed_wod",
      kind: "workout",
      pinned: true,
      author: FITFO,
      ageMin: 90,
      reactions: { fire: 186 },
      comments: 24,
      body: "Workout of the day. Hit it, then tap 🔥 so the community sees who’s training.",
      workout: {
        title: "Full body strength",
        duration_min: 45,
        volume: 12400,
      },
    }),
    seedPost({
      id: "seed_creator_1",
      kind: "text",
      author: NUNO,
      ageMin: 60,
      reactions: { fire: 128 },
      comments: 14,
      body: "Reminder: progress isn't linear. Show up, log the set, let the average do the work. Proud of everyone grinding this week.",
    }),
    seedPost({
      id: "seed_general_1",
      kind: "text",
      author: seedAuthor("Marcus D.", "marcusd", "member"),
      ageMin: 180,
      reactions: { fire: 12 },
      comments: 4,
      body: "Been using FitFo for 3 months and my consistency has never been better. This community is the push I needed.",
    }),
  ],
  wins: [
    seedPost({
      id: "seed_win_1",
      kind: "pr",
      author: seedAuthor("Priya S.", "priyalifts", "member"),
      ageMin: 95,
      reactions: { fire: 87, flex: 41, clap: 22 },
      comments: 11,
      body: "New bench PR today — 225 x 3 🔥 Two years ago I couldn't do 135. Trust the process.",
      workout: { title: "Push Day A", duration_min: 52, volume: 14200, streak: 12, pr: "Bench 225×3" },
    }),
  ],
  questions: [
    seedPost({
      id: "seed_q_1",
      kind: "question",
      author: seedAuthor("Jordan T.", "jordant", "member"),
      ageMin: 240,
      reactions: { fire: 6 },
      comments: 2,
      body: "How many rest days should I take on a 5-day split? Feeling a little cooked by Friday.",
    }),
    seedPost({
      id: "seed_q_1_answer",
      kind: "text",
      author: JACOB,
      ageMin: 230,
      status: "answered",
      reactions: { fire: 33, clap: 19 },
      comments: 5,
      body: "Great question — if Friday feels rough, your volume is probably creeping up faster than recovery. Try 4 hard days + 1 lighter pump day before adding a full rest day. Happy to go deeper if you join the coaching community.",
    }),
  ],
  events: [],
};

export function seedFeed(channel: ChannelKey): CommunityPost[] {
  return SEED_BY_CHANNEL[channel] ?? [];
}

export const COMMUNITY_EVENTS_SEED: CommunityEvent[] = [
  {
    id: "seed_event_1",
    title: "Building Your First Real Program — Live Q&A",
    host_names: "Jacob & Nuno",
    description:
      "Bring your questions on splits, progression, and staying consistent. Paid coaching members can submit questions in advance and get priority answers.",
    starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    access: "free",
    status: "scheduled",
    join_url: null,
    replay_url: null,
  },
];
