export type HapticKind = "setLogged" | "restComplete" | "selection" | "light";

const MIN_GAP_MS: Record<HapticKind, number> = {
  setLogged: 120,
  restComplete: 600,
  selection: 50,
  light: 80,
};

const lastFiredAt: Partial<Record<HapticKind, number>> = {};

/** Debounce per kind so gesture + state updates cannot double-fire. */
export function shouldFireHaptic(kind: HapticKind, nowMs = Date.now()): boolean {
  const last = lastFiredAt[kind] ?? 0;
  if (nowMs - last < MIN_GAP_MS[kind]) {
    return false;
  }
  lastFiredAt[kind] = nowMs;
  return true;
}
