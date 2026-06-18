import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachChatMessage, CoachConversation } from "../types";

const KEY_PREFIX = "@fitfo:coach-conversations";

function storageKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`;
}

export async function readCoachConversations(
  userId: string,
): Promise<CoachConversation[]> {
  const trimmed = userId.trim();
  if (!trimmed) return [];
  try {
    const raw = await AsyncStorage.getItem(storageKey(trimmed));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CoachConversation[]) : [];
  } catch {
    return [];
  }
}

export async function writeCoachConversations(
  userId: string,
  conversations: CoachConversation[],
): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) return;
  try {
    await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(conversations));
  } catch {
    // best-effort
  }
}

export function generateConversationTitle(
  messages: CoachChatMessage[],
  workoutTitle?: string,
  type: "workout" | "general" = "general",
): string {
  if (type === "workout" && workoutTitle?.trim()) {
    return workoutTitle.trim();
  }
  const firstUserMessage = messages.find((m) => m.role === "user");
  if (firstUserMessage?.content.trim()) {
    const text = firstUserMessage.content.trim().replace(/\s+/g, " ");
    return text.length <= 42 ? text : `${text.slice(0, 41)}…`;
  }
  const now = new Date();
  return `Chat – ${now.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export function makeLastMessagePreview(messages: CoachChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg && (msg.role === "user" || msg.role === "assistant") && msg.variant !== "feature_feedback") {
      const text = msg.content.trim().replace(/\s+/g, " ");
      return text.length <= 60 ? text : `${text.slice(0, 59)}…`;
    }
  }
  return "";
}
