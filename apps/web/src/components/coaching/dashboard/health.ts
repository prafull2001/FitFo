import type { CohortClient } from "@/lib/coachingApi";

import { DASHBOARD } from "./dashboardTheme";

/**
 * Client health classification for Today/Clients.
 *
 * This mirrors `CoachOverviewPanel.tsx`'s `clientPulse` exactly (same
 * ordering, same thresholds) so the roster table and the Today/Clients
 * views never disagree on a client's status. Do not diverge from
 * `clientPulse` here — if the rules need to change, change both, or
 * extract a shared helper.
 *
 * Order: paused → other (non-active) → code_sent / pending (not linked) →
 * new → needs_attention → at_risk → on_track.
 */
export type HealthKey =
  | "on_track"
  | "at_risk"
  | "needs_attention"
  | "new"
  | "code_sent"
  | "pending"
  | "paused"
  | "other";

export interface ClientHealth {
  key: HealthKey;
  label: string;
  color: string;
  bg: string;
}

const HEALTH_META: Record<HealthKey, ClientHealth> = {
  on_track: { key: "on_track", label: "On track", color: DASHBOARD.green, bg: DASHBOARD.greenBg },
  new: { key: "new", label: "New", color: DASHBOARD.blue, bg: DASHBOARD.blueBg },
  code_sent: {
    key: "code_sent",
    label: "Code sent",
    color: DASHBOARD.accentSoft,
    bg: DASHBOARD.accentMutedBg,
  },
  pending: {
    key: "pending",
    label: "Pending",
    color: DASHBOARD.gray,
    bg: DASHBOARD.grayBg,
  },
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

function isLinked(client: CohortClient): boolean {
  return Boolean((client.profile_id || "").trim());
}

export function clientHealth(client: CohortClient): ClientHealth {
  if (client.status === "paused") return HEALTH_META.paused;
  if (client.status !== "active") return HEALTH_META.other;

  // Not unlocked in the app yet — don't treat as engagement "needs attention".
  if (!isLinked(client)) {
    if (client.has_unclaimed_access_code) return HEALTH_META.code_sent;
    return HEALTH_META.pending;
  }

  const createdAt = client.created_at ? new Date(client.created_at).getTime() : 0;
  const isNew = createdAt > 0 && Date.now() - createdAt < NEW_CLIENT_WINDOW_DAYS * MS_DAY;
  if (isNew && client.review_flags.length === 0 && client.workouts_this_week > 0) {
    return HEALTH_META.new;
  }

  if (client.review_flags.length > 0 || (!client.hit_yesterday && client.workouts_this_week === 0)) {
    return HEALTH_META.needs_attention;
  }

  const adherence = client.adherence?.workout_adherence_pct;
  if (adherence != null && adherence < 70) return HEALTH_META.at_risk;
  if (client.workouts_this_week === 0) return HEALTH_META.at_risk;

  return HEALTH_META.on_track;
}
