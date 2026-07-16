import type { CohortClient } from "@/lib/coachingApi";
import { inactivityReasonsForClient } from "@/lib/coachClientActivity";

import { DASHBOARD } from "./dashboardTheme";

/**
 * Client health classification for Today/Clients.
 *
 * Rules are consolidated from two existing sources rather than invented:
 * - `CoachOverviewPanel.tsx`'s `ClientPulse` for status/paused/new/on-track
 *   ordering (the roster table's existing behavior).
 * - `coachClientActivity.ts`'s `inactivityReasonsForClient` for the
 *   at-risk vs. needs-attention split, since it already encodes the
 *   inactivity/adherence/check-in signals used elsewhere (retention radar)
 *   and — unlike `ClientPulse`, which never looks at `last_activity_at` —
 *   correctly separates "quiet & slipping" (at risk) from milder,
 *   still-active slips (needs attention).
 */
export type HealthKey = "on_track" | "at_risk" | "needs_attention" | "new" | "paused" | "other";

export interface ClientHealth {
  key: HealthKey;
  label: string;
  color: string;
  bg: string;
}

const HEALTH_META: Record<HealthKey, ClientHealth> = {
  on_track: { key: "on_track", label: "On track", color: DASHBOARD.green, bg: DASHBOARD.greenBg },
  new: { key: "new", label: "New", color: DASHBOARD.green, bg: DASHBOARD.greenBg },
  needs_attention: {
    key: "needs_attention",
    label: "Needs attention",
    color: DASHBOARD.yellow,
    bg: DASHBOARD.yellowBg,
  },
  at_risk: { key: "at_risk", label: "At risk", color: DASHBOARD.red, bg: DASHBOARD.redBg },
  paused: { key: "paused", label: "Paused", color: DASHBOARD.gray, bg: DASHBOARD.grayBg },
  other: { key: "other", label: "Inactive", color: DASHBOARD.gray, bg: DASHBOARD.grayBg },
};

const NEW_CLIENT_WINDOW_DAYS = 14;
const MS_DAY = 86_400_000;

function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  return (Date.now() - then) / MS_DAY;
}

export function clientHealth(client: CohortClient): ClientHealth {
  if (client.status === "paused") return HEALTH_META.paused;
  if (client.status !== "active") return HEALTH_META.other;

  const createdDays = daysSince(client.created_at);
  const isNew =
    createdDays != null &&
    createdDays < NEW_CLIENT_WINDOW_DAYS &&
    client.review_flags.length === 0 &&
    client.workouts_this_week > 0;
  if (isNew) return HEALTH_META.new;

  const reasons = inactivityReasonsForClient(client);
  if (reasons.includes("might_churn")) return HEALTH_META.at_risk;
  if (reasons.length > 0) return HEALTH_META.needs_attention;

  return HEALTH_META.on_track;
}
