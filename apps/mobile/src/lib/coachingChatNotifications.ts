import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";

import {
  getClientChatConfig,
  getCoachingChatSnapshot,
  type CoachingChatKind,
  type CoachingChatSnapshotChannel,
} from "./api";
import { requestNotificationPermission } from "./notifications";
import { isCoachingChatMuted } from "./coachingChatMute";

export const COACHING_CHAT_NOTIFICATION_KIND = "coaching-chat";

const STORAGE_PREFIX = "@fitfo:chat-notif-seen";

function storageKey(userId: string, coachId: string, kind: string): string {
  return `${STORAGE_PREFIX}:${userId}:${coachId}:${kind}`;
}

let activeCoachingChat: { coachId: string; kind: CoachingChatKind } | null = null;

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
  try {
    await AsyncStorage.setItem(storageKey(userId, coachId, kind), messageId);
  } catch {
    // best-effort
  }
}

async function readSeenMessageId(
  userId: string,
  coachId: string,
  kind: string,
): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(storageKey(userId, coachId, kind));
  } catch {
    return null;
  }
}

async function presentChatNotification(channel: CoachingChatSnapshotChannel): Promise<void> {
  const granted = await requestNotificationPermission();
  if (!granted) {
    return;
  }
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: channel.room_title,
        body: `${channel.author_name}: ${channel.preview}`,
        sound: "default",
        data: {
          kind: COACHING_CHAT_NOTIFICATION_KIND,
          coachId: channel.coach_id,
          chatKind: channel.kind,
          messageId: channel.message_id,
        },
      },
      trigger: null,
    });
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
  const kind = (rawKind === "community" ? "general" : rawKind) as CoachingChatKind;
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

export async function syncCoachingChatNotifications(args: {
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

      const normalizedKind =
        channel.kind === "community" ? "general" : (channel.kind as CoachingChatKind);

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
      if (!seenId) {
        await markCoachingChatSeen(
          userId,
          channel.coach_id,
          normalizedKind,
          channel.message_id,
        );
        continue;
      }

      await presentChatNotification(channel);
      await markCoachingChatSeen(userId, channel.coach_id, normalizedKind, channel.message_id);
    }
  } catch {
    // polling is best-effort
  }
}
