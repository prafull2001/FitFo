/**
 * Direct message API client — private 1:1 threads between friends.
 *
 * Talks to `/dm/*` (apps/api/app/routers/direct_messages.py). Distinct from
 * `lib/community.ts`'s global chat room and from the coaching chat: this is the
 * member-to-member channel, and it requires a mutual friend link on both ends.
 */

import { getApiBaseUrl } from "./api";

export interface DmUser {
  user_id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
  location_label: string | null;
}

export interface DmThread {
  id: string;
  other_user: DmUser;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_mine: boolean;
  unread_count: number;
  created_at: string | null;
}

export interface DmMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  body: string;
  mine: boolean;
  created_at: string;
}

export interface DmInbox {
  threads: DmThread[];
  unread_total: number;
}

export interface DmThreadPage {
  thread: DmThread;
  /** Oldest-first, ready to render top-to-bottom. */
  messages: DmMessage[];
  has_more: boolean;
}

export type DmReportReason =
  | "spam"
  | "harassment"
  | "hate"
  | "nsfw"
  | "other";

export class DmApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DmApiError";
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
    throw new DmApiError(res.status, message);
  }
  return (await res.json()) as T;
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export async function getDmThreads(
  accessToken: string | null,
  limit = 60,
): Promise<DmInbox> {
  return req<DmInbox>(`/dm/threads?limit=${limit}`, accessToken);
}

/** Badge count for the Messages tab. Never throws — returns 0 on failure. */
export async function getDmUnreadTotal(
  accessToken: string | null,
): Promise<number> {
  if (!accessToken) return 0;
  try {
    const data = await req<{ unread_total: number }>("/dm/unread", accessToken);
    return data.unread_total ?? 0;
  } catch {
    return 0;
  }
}

export async function getDmMessages(
  accessToken: string | null,
  threadId: string,
  opts?: { before?: string; limit?: number },
): Promise<DmThreadPage> {
  const qs = new URLSearchParams();
  if (opts?.before) qs.set("before", opts.before);
  if (opts?.limit != null) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs}` : "";
  return req<DmThreadPage>(
    `/dm/threads/${encodeURIComponent(threadId)}/messages${suffix}`,
    accessToken,
  );
}

// ─── Writes ──────────────────────────────────────────────────────────────────

/** Open (or fetch) the thread with a friend without sending anything yet. */
export async function openDmThread(
  accessToken: string | null,
  toUserId: string,
): Promise<DmThreadPage> {
  return req<DmThreadPage>("/dm/threads", accessToken, {
    method: "POST",
    body: { to_user_id: toUserId },
  });
}

/**
 * Send a message. Pass `threadId` for an existing conversation, or `toUserId`
 * to open one and send in a single round trip.
 */
export async function sendDmMessage(
  accessToken: string | null,
  input: { body: string; threadId?: string | null; toUserId?: string | null },
): Promise<{ message: DmMessage; thread_id: string; recipient_id: string }> {
  return req("/dm/messages", accessToken, {
    method: "POST",
    body: {
      body: input.body,
      ...(input.threadId ? { thread_id: input.threadId } : {}),
      ...(input.toUserId ? { to_user_id: input.toUserId } : {}),
    },
  });
}

export async function markDmThreadRead(
  accessToken: string | null,
  threadId: string,
): Promise<{ ok: boolean; thread_id: string }> {
  return req(`/dm/threads/${encodeURIComponent(threadId)}/read`, accessToken, {
    method: "POST",
  });
}

/** Clear the thread from your own inbox. The other side keeps their copy. */
export async function hideDmThread(
  accessToken: string | null,
  threadId: string,
): Promise<{ ok: boolean; thread_id: string }> {
  return req(`/dm/threads/${encodeURIComponent(threadId)}`, accessToken, {
    method: "DELETE",
  });
}

export async function deleteDmMessage(
  accessToken: string | null,
  messageId: string,
): Promise<{ ok: boolean; message_id: string }> {
  return req(`/dm/messages/${encodeURIComponent(messageId)}`, accessToken, {
    method: "DELETE",
  });
}

export async function reportDmMessage(
  accessToken: string | null,
  messageId: string,
  reason: DmReportReason = "other",
  note?: string,
): Promise<{ ok: boolean; message_id: string }> {
  return req(
    `/dm/messages/${encodeURIComponent(messageId)}/report`,
    accessToken,
    {
      method: "POST",
      body: { reason, ...(note?.trim() ? { note: note.trim() } : {}) },
    },
  );
}

// ─── Display helpers ─────────────────────────────────────────────────────────

export function dmUserLabel(user: DmUser | null | undefined): string {
  const username = user?.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return user?.full_name?.trim() || "FitFo Member";
}

export function dmUserInitials(user: DmUser | null | undefined): string {
  const username = user?.username?.trim()?.replace(/^@/, "");
  if (username) return username.slice(0, 2).toUpperCase();
  const full = user?.full_name?.trim();
  if (full) {
    return full
      .split(/\s+/)
      .map((part) => part[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }
  return "F";
}

/** Map API errors to copy that makes sense in the Messages tab. */
export function formatDmError(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes("dm_threads") || lower.includes("migration required")) {
    return "Messages aren't set up on the server yet. Run sql/210_viral_social_feed.sql, then redeploy the API.";
  }
  return trimmed || "Couldn't load messages.";
}
