/**
 * Persist "Clients slipping on workouts" dismissals so tapping the X actually
 * sticks across navigation / reload (the panel otherwise recomputes the same
 * inactive clients on every load). Scoped per coach and stored in localStorage.
 *
 * Dismissals auto-expire after {@link OUTREACH_DISMISS_TTL_MS} so a client who
 * keeps slipping eventually resurfaces instead of being silenced forever.
 */

export const OUTREACH_DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

const STORAGE_PREFIX = "fitfo.coach.outreach_dismiss.";

type DismissMap = Record<string, number>; // clientId -> expiresAt ms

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

function readMap(coachId: string): DismissMap {
  const ls = storage();
  if (!ls || !coachId) return {};
  try {
    const raw = ls.getItem(storageKey(coachId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as DismissMap;
  } catch {
    return {};
  }
}

function writeMap(coachId: string, map: DismissMap): void {
  const ls = storage();
  if (!ls || !coachId) return;
  try {
    ls.setItem(storageKey(coachId), JSON.stringify(map));
  } catch {
    /* quota / private mode */
  }
}

/** Active (non-expired) dismissed client ids for this coach. */
export function loadDismissedOutreachIds(coachId: string, now = Date.now()): Set<string> {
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
    const next: DismissMap = {};
    for (const id of active) {
      const exp = map[id];
      if (typeof exp === "number") next[id] = exp;
    }
    writeMap(coachId, next);
  }
  return active;
}

/** Dismiss the given client ids until now + TTL. Merges with existing. */
export function dismissOutreachIds(
  coachId: string,
  ids: Iterable<string>,
  now = Date.now(),
  ttlMs = OUTREACH_DISMISS_TTL_MS,
): Set<string> {
  const map = readMap(coachId);
  const expiresAt = now + ttlMs;
  for (const id of ids) {
    if (id) map[id] = expiresAt;
  }
  // Drop expired while writing.
  const next: DismissMap = {};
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
