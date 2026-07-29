import AsyncStorage from "@react-native-async-storage/async-storage";

import type { CoachChatMessage, CoachConversation } from "../types";
import { replaceEmDashes } from "./replaceEmDashes";

const KEY_PREFIX = "@fitfo:coach-conversations";

function storageKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`;
}

export function normalizeConversationTitle(title: string): string {
  const trimmed = title.trim();
  const chatDateMatch = trimmed.match(/^Chat\s*[\u2014\u2013-]\s*(.+)$/);
  if (chatDateMatch) {
    return `Chat - ${chatDateMatch[1].trim()}`;
  }
  return replaceEmDashes(trimmed);
}

export function isDefaultChatTitle(title: string): boolean {
  const trimmed = title.trim();
  return trimmed === "New chat" || /^Chat\s*[\u2014\u2013-]\s/.test(trimmed);
}

export function normalizeCoachConversations(
  conversations: CoachConversation[],
): CoachConversation[] {
  return conversations.map((conversation) => ({
    ...conversation,
    title: normalizeConversationTitle(conversation.title),
    lastMessagePreview: sanitizeCoachText(conversation.lastMessagePreview),
  }));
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
    const conversations = Array.isArray(parsed)
      ? (parsed as CoachConversation[])
      : [];
    const normalized = normalizeCoachConversations(conversations);
    if (JSON.stringify(normalized) !== JSON.stringify(conversations)) {
      void writeCoachConversations(trimmed, normalized);
    }
    return normalized;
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
    const normalized = normalizeCoachConversations(conversations);
    await AsyncStorage.setItem(storageKey(trimmed), JSON.stringify(normalized));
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
    const text = sanitizeCoachText(firstUserMessage.content.trim()).replace(/\s+/g, " ");
    return text.length <= 42 ? text : `${text.slice(0, 41)}…`;
  }
  const now = new Date();
  return `Chat - ${now.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export function sanitizeCoachText(text: unknown): string {
  if (typeof text !== "string") {
    if (text == null) return "";
    if (typeof text === "number" || typeof text === "boolean") {
      return replaceEmDashes(String(text));
    }
    return "";
  }
  return replaceEmDashes(text);
}

export function makeLastMessagePreview(messages: CoachChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg && (msg.role === "user" || msg.role === "assistant") && msg.variant !== "feature_feedback") {
      const text = sanitizeCoachText(msg.content.trim()).replace(/\s+/g, " ");
      return text.length <= 60 ? text : `${text.slice(0, 59)}…`;
    }
  }
  return "";
}
