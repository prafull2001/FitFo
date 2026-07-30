/**
 * Free community API client — the app-wide social layer opened from the home FAB.
 *
 * Talks to the `/community/*` endpoints (apps/api/app/routers/community.py).
 * Feed / events / membership always come from the API — no local fake posts.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import { getApiBaseUrl } from "./api";

/** ISO timestamp of the last time the user opened the community feed. */
const COMMUNITY_LAST_SEEN_KEY = "fitfo.community.lastSeenAt";
/** Channels that contribute to the home FAB unread badge. */
const UNREAD_CHANNELS: ChannelKey[] = ["wins"];
/** First-open fallback window when the user has never opened community. */
const FIRST_OPEN_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Three reactions, deliberately: hype, respect, encouragement. Small enough to
 * render inline on a card with no picker, and distinct enough that each count
 * actually means something. Must match the check constraint in
 * sql/210_viral_social_feed.sql and _REACTION_KINDS in services/community.py.
 */
export type ReactionKind = "fire" | "flex" | "clap";
export type CommunityRole = "member" | "creator" | "coach" | "staff" | "moderator";
export type ChannelKey =
  | "general"
  | "wins"
  | "questions"
  | "events"
  | "getting_started"
  /** Blended Feed + Wins stream — server-side merge, not a real channel row. */
  | "home";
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
};

/** Accessibility labels and the active-state caption. */
export const REACTION_LABEL: Record<ReactionKind, string> = {
  fire: "Fire",
  flex: "Respect",
  clap: "Nice work",
};

/** Display order on the card: hype, respect, encouragement. */
export const REACTION_ORDER: ReactionKind[] = ["fire", "flex", "clap"];

/** The kind a bare tap applies when the caller doesn't name one. */
export const DEFAULT_REACTION: ReactionKind = "fire";

/** Total across every kind — the single number shown beside the glyphs. */
export function totalReactionCount(
  counts: Partial<Record<ReactionKind, number>> | null | undefined,
): number {
  if (!counts) return 0;
  return REACTION_ORDER.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
}

export interface CommunityAuthor {
  profile_id: string | null;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  role: CommunityRole;
  verified: boolean;
}

export interface WorkoutSummaryLiftSet {
  weight?: number;
  unit?: "lb" | "kg" | string;
  reps?: number;
}

export interface WorkoutSummaryLift {
  name: string;
  sets: WorkoutSummaryLiftSet[];
}

export interface WorkoutSummary {
  title?: string;
  duration_min?: number;
  volume?: number;
  streak?: number;
  pr?: string;
  /** Pounds added vs prior max for the featured PR (Top PRs ranks on this). */
  pr_delta_lbs?: number;
  /** Prior max in pounds for the featured PR. */
  pr_prior_lbs?: number;
  /**
   * When set, the card is tappable and starts a Quick Start workout of this
   * focus (e.g. `"full_body"` for Workout of the Day).
   */
  focus?: string;
  /** Author's completed workout — tap card to open and do that session. */
  completed_workout_id?: string;
  /** Per-lift set log for Wins cards (what they actually did). */
  lifts?: WorkoutSummaryLift[];
  /** Cardio cards: normalized modality key, e.g. "run" / "incline_walk". */
  cardio_modality?: string;
  /** Cardio cards: distance covered, miles. */
  cardio_distance_mi?: number;
  /** Cardio cards: preformatted pace, e.g. "9:15 /mi". */
  cardio_pace_label?: string;
}

/** Format one completed set for Wins lift history, e.g. `225 lb × 3`. */
export function formatWorkoutSummarySet(set: WorkoutSummaryLiftSet): string {
  const parts: string[] = [];
  if (set.weight != null && Number.isFinite(set.weight) && set.weight > 0) {
    const unit = String(set.unit || "lb").toLowerCase() === "kg" ? "kg" : "lb";
    parts.push(`${set.weight} ${unit}`);
  }
  if (set.reps != null && Number.isFinite(set.reps) && set.reps > 0) {
    parts.push(`× ${Math.round(set.reps)}`);
  }
  return parts.join(" ");
}

/** Payload for starting a workout from a community feed card. */
export type CommunityWorkoutStartPayload = {
  summary: WorkoutSummary;
  authorProfileId: string | null;
};

/**
 * A general location pin on a post. Coordinates are coarsened server-side to a
 * ~1 km grid, so this is "which town", never "which building".
 */
export interface CommunityPlace {
  label: string | null;
  lat: number | null;
  lng: number | null;
}

export interface CommunityPost {
  id: string;
  kind: PostKind;
  body: string | null;
  media_urls: string[];
  workout_summary?: WorkoutSummary | null;
  place?: CommunityPlace | null;
  pinned: boolean;
  status: string;
  author: CommunityAuthor;
  reaction_counts: Record<ReactionKind, number>;
  reaction_count: number;
  my_reactions: ReactionKind[];
  comment_count: number;
  created_at: string;
}

export interface CommunityComment {
  id: string;
  post_id: string;
  parent_comment_id: string | null;
  body: string;
  author: CommunityAuthor;
  reaction_counts: Record<ReactionKind, number>;
  reaction_count: number;
  my_reactions: ReactionKind[];
  reply_count: number;
  replies: CommunityComment[];
  mine: boolean;
  created_at: string;
}

/** Who can see your location pin. */
export type LocationVisibility = "off" | "friends" | "community";

export interface MemberLocation {
  label: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  precision: "city" | "region";
  visibility: LocationVisibility;
  updated_at: string | null;
}

export interface MyLocationResponse {
  location: MemberLocation | null;
  prompt_dismissed: boolean;
}

export interface NearbyMember {
  user_id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
  location_label: string | null;
  distance_km: number;
  distance_label: string;
}

export interface NearbyCity {
  label: string;
  city: string | null;
  country: string | null;
  member_count: number;
}

export interface NearbyResponse {
  members: NearbyMember[];
  /** True when the viewer has no pin, so there is nothing to search around. */
  needs_location: boolean;
  radius_km: number;
  center: { lat: number; lng: number } | null;
  cities: NearbyCity[];
}

/**
 * Collapse legacy duplicate Wins cards (PR + streak for the same session)
 * into a single post. Prefers the PR card when both exist.
 */
export function dedupeWinsFeedPosts(posts: CommunityPost[]): CommunityPost[] {
  const byWorkout = new Map<string, CommunityPost[]>();
  for (const post of posts) {
    const workoutId = post.workout_summary?.completed_workout_id?.trim();
    if (!workoutId) {
      continue;
    }
    const group = byWorkout.get(workoutId) ?? [];
    group.push(post);
    byWorkout.set(workoutId, group);
  }

  const emitted = new Set<string>();
  const out: CommunityPost[] = [];
  for (const post of posts) {
    const workoutId = post.workout_summary?.completed_workout_id?.trim();
    if (!workoutId) {
      out.push(post);
      continue;
    }
    if (emitted.has(workoutId)) {
      continue;
    }
    emitted.add(workoutId);
    const group = byWorkout.get(workoutId) ?? [post];
    const best =
      group.find((row) => row.kind === "pr") ||
      group.find((row) => Boolean(row.workout_summary?.pr)) ||
      group[0];
    out.push(best);
  }
  return out;
}

export {
  isCommunityPrPost,
  parsePrLift,
  rankTopPrPosts,
  splitWinsFeedWithTopPrs,
} from "./communityTopPrs";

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
  /** False until the user explicitly joins (opening the feed does not join). */
  joined?: boolean;
  member: {
    role: CommunityRole;
    status: string;
    interests: string[];
    joined_at: string | null;
  } | null;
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

/**
 * Channel definitions matching the server schema. Used only when `/community/channels`
 * is unreachable so the tab bar still renders; not a content feed.
 */
export const COMMUNITY_CHANNELS: CommunityChannel[] = [
  { key: "general", name: "Feed", description: "Post your training, PRs, and progress.", icon: "people-outline", is_read_only: false, post_min_role: "member" },
  { key: "wins", name: "Wins", description: "Auto-celebrates PRs, volume bests, and streak milestones.", icon: "trophy-outline", is_read_only: true, post_min_role: "member" },
];

/** Channel members post into. `home` is a read-only blended view of both. */
export const MEMBER_POST_CHANNEL: ChannelKey = "general";

// ─── Reads ───────────────────────────────────────────────────────────────────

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
  return req<CommunityMe>("/community/me", accessToken);
}

/** Coerce API rows into the shape feed cards expect. */
function normalizeCommunityPost(post: CommunityPost): CommunityPost {
  // Derived from REACTION_ORDER rather than a hardcoded key list so changing
  // the palette in one place can't leave a stale zero-fill behind. The cast is
  // needed because a live API row may omit kinds the type declares as present
  // (older rows, or a server mid-deploy).
  const incoming = (post.reaction_counts ?? {}) as Partial<
    Record<ReactionKind, number>
  >;
  const reaction_counts = REACTION_ORDER.reduce(
    (acc, kind) => {
      acc[kind] = incoming[kind] ?? 0;
      return acc;
    },
    {} as Record<ReactionKind, number>,
  );
  // Drop any kind the server still sends that this build no longer renders.
  const my_reactions = (post.my_reactions ?? []).filter(
    (kind): kind is ReactionKind =>
      (REACTION_ORDER as string[]).includes(kind),
  );
  return {
    ...post,
    media_urls: post.media_urls ?? [],
    reaction_counts,
    reaction_count:
      post.reaction_count ?? totalReactionCount(reaction_counts),
    my_reactions,
    comment_count: post.comment_count ?? 0,
  };
}

async function fetchCommunityFeedPage(
  accessToken: string | null,
  channel: ChannelKey,
  limit: number,
  before?: string | null,
): Promise<CommunityPost[]> {
  const cursor = before?.trim()
    ? `&before=${encodeURIComponent(before.trim())}`
    : "";
  const data = await req<{ posts: CommunityPost[] }>(
    `/community/feed?channel=${channel}&limit=${limit}${cursor}`,
    accessToken,
  );
  return (data.posts ?? []).map(normalizeCommunityPost);
}

function mergeHomeFeedPages(
  general: CommunityPost[],
  wins: CommunityPost[],
  limit: number,
): CommunityPost[] {
  const merged = [...general, ...wins].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  const seen = new Set<string>();
  const unique: CommunityPost[] = [];
  for (const post of merged) {
    if (seen.has(post.id)) {
      continue;
    }
    seen.add(post.id);
    unique.push(post);
    if (unique.length >= limit) {
      break;
    }
  }
  return dedupeWinsFeedPosts(unique);
}

export async function getCommunityFeed(
  accessToken: string | null,
  channel: ChannelKey,
  limit = 40,
  options?: {
    /** created_at cursor — fetch posts strictly older than this (infinite scroll). */
    before?: string | null;
  },
): Promise<CommunityPost[]> {
  const before = options?.before ?? null;
  if (channel !== "home") {
    return fetchCommunityFeedPage(accessToken, channel, limit, before);
  }

  try {
    return await fetchCommunityFeedPage(accessToken, "home", limit, before);
  } catch (err) {
    // Older API builds don't know channel=home (404) or may 503 while 210 is
    // rolling out. Blend general + wins client-side instead of dead-ending the
    // whole Feed tab.
    const canFallback =
      err instanceof CommunityApiError &&
      (err.status === 404 || err.status === 422 || err.status === 503);
    if (!canFallback) {
      throw err;
    }
    const half = Math.max(1, Math.ceil(limit / 2));
    const [general, wins] = await Promise.all([
      fetchCommunityFeedPage(accessToken, "general", half, before).catch(
        () => [] as CommunityPost[],
      ),
      fetchCommunityFeedPage(accessToken, "wins", half, before).catch(
        () => [] as CommunityPost[],
      ),
    ]);
    if (general.length === 0 && wins.length === 0) {
      throw err;
    }
    return mergeHomeFeedPages(general, wins, limit);
  }
}

export async function getCommunityEvents(
  accessToken: string | null,
): Promise<CommunityEvent[]> {
  const data = await req<{ events: CommunityEvent[] }>(
    "/community/events",
    accessToken,
  );
  return data.events ?? [];
}

/** One message in the global free-community chat room. */
export interface CommunityChatMessage {
  id: string;
  body: string;
  created_at: string;
  mine: boolean;
  author: CommunityAuthor;
}

export interface CommunityChatPage {
  messages: CommunityChatMessage[];
  current_user_id: string;
  can_post: boolean;
  is_moderator?: boolean;
}

export type CommunityChatReportReason =
  | "spam"
  | "harassment"
  | "hate"
  | "nsfw"
  | "other";

export async function getCommunityChatMessages(
  accessToken: string | null,
  opts?: { before?: string; limit?: number },
): Promise<CommunityChatPage> {
  const qs = new URLSearchParams();
  if (opts?.before) qs.set("before", opts.before);
  if (opts?.limit != null) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs}` : "";
  return req<CommunityChatPage>(`/community/chat/messages${suffix}`, accessToken);
}

export async function sendCommunityChatMessage(
  accessToken: string | null,
  body: string,
): Promise<{ message: CommunityChatMessage; can_post: boolean; is_moderator?: boolean }> {
  return req("/community/chat/messages", accessToken, {
    method: "POST",
    body: { body },
  });
}

export async function deleteCommunityChatMessage(
  accessToken: string | null,
  messageId: string,
  reason?: string,
): Promise<{ ok: boolean; message_id: string }> {
  const qs = reason?.trim()
    ? `?reason=${encodeURIComponent(reason.trim())}`
    : "";
  return req(`/community/chat/messages/${encodeURIComponent(messageId)}${qs}`, accessToken, {
    method: "DELETE",
  });
}

export async function reportCommunityChatMessage(
  accessToken: string | null,
  messageId: string,
  reason: CommunityChatReportReason = "other",
  note?: string,
): Promise<{ ok: boolean; message_id: string }> {
  return req(
    `/community/chat/messages/${encodeURIComponent(messageId)}/report`,
    accessToken,
    {
      method: "POST",
      body: { reason, ...(note?.trim() ? { note: note.trim() } : {}) },
    },
  );
}

export async function setCommunityChatMemberStatus(
  accessToken: string | null,
  targetProfileId: string,
  status: "active" | "muted" | "banned",
): Promise<{ ok: boolean; profile_id: string; status: string }> {
  return req(
    `/community/chat/members/${encodeURIComponent(targetProfileId)}/status`,
    accessToken,
    {
      method: "POST",
      body: { status },
    },
  );
}

/** Map API errors to copy that makes sense on the Chat tab. */
export function formatCommunityChatError(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === "not found" ||
    lower.includes("community_chat_messages") ||
    lower.includes("migration required")
  ) {
    return "Chat isn't set up on the server yet. Run sql/176_community_chat.sql (and 177 for moderation), then redeploy the API.";
  }
  return trimmed || "Couldn't load chat.";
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
    /** Idempotency key — matches server auto-win seeds. */
    seed_key?: string | null;
    /** Optional general location pin ("training in Austin, TX"). */
    place?: { label?: string | null; lat?: number | null; lng?: number | null } | null;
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
      ...(input.seed_key?.trim() ? { seed_key: input.seed_key.trim() } : {}),
      ...(input.place ? { place: input.place } : {}),
    },
  });
  return data.post;
}

/**
 * Upload one feed-post image and return its public URL for `media_urls`.
 * Multipart, so it bypasses the JSON `req` helper.
 */
export async function uploadCommunityPhoto(
  accessToken: string | null,
  asset: { uri: string; mimeType?: string | null },
): Promise<string> {
  const mime = asset.mimeType?.trim() || "image/jpeg";
  const name =
    mime === "image/png" ? "post.png" : mime === "image/webp" ? "post.webp" : "post.jpg";
  const form = new FormData();
  form.append("file", {
    uri: asset.uri,
    name,
    type: mime,
  } as unknown as Blob);

  const res = await fetch(`${getApiBaseUrl()}/community/photo`, {
    method: "POST",
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: form,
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
  const data = (await res.json()) as { photo_url: string };
  return data.photo_url;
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

// ─── Comments ────────────────────────────────────────────────────────────────

export async function getCommunityComments(
  accessToken: string | null,
  postId: string,
  limit = 50,
): Promise<CommunityComment[]> {
  const data = await req<{ comments: CommunityComment[] }>(
    `/community/posts/${encodeURIComponent(postId)}/comments?limit=${limit}`,
    accessToken,
  );
  return data.comments ?? [];
}

export async function createCommunityComment(
  accessToken: string | null,
  postId: string,
  body: string,
  parentCommentId?: string | null,
): Promise<{ comment: CommunityComment; comment_count: number }> {
  return req(
    `/community/posts/${encodeURIComponent(postId)}/comments`,
    accessToken,
    {
      method: "POST",
      body: {
        body,
        ...(parentCommentId ? { parent_comment_id: parentCommentId } : {}),
      },
    },
  );
}

export async function deleteCommunityComment(
  accessToken: string | null,
  commentId: string,
): Promise<{ ok: boolean; comment_id: string; comment_count: number }> {
  return req(
    `/community/comments/${encodeURIComponent(commentId)}`,
    accessToken,
    { method: "DELETE" },
  );
}

export async function reactToCommunityComment(
  accessToken: string | null,
  commentId: string,
  kind: ReactionKind,
): Promise<{
  comment_id: string;
  reacted: boolean;
  reaction_counts: Record<ReactionKind, number>;
  reaction_count: number;
  my_reactions: ReactionKind[];
}> {
  return req(
    `/community/comments/${encodeURIComponent(commentId)}/react`,
    accessToken,
    { method: "POST", body: { kind } },
  );
}

// ─── Location pin + nearby ───────────────────────────────────────────────────

export async function getMyLocation(
  accessToken: string | null,
): Promise<MyLocationResponse> {
  return req<MyLocationResponse>("/community/location", accessToken);
}

export async function setMyLocation(
  accessToken: string | null,
  input: {
    label?: string | null;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    lat?: number | null;
    lng?: number | null;
    precision?: "city" | "region";
    visibility?: LocationVisibility;
  },
): Promise<MyLocationResponse> {
  return req<MyLocationResponse>("/community/location", accessToken, {
    method: "PUT",
    body: {
      ...(input.label != null ? { label: input.label } : {}),
      ...(input.city != null ? { city: input.city } : {}),
      ...(input.region != null ? { region: input.region } : {}),
      ...(input.country != null ? { country: input.country } : {}),
      ...(input.lat != null ? { lat: input.lat } : {}),
      ...(input.lng != null ? { lng: input.lng } : {}),
      precision: input.precision ?? "city",
      visibility: input.visibility ?? "community",
    },
  });
}

export async function setMyLocationVisibility(
  accessToken: string | null,
  visibility: LocationVisibility,
): Promise<MyLocationResponse> {
  return req<MyLocationResponse>("/community/location/visibility", accessToken, {
    method: "POST",
    body: { visibility },
  });
}

export async function clearMyLocation(
  accessToken: string | null,
): Promise<MyLocationResponse> {
  return req<MyLocationResponse>("/community/location", accessToken, {
    method: "DELETE",
  });
}

/** Stop prompting this member to add a location pin. */
export async function dismissLocationPrompt(
  accessToken: string | null,
): Promise<MyLocationResponse> {
  return req<MyLocationResponse>(
    "/community/location/dismiss-prompt",
    accessToken,
    { method: "POST" },
  );
}

export async function getNearbyMembers(
  accessToken: string | null,
  opts?: {
    lat?: number | null;
    lng?: number | null;
    radiusKm?: number;
    limit?: number;
  },
): Promise<NearbyResponse> {
  const qs = new URLSearchParams();
  if (opts?.lat != null) qs.set("lat", String(opts.lat));
  if (opts?.lng != null) qs.set("lng", String(opts.lng));
  if (opts?.radiusKm != null) qs.set("radius_km", String(opts.radiusKm));
  if (opts?.limit != null) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs}` : "";
  return req<NearbyResponse>(`/community/nearby${suffix}`, accessToken);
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

export async function markCommunityFeedSeen(
  at: Date = new Date(),
): Promise<void> {
  await AsyncStorage.setItem(COMMUNITY_LAST_SEEN_KEY, at.toISOString());
}

/**
 * Count new General + Wins posts since the user last opened community.
 * Excludes the viewer's own posts. Caps at 99 for the FAB badge.
 */
export async function fetchCommunityUnreadCount(
  accessToken: string | null,
  viewerProfileId?: string | null,
): Promise<number> {
  if (!accessToken) {
    return 0;
  }

  let lastSeenMs = 0;
  try {
    const raw = await AsyncStorage.getItem(COMMUNITY_LAST_SEEN_KEY);
    if (raw) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) {
        lastSeenMs = parsed;
      }
    }
  } catch {
    // ignore storage errors — fall through to lookback window
  }

  if (lastSeenMs <= 0) {
    lastSeenMs = Date.now() - FIRST_OPEN_LOOKBACK_MS;
  }

  const feeds = await Promise.all(
    UNREAD_CHANNELS.map((channel) =>
      getCommunityFeed(accessToken, channel, 40).catch(() => [] as CommunityPost[]),
    ),
  );

  const seenIds = new Set<string>();
  let count = 0;
  for (const posts of feeds) {
    for (const post of posts) {
      if (seenIds.has(post.id)) continue;
      seenIds.add(post.id);
      if (
        viewerProfileId &&
        post.author.profile_id &&
        post.author.profile_id === viewerProfileId
      ) {
        continue;
      }
      const created = Date.parse(post.created_at);
      if (!Number.isFinite(created) || created <= lastSeenMs) {
        continue;
      }
      count += 1;
    }
  }
  return Math.min(count, 99);
}
