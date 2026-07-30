/**
 * Streak freezes — earn-and-spend items that repair a missed streak day
 * (Duolingo's streak-freeze mechanic). Server ledger + endpoints live in
 * apps/api (services/streak_freeze.py, /completed-workouts/streak-freezes).
 */

import { request } from "./api";

export interface StreakFreezeLedgerEntry {
  id: string;
  earned_at?: string | null;
  earned_reason?: string | null;
  consumed_at?: string | null;
  consumed_for_local_date?: string | null;
}

export interface StreakFreezeState {
  balance: number;
  maxBalance: number;
  freezes: StreakFreezeLedgerEntry[];
  /** ISO local dates (YYYY-MM-DD) recently missed and still repairable. */
  freezableDays: string[];
}

interface StreakFreezesWire {
  balance?: number;
  max_balance?: number;
  freezes?: StreakFreezeLedgerEntry[];
  freezable_days?: string[];
}

export async function fetchStreakFreezes(
  accessToken: string,
): Promise<StreakFreezeState> {
  const data = await request<StreakFreezesWire>(
    "/completed-workouts/streak-freezes",
    { accessToken },
  );
  return {
    balance: Math.max(0, Math.trunc(data.balance ?? 0)),
    maxBalance: Math.max(1, Math.trunc(data.max_balance ?? 3)),
    freezes: Array.isArray(data.freezes) ? data.freezes : [],
    freezableDays: Array.isArray(data.freezable_days)
      ? data.freezable_days.filter((day) => typeof day === "string")
      : [],
  };
}

/**
 * Spend one freeze on a missed local day (defaults to yesterday server-side).
 * Resolves to the synthetic completed-workout row; throws ApiError on
 * conflicts (day covered, no freezes, bad date).
 */
export async function consumeStreakFreeze(
  accessToken: string,
  localDate?: string,
): Promise<void> {
  await request<unknown>("/completed-workouts/streak-freezes/consume", {
    accessToken,
    method: "POST",
    body: JSON.stringify(localDate ? { local_date: localDate } : {}),
  });
}
