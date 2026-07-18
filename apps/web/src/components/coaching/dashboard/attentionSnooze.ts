/**
 * Persist Today "Snooze all" dismissals so they survive navigation / reload.
 * Entries expire after {@link ATTENTION_SNOOZE_TTL_MS} (default 24h).
 */

export const ATTENTION_SNOOZE_TTL_MS = 24 * 60 * 60 * 1000;

const STORAGE_PREFIX = "fitfo.coach.attention_snooze.";

type SnoozeMap = Record<string, number>; // itemId -> expiresAt ms

function storageKey(coachId: string): string {
  return `${STORAGE_PREFIX}${coachId}`;
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function readMap(coachId: string): SnoozeMap {
  const ls = storage();
  if (!ls || !coachId) return {};
  try {
    const raw = ls.getItem(storageKey(coachId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as SnoozeMap;
  } catch {
    return {};
  }
}

function writeMap(coachId: string, map: SnoozeMap): void {
  const ls = storage();
  if (!ls || !coachId) return;
  try {
    ls.setItem(storageKey(coachId), JSON.stringify(map));
  } catch {
    /* quota / private mode */
  }
}

/** Active (non-expired) snoozed attention item ids for this coach. */
export function loadSnoozedAttentionIds(coachId: string, now = Date.now()): Set<string> {
  const map = readMap(coachId);
  const active = new Set<string>();
  let pruned = false;
  for (const [id, expiresAt] of Object.entries(map)) {
    if (typeof expiresAt === "number" && expiresAt > now) {
      active.add(id);
    } else {
      pruned = true;
    }
  }
  if (pruned) {
    const next: SnoozeMap = {};
    for (const id of active) {
      const exp = map[id];
      if (typeof exp === "number") next[id] = exp;
    }
    writeMap(coachId, next);
  }
  return active;
}

/** Snooze the given attention item ids until now + TTL. Merges with existing. */
export function snoozeAttentionIds(
  coachId: string,
  ids: Iterable<string>,
  now = Date.now(),
  ttlMs = ATTENTION_SNOOZE_TTL_MS,
): Set<string> {
  const map = readMap(coachId);
  const expiresAt = now + ttlMs;
  for (const id of ids) {
    if (id) map[id] = expiresAt;
  }
  // Drop expired while writing.
  const next: SnoozeMap = {};
  const active = new Set<string>();
  for (const [id, exp] of Object.entries(map)) {
    if (typeof exp === "number" && exp > now) {
      next[id] = exp;
      active.add(id);
    }
  }
  writeMap(coachId, next);
  return active;
}
