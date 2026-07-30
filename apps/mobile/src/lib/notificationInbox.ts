import AsyncStorage from "@react-native-async-storage/async-storage";

import type { AppTab } from "../types";
import { COACHING_CHAT_NOTIFICATION_KIND, normalizeCoachingChatKind } from "./coachingChatNotifications";

const KEY_PREFIX = "@fitfo:notification-inbox";
const MAX_INBOX_ITEMS = 100;
const WELCOME_DEDUPE_KEY = "welcome-inbox-v1";

const INGESTION_READY_NOTIFICATION_KIND = "ingestion-ready";
const ENGAGEMENT_NOTIFICATION_KIND = "engagement";
const FRIEND_LIVE_NOTIFICATION_KIND = "friend-live";
const FRIEND_PASSED_NOTIFICATION_KIND = "friend-passed";
const FRIEND_CHALLENGE_NOTIFICATION_KIND = "friend-challenge";
const FRIEND_WORKOUT_TOGETHER_NOTIFICATION_KIND = "friend-workout-together";
const FRIEND_REQUEST_NOTIFICATION_KIND = "friend-request";
const FRIEND_DM_NOTIFICATION_KIND = "friend-dm";
const POST_WORKOUT_RECOVERY_NOTIFICATION_KIND = "post-workout-recovery";
const TRIAL_PRE_CHARGE_NOTIFICATION_KIND = "trial-pre-charge-48h";
const TRIAL_CONVERTED_NOTIFICATION_KIND = "trial-converted";
const V2_LAUNCH_WINBACK_NOTIFICATION_KIND = "v2-launch-winback";
const V2_LAUNCH_BROADCAST_NOTIFICATION_KIND = "v2-launch-broadcast";
const COACHING_FIRST_STREAM_NOTIFICATION_KIND = "coaching-first-stream-coaching20";
const COACHING_ONE_WEEK_NOTIFICATION_KIND = "coaching-stream-1week-offer";
const COACHING_LOG_REMINDER_NOTIFICATION_KIND = "coaching-log-reminder";
const COACHING_PLANS_WELCOME_NOTIFICATION_KIND = "coaching-plans-welcome";

// Community social pushes (reactions/comments/replies on a friend's feed post).
export const COMMUNITY_REACTION_KIND = "community-reaction";
export const COMMUNITY_COMMENT_KIND = "community-comment";
export const COMMUNITY_REPLY_KIND = "community-reply";
export const COMMUNITY_COMMENT_REACTION_KIND = "community-comment-reaction";

type EngagementNotificationScreen = "import" | "workouts" | "library" | "coach";

export type InboxNotificationCategory = "social" | "coach" | "system" | "workout";

export type InboxNotificationAction =
  | { type: "tab"; tab: AppTab }
  | { type: "saved_library" }
  | { type: "import"; jobId?: string | null }
  | { type: "add_workout" }
  | { type: "coaching" }
  | { type: "coaching_chat"; coachId: string; chatKind: string }
  | { type: "creator_workouts" }
  | { type: "leaderboard" }
  | { type: "recovery" }
  | { type: "settings" }
  | { type: "community_post"; postId: string; commentId?: string | null }
  | { type: "none" };

export interface InboxNotification {
  id: string;
  category: InboxNotificationCategory;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  action: InboxNotificationAction;
  dedupeKey?: string | null;
}

function storageKey(userId: string): string {
  return `${KEY_PREFIX}:${userId.trim()}`;
}

function sortInbox(items: InboxNotification[]): InboxNotification[] {
  return [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

/** Drop em dashes from inbox copy (prefer plain punctuation). */
export function scrubNotificationCopy(text: string): string {
  let next = text.trim();
  const strippedYoMdash = /^Yo\s*\u2014\s*/i.test(next);
  next = next
    .replace(/^Yo\s*\u2014\s*/i, "")
    .replace(/\s*\u2014\s*/g, ". ")
    .replace(/\u2014/g, ".")
    .replace(/\.\s+\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (strippedYoMdash && next) {
    next = next.charAt(0).toUpperCase() + next.slice(1);
  }
  return next;
}

function normalizeInboxItem(item: InboxNotification): InboxNotification {
  return {
    ...item,
    title: scrubNotificationCopy(item.title ?? ""),
    body: scrubNotificationCopy(item.body ?? ""),
  };
}

export async function readInboxNotifications(
  userId: string,
): Promise<InboxNotification[]> {
  const trimmed = userId.trim();
  if (!trimmed) return [];
  try {
    const raw = await AsyncStorage.getItem(storageKey(trimmed));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return sortInbox(
      (parsed as InboxNotification[]).map(normalizeInboxItem),
    );
  } catch {
    return [];
  }
}

export async function writeInboxNotifications(
  userId: string,
  items: InboxNotification[],
): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) return;
  try {
    await AsyncStorage.setItem(
      storageKey(trimmed),
      JSON.stringify(sortInbox(items).slice(0, MAX_INBOX_ITEMS)),
    );
  } catch {
    // best-effort
  }
}

export async function upsertInboxNotification(
  userId: string,
  item: Omit<InboxNotification, "createdAt" | "readAt"> & {
    createdAt?: string;
    readAt?: string | null;
  },
): Promise<InboxNotification[]> {
  const trimmed = userId.trim();
  if (!trimmed) return [];

  const current = await readInboxNotifications(trimmed);
  const dedupeKey = item.dedupeKey?.trim() || item.id;
  if (dedupeKey && current.some((row) => (row.dedupeKey ?? row.id) === dedupeKey)) {
    return current;
  }

  const nextItem: InboxNotification = normalizeInboxItem({
    id: item.id,
    category: item.category,
    title: item.title.trim(),
    body: item.body.trim(),
    action: item.action,
    dedupeKey: item.dedupeKey ?? null,
    createdAt: item.createdAt ?? new Date().toISOString(),
    readAt: item.readAt ?? null,
  });

  const next = sortInbox([nextItem, ...current]).slice(0, MAX_INBOX_ITEMS);
  await writeInboxNotifications(trimmed, next);
  return next;
}

export async function markInboxNotificationRead(
  userId: string,
  notificationId: string,
): Promise<InboxNotification[]> {
  const trimmed = userId.trim();
  if (!trimmed) return [];

  const now = new Date().toISOString();
  const current = await readInboxNotifications(trimmed);
  const next = current.map((item) =>
    item.id === notificationId && !item.readAt ? { ...item, readAt: now } : item,
  );
  await writeInboxNotifications(trimmed, next);
  return next;
}

export async function markAllInboxNotificationsRead(
  userId: string,
): Promise<InboxNotification[]> {
  const trimmed = userId.trim();
  if (!trimmed) return [];

  const now = new Date().toISOString();
  const current = await readInboxNotifications(trimmed);
  const next = current.map((item) =>
    item.readAt ? item : { ...item, readAt: now },
  );
  await writeInboxNotifications(trimmed, next);
  return next;
}

export function countUnreadInboxNotifications(items: InboxNotification[]): number {
  return items.filter((item) => !item.readAt).length;
}

export async function ensureWelcomeInboxNotification(
  userId: string,
): Promise<InboxNotification[]> {
  return upsertInboxNotification(userId, {
    id: WELCOME_DEDUPE_KEY,
    dedupeKey: WELCOME_DEDUPE_KEY,
    category: "system",
    title: "Your notification center is ready",
    body: "Workout updates, coach activity, and product announcements will appear here.",
    action: { type: "tab", tab: "saved" },
  });
}

function engagementScreenToAction(
  screen?: EngagementNotificationScreen | null,
): InboxNotificationAction {
  switch (screen) {
    case "import":
      return { type: "add_workout" };
    case "library":
      return { type: "saved_library" };
    case "coach":
      return { type: "tab", tab: "coach" };
    case "workouts":
    default:
      return { type: "tab", tab: "saved" };
  }
}

function communityFallbackTitle(kind: string): string {
  switch (kind) {
    case COMMUNITY_COMMENT_KIND:
      return "New comment";
    case COMMUNITY_REPLY_KIND:
      return "New reply";
    case COMMUNITY_REACTION_KIND:
    case COMMUNITY_COMMENT_REACTION_KIND:
    default:
      return "New reaction";
  }
}

export function inboxItemFromPushPayload(args: {
  title?: string | null;
  body?: string | null;
  data?: Record<string, unknown> | null;
}): Omit<InboxNotification, "createdAt" | "readAt"> | null {
  const data = args.data ?? {};
  const kind = typeof data.kind === "string" ? data.kind : null;
  if (!kind) return null;

  const title = scrubNotificationCopy(args.title?.trim() || "Fitfo");
  const body = scrubNotificationCopy(args.body?.trim() || "");

  if (kind === INGESTION_READY_NOTIFICATION_KIND) {
    const jobId = typeof data.jobId === "string" ? data.jobId.trim() : "";
    return {
      id: jobId ? `import-${jobId}` : `import-${Date.now()}`,
      dedupeKey: jobId ? `import-${jobId}` : undefined,
      category: "workout",
      title: title || "Your workout's ready",
      body: body || "Your workout is ready to save.",
      action: { type: "import", jobId: jobId || null },
    };
  }

  if (kind === ENGAGEMENT_NOTIFICATION_KIND) {
    const screen =
      typeof data.screen === "string"
        ? (data.screen as EngagementNotificationScreen)
        : null;
    const subKind = typeof data.subKind === "string" ? data.subKind : kind;
    return {
      id: `engagement-${subKind}-${Date.now()}`,
      dedupeKey: `engagement-${subKind}`,
      category: "system",
      title,
      body,
      action: engagementScreenToAction(screen),
    };
  }

  if (
    kind === V2_LAUNCH_WINBACK_NOTIFICATION_KIND ||
    kind === V2_LAUNCH_BROADCAST_NOTIFICATION_KIND
  ) {
    return {
      id: `feature-${kind}`,
      dedupeKey: kind,
      category: "system",
      title: title || "New in Fitfo",
      body: body || "New in Fitfo. Check it out.",
      action: { type: "tab", tab: "saved" },
    };
  }

  if (
    kind === COACHING_FIRST_STREAM_NOTIFICATION_KIND ||
    kind === COACHING_ONE_WEEK_NOTIFICATION_KIND
  ) {
    return {
      id: `coaching-stream-${kind}`,
      dedupeKey: kind,
      category: "system",
      title: title || "Thanks for joining your first stream",
      body: body || "Open for a special offer on FitFo Pro.",
      action: { type: "settings" },
    };
  }

  if (kind === TRIAL_PRE_CHARGE_NOTIFICATION_KIND) {
    return {
      id: "trial-pre-charge",
      dedupeKey: "trial-pre-charge",
      category: "system",
      title: title || "Trial ending soon",
      body: body || "Review your subscription before renewal.",
      action: { type: "settings" },
    };
  }

  if (kind === TRIAL_CONVERTED_NOTIFICATION_KIND) {
    return {
      id: "trial-converted",
      dedupeKey: "trial-converted",
      category: "system",
      title: title || "Welcome to Fitfo Pro",
      body: body || "Your subscription is active.",
      action: { type: "none" },
    };
  }

  if (
    kind === FRIEND_LIVE_NOTIFICATION_KIND ||
    kind === FRIEND_PASSED_NOTIFICATION_KIND ||
    kind === FRIEND_CHALLENGE_NOTIFICATION_KIND ||
    kind === FRIEND_WORKOUT_TOGETHER_NOTIFICATION_KIND ||
    kind === FRIEND_REQUEST_NOTIFICATION_KIND
  ) {
    const friendUserId =
      typeof data.friendUserId === "string" ? data.friendUserId.trim() : "";
    const dedupeKey =
      typeof data.dedupeKey === "string" && data.dedupeKey.trim()
        ? data.dedupeKey.trim()
        : null;
    return {
      id: dedupeKey ?? `${kind}-${friendUserId || "friend"}-${Date.now()}`,
      dedupeKey,
      category: "social",
      title: title || "Friend activity",
      body,
      action: { type: "leaderboard" },
    };
  }

  if (kind === FRIEND_DM_NOTIFICATION_KIND) {
    const friendUserId =
      typeof data.friendUserId === "string" ? data.friendUserId.trim() : "";
    return {
      id: `${kind}-${friendUserId || "friend"}-${Date.now()}`,
      dedupeKey: null,
      category: "social",
      title: title || "New message",
      body,
      // No dedicated DM deep-link yet; route to the feed tab for now.
      // Follow-up: add a DM-thread action variant once the DM screen
      // supports deep links.
      action: { type: "tab", tab: "feed" },
    };
  }

  if (
    kind === COMMUNITY_REACTION_KIND ||
    kind === COMMUNITY_COMMENT_KIND ||
    kind === COMMUNITY_REPLY_KIND ||
    kind === COMMUNITY_COMMENT_REACTION_KIND
  ) {
    const postId = typeof data.postId === "string" ? data.postId.trim() : "";
    const commentId =
      typeof data.commentId === "string" ? data.commentId.trim() : "";
    const rawDedupeKey =
      typeof data.dedupeKey === "string" && data.dedupeKey.trim()
        ? data.dedupeKey.trim()
        : null;
    // Backend always sends dedupeKey for these kinds; synthesize a stable
    // (content-based, not time-based) one defensively if it's ever missing
    // so repeat delivery of the same malformed payload still dedupes.
    const dedupeKey =
      rawDedupeKey ?? `${kind}-${postId || "post"}-${commentId || "root"}`;
    const rawTitle = args.title?.trim();
    return {
      id: rawDedupeKey ?? `${kind}-${postId || "post"}-${Date.now()}`,
      dedupeKey,
      category: "social",
      title: rawTitle ? title : communityFallbackTitle(kind),
      body,
      action: postId
        ? { type: "community_post", postId, commentId: commentId || null }
        : { type: "tab", tab: "feed" },
    };
  }

  if (kind === POST_WORKOUT_RECOVERY_NOTIFICATION_KIND) {
    const workoutId =
      typeof data.workoutId === "string" ? data.workoutId.trim() : "";
    const slot = typeof data.slot === "string" ? data.slot : "soon";
    return {
      id: workoutId
        ? `recovery-${workoutId}-${slot}`
        : `recovery-${slot}-${Date.now()}`,
      dedupeKey: workoutId ? `recovery-${workoutId}-${slot}` : undefined,
      category: "workout",
      title: title || "Recovery tip",
      body: body || "Stretch, hydrate, and refuel after your session.",
      action: { type: "recovery" },
    };
  }

  if (kind === COACHING_LOG_REMINDER_NOTIFICATION_KIND) {
    return {
      id: `coaching-log-reminder-${Date.now()}`,
      dedupeKey: "coaching-log-reminder",
      category: "workout",
      title: title || "Log today's workout",
      body: body || "Log your workout so your coach can see your progress.",
      action: { type: "tab", tab: "saved" },
    };
  }

  if (kind === COACHING_PLANS_WELCOME_NOTIFICATION_KIND) {
    return {
      id: "coaching-plans-welcome",
      dedupeKey: "coaching-plans-welcome",
      category: "coach",
      title: title || "Coaching plans are here 🔥",
      body:
        body ||
        "Check out coaching plans from the creators who brought you here.",
      action: { type: "coaching" },
    };
  }

  if (kind === COACHING_CHAT_NOTIFICATION_KIND) {
    const coachId = typeof data.coachId === "string" ? data.coachId.trim() : "";
    const rawChatKind = typeof data.chatKind === "string" ? data.chatKind.trim() : "";
    const chatKind = normalizeCoachingChatKind(rawChatKind);
    const messageId = typeof data.messageId === "string" ? data.messageId.trim() : "";
    return {
      id: messageId ? `chat-${coachId}-${chatKind}-${messageId}` : `chat-${coachId}-${Date.now()}`,
      dedupeKey: messageId ? `chat-${coachId}-${chatKind}-${messageId}` : undefined,
      category: "coach",
      title: title || "Coach",
      body: body || "Sent a message",
      action: { type: "coaching_chat", coachId, chatKind },
    };
  }

  return {
    id: `push-${kind}-${Date.now()}`,
    dedupeKey: kind,
    category: "system",
    title,
    body,
    action: { type: "none" },
  };
}

export function inboxItemFromWorkoutReady(args: {
  title: string;
  body: string;
  jobId: string;
}): Omit<InboxNotification, "createdAt" | "readAt"> {
  const jobId = args.jobId.trim();
  return {
    id: `import-${jobId}`,
    dedupeKey: `import-${jobId}`,
    category: "workout",
    title: args.title.trim() || "Your workout is ready",
    body: args.body.trim(),
    action: { type: "import", jobId },
  };
}
