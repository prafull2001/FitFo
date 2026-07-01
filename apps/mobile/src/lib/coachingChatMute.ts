import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getCoachingChatMutes,
  setCoachingChatMute,
  type CoachingChatKind,
  type CoachingChatMuteEntry,
} from "./api";

const STORAGE_PREFIX = "@fitfo:chat-mute";

export function normalizeCoachingChatKind(kind: string): CoachingChatKind {
  const raw = kind.trim().toLowerCase();
  return (raw === "community" ? "general" : raw) as CoachingChatKind;
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}:${userId.trim()}`;
}

function channelKey(coachId: string, kind: CoachingChatKind): string {
  return `${coachId.trim()}:${kind}`;
}

function parseMuteMap(raw: string | null): Record<string, true> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const map: Record<string, true> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true && key.trim()) {
        map[key.trim()] = true;
      }
    }
    return map;
  } catch {
    return {};
  }
}

async function readMuteMap(userId: string): Promise<Record<string, true>> {
  if (!userId.trim()) {
    return {};
  }
  try {
    return parseMuteMap(await AsyncStorage.getItem(storageKey(userId)));
  } catch {
    return {};
  }
}

async function writeMuteMap(userId: string, map: Record<string, true>): Promise<void> {
  if (!userId.trim()) {
    return;
  }
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(map));
  } catch {
    // best-effort
  }
}

export async function isCoachingChatMuted(
  userId: string,
  coachId: string,
  kind: CoachingChatKind | string,
): Promise<boolean> {
  const normalizedKind = normalizeCoachingChatKind(String(kind));
  if (!userId || !coachId) {
    return false;
  }
  const map = await readMuteMap(userId);
  return map[channelKey(coachId, normalizedKind)] === true;
}

export async function setCoachingChatMutedLocal(
  userId: string,
  coachId: string,
  kind: CoachingChatKind | string,
  muted: boolean,
): Promise<void> {
  const normalizedKind = normalizeCoachingChatKind(String(kind));
  if (!userId || !coachId) {
    return;
  }
  const map = await readMuteMap(userId);
  const key = channelKey(coachId, normalizedKind);
  if (muted) {
    map[key] = true;
  } else {
    delete map[key];
  }
  await writeMuteMap(userId, map);
}

export async function getMutedCoachingChats(
  userId: string,
): Promise<Record<string, true>> {
  return readMuteMap(userId);
}

function applyServerMutes(
  local: Record<string, true>,
  entries: CoachingChatMuteEntry[],
): Record<string, true> {
  const next = { ...local };
  for (const entry of entries) {
    const kind = normalizeCoachingChatKind(entry.chat_kind);
    const key = channelKey(entry.coach_id, kind);
    if (entry.muted) {
      next[key] = true;
    } else {
      delete next[key];
    }
  }
  return next;
}

export async function syncCoachingChatMutesFromServer(args: {
  accessToken: string;
  userId: string;
}): Promise<Record<string, true>> {
  const { accessToken, userId } = args;
  if (!accessToken || !userId) {
    return {};
  }
  try {
    const response = await getCoachingChatMutes(accessToken);
    const local = await readMuteMap(userId);
    const merged = applyServerMutes(local, response.mutes);
    await writeMuteMap(userId, merged);
    return merged;
  } catch {
    return readMuteMap(userId);
  }
}

export async function setCoachingChatMuted(args: {
  accessToken: string;
  userId: string;
  coachId: string;
  kind: CoachingChatKind | string;
  muted: boolean;
}): Promise<boolean> {
  const { accessToken, userId, coachId, muted } = args;
  const kind = normalizeCoachingChatKind(String(args.kind));
  await setCoachingChatMutedLocal(userId, coachId, kind, muted);
  if (!accessToken) {
    return muted;
  }
  try {
    await setCoachingChatMute(accessToken, { coach_id: coachId, chat_kind: kind, muted });
  } catch {
    // local mute still applies offline
  }
  return muted;
}

export function isChannelMutedInMap(
  map: Record<string, true>,
  coachId: string,
  kind: CoachingChatKind | string,
): boolean {
  return map[channelKey(coachId, normalizeCoachingChatKind(String(kind)))] === true;
}
