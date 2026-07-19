import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getClientChatConfig,
  getCoachingChatSnapshot,
  type CoachingChatKind,
} from "./api";
import { isCoachingChatMuted } from "./coachingChatMute";

export const COACHING_CHAT_NOTIFICATION_KIND = "coaching-chat";

const STORAGE_PREFIX = "@fitfo:chat-notif-seen";

function storageKey(userId: string, coachId: string, kind: string): string {
  return `${STORAGE_PREFIX}:${userId}:${coachId}:${kind}`;
}

export function normalizeCoachingChatKind(
  kind: CoachingChatKind | string,
): CoachingChatKind {
  return kind === "community" ? "general" : (kind as CoachingChatKind);
}

let activeCoachingChat: { coachId: string; kind: CoachingChatKind } | null = null;
let syncInFlight: Promise<void> | null = null;

export function setActiveCoachingChat(
  chat: { coachId: string; kind: CoachingChatKind } | null,
): void {
  activeCoachingChat = chat;
}

export async function markCoachingChatSeen(
  userId: string,
  coachId: string,
  kind: CoachingChatKind,
  messageId: string,
): Promise<void> {
  if (!userId || !coachId || !messageId) return;
  const normalizedKind = normalizeCoachingChatKind(kind);
  try {
    await AsyncStorage.setItem(storageKey(userId, coachId, normalizedKind), messageId);
  } catch {
    // best-effort
  }
}

async function readSeenMessageId(
  userId: string,
  coachId: string,
  kind: CoachingChatKind,
): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(storageKey(userId, coachId, normalizeCoachingChatKind(kind)));
  } catch {
    return null;
  }
}

/** Mark the active channel seen immediately when opening chat (before message load). */
export async function primeCoachingChatSeenFromSnapshot(args: {
  accessToken: string;
  userId: string;
  coachId: string;
  kind: CoachingChatKind;
}): Promise<void> {
  const { accessToken, userId, coachId, kind } = args;
  if (!accessToken || !userId || !coachId) {
    return;
  }
  const normalizedKind = normalizeCoachingChatKind(kind);
  try {
    const snapshot = await getCoachingChatSnapshot(accessToken);
    const channel = snapshot.channels.find(
      (row) =>
        row.coach_id === coachId && normalizeCoachingChatKind(row.kind) === normalizedKind,
    );
    if (channel?.message_id) {
      await markCoachingChatSeen(userId, coachId, normalizedKind, channel.message_id);
    }
  } catch {
    // best-effort
  }
}

export type CoachingChatNotificationOpen = {
  coachId: string;
  kind: CoachingChatKind;
};

export function parseCoachingChatNotificationData(
  data: Record<string, unknown> | null | undefined,
): CoachingChatNotificationOpen | null {
  if (!data || data.kind !== COACHING_CHAT_NOTIFICATION_KIND) {
    return null;
  }
  const coachId = typeof data.coachId === "string" ? data.coachId.trim() : "";
  const rawKind = typeof data.chatKind === "string" ? data.chatKind.trim() : "";
  const kind = normalizeCoachingChatKind(rawKind);
  if (!coachId || !kind) {
    return null;
  }
  return { coachId, kind };
}

export async function markCoachingChatSeenFromPush(
  userId: string,
  data: Record<string, unknown> | null | undefined,
): Promise<void> {
  const parsed = parseCoachingChatNotificationData(data);
  const messageId = typeof data?.messageId === "string" ? data.messageId.trim() : "";
  if (!parsed || !messageId || !userId) {
    return;
  }
  await markCoachingChatSeen(userId, parsed.coachId, parsed.kind, messageId);
}

async function syncCoachingChatNotificationsInner(args: {
  accessToken: string;
  userId: string;
  appIsActive: boolean;
}): Promise<void> {
  const { accessToken, userId, appIsActive } = args;
  const activeChat = activeCoachingChat;
  if (!accessToken || !userId) {
    return;
  }

  try {
    const config = await getClientChatConfig(accessToken);
    if (!config.enabled) {
      return;
    }

    const snapshot = await getCoachingChatSnapshot(accessToken);
    for (const channel of snapshot.channels) {
      if (!channel.message_id || channel.is_mine) {
        continue;
      }

      const normalizedKind = normalizeCoachingChatKind(channel.kind);

      if (await isCoachingChatMuted(userId, channel.coach_id, normalizedKind)) {
        await markCoachingChatSeen(userId, channel.coach_id, normalizedKind, channel.message_id);
        continue;
      }

      if (
        activeChat &&
        activeChat.coachId === channel.coach_id &&
        activeChat.kind === normalizedKind &&
        appIsActive
      ) {
        await markCoachingChatSeen(userId, channel.coach_id, normalizedKind, channel.message_id);
        continue;
      }

      const seenId = await readSeenMessageId(userId, channel.coach_id, normalizedKind);
      if (seenId === channel.message_id) {
        continue;
      }

      // Keep Direct coach DMs unread until the member opens the thread — Home
      // banner + Coach DM tab need that signal. Other channels sync seen via poll.
      if (normalizedKind === "direct") {
        continue;
      }

      // Server Expo push is the only alert path — polling just syncs seen state
      // so we never double-notify (remote push + local banner) for one message.
      await markCoachingChatSeen(userId, channel.coach_id, normalizedKind, channel.message_id);
    }
  } catch {
    // polling is best-effort
  }
}

/** Latest unread coach→member Direct DM for Home popup / Coach hub. */
export async function getUnreadCoachDirectDm(args: {
  accessToken: string;
  userId: string;
}): Promise<{
  coachId: string;
  coachName: string;
  preview: string;
  messageId: string;
} | null> {
  const { accessToken, userId } = args;
  if (!accessToken || !userId) {
    return null;
  }
  try {
    const snapshot = await getCoachingChatSnapshot(accessToken);
    for (const channel of snapshot.channels) {
      if (normalizeCoachingChatKind(channel.kind) !== "direct") {
        continue;
      }
      if (!channel.message_id || channel.is_mine) {
        continue;
      }
      if (await isCoachingChatMuted(userId, channel.coach_id, "direct")) {
        continue;
      }
      const seenId = await readSeenMessageId(userId, channel.coach_id, "direct");
      if (seenId === channel.message_id) {
        continue;
      }
      return {
        coachId: channel.coach_id,
        coachName: channel.coach_name || "Your coach",
        preview: channel.preview || "New message",
        messageId: channel.message_id,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export async function syncCoachingChatNotifications(args: {
  accessToken: string;
  userId: string;
  appIsActive: boolean;
}): Promise<void> {
  if (syncInFlight) {
    return syncInFlight;
  }
  syncInFlight = syncCoachingChatNotificationsInner(args).finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}
