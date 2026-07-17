import type { CohortClient } from "./coachingApi";
import { clientFirstName } from "./coachPersonalWelcome";

/** Why a client surfaced on the retention radar. */
export type InactivityReason =
  | "no_workouts"
  | "no_check_in"
  | "gone_quiet"
  | "waiting_on_you"
  | "might_churn";

export type InactiveClientSnapshot = {
  client: CohortClient;
  reasons: InactivityReason[];
  primaryReason: InactivityReason;
  /** Higher = coach should act sooner. */
  severity: number;
};

export const INACTIVE_HEADLINE = "Clients slipping on workouts";
export const INACTIVE_NOTE =
  "Personal nudges drafted for you — review, edit, and send.";

const MS_DAY = 86400000;
const NEW_CLIENT_GRACE_DAYS = 5;
const CHECKIN_STALE_DAYS = 7;
const QUIET_DAYS = 7;
const CHURN_QUIET_DAYS = 14;

const REASON_LABELS: Record<InactivityReason, string> = {
  no_workouts: "No workouts this week",
  no_check_in: "No check-in",
  gone_quiet: "Gone quiet",
  waiting_on_you: "Needs your reply",
  might_churn: "At risk",
};

export function inactivityReasonLabel(reason: InactivityReason): string {
  return REASON_LABELS[reason];
}

function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((Date.now() - then) / MS_DAY));
}

function isActiveEnrollment(client: CohortClient): boolean {
  const status = (client.status || "active").toLowerCase();
  return !["paused", "cancelled", "canceled", "inactive", "archived"].includes(status);
}

function isWithinGracePeriod(client: CohortClient): boolean {
  if (!client.created_at) return false;
  const created = new Date(client.created_at).getTime();
  if (!Number.isFinite(created)) return false;
  return Date.now() - created < NEW_CLIENT_GRACE_DAYS * MS_DAY;
}

function latestCheckInDaysAgo(client: CohortClient): number | null {
  const checkins = client.weekly_check_ins ?? [];
  if (!checkins.length) return null;
  const latest = checkins[0];
  const raw =
    (typeof latest.submitted_at === "string" && latest.submitted_at) ||
    (typeof latest.week_start_date === "string" && latest.week_start_date) ||
    (typeof latest.week_start === "string" && latest.week_start) ||
    null;
  return daysSince(raw);
}

function hasReviewFlags(client: CohortClient): boolean {
  return (client.review_flags?.length ?? 0) > 0;
}

function adherenceAtRisk(client: CohortClient): boolean {
  const pct = client.adherence?.workout_adherence_pct;
  return pct != null && pct < 70;
}

/** Classify one enrolled client. Empty array = on track. */
export function inactivityReasonsForClient(client: CohortClient): InactivityReason[] {
  if (!isActiveEnrollment(client) || isWithinGracePeriod(client)) return [];

  const reasons: InactivityReason[] = [];
  const checkInDays = latestCheckInDaysAgo(client);
  const quietDays = daysSince(client.last_activity_at);
  const workoutsThisWeek = client.workouts_this_week ?? 0;
  const noWorkouts = workoutsThisWeek === 0;
  const neverCheckedIn = checkInDays == null;
  // Missing a weekly check-in is only a slip when they're not clearly training.
  // Never-checked-in clients who already logged workouts this week are fine.
  const staleCheckIn = neverCheckedIn
    ? noWorkouts
    : checkInDays >= CHECKIN_STALE_DAYS;
  const goneQuiet =
    (quietDays != null && quietDays >= QUIET_DAYS) ||
    (quietDays == null && noWorkouts && staleCheckIn);

  if ((client.unread_message_count ?? 0) > 0) {
    reasons.push("waiting_on_you");
  }
  if (noWorkouts) reasons.push("no_workouts");
  if (staleCheckIn) reasons.push("no_check_in");
  if (goneQuiet && !reasons.includes("waiting_on_you")) {
    reasons.push("gone_quiet");
  }

  const churnSignals =
    reasons.filter((r) => r !== "waiting_on_you").length +
    (hasReviewFlags(client) ? 1 : 0) +
    (adherenceAtRisk(client) ? 1 : 0);
  const longQuiet = quietDays != null && quietDays >= CHURN_QUIET_DAYS;
  if (churnSignals >= 2 || longQuiet || hasReviewFlags(client)) {
    if (!reasons.includes("might_churn")) reasons.push("might_churn");
  }

  return reasons;
}

function severityScore(reasons: InactivityReason[], client: CohortClient): number {
  let score = 0;
  if (reasons.includes("might_churn")) score += 40;
  if (reasons.includes("waiting_on_you")) score += 30;
  if (reasons.includes("no_check_in")) score += 20;
  if (reasons.includes("no_workouts")) score += 15;
  if (reasons.includes("gone_quiet")) score += 10;
  const quiet = daysSince(client.last_activity_at);
  if (quiet != null) score += Math.min(quiet, 21);
  if (hasReviewFlags(client)) score += 12;
  return score;
}

function pickPrimaryReason(reasons: InactivityReason[]): InactivityReason {
  if (reasons.includes("might_churn")) return "might_churn";
  if (reasons.includes("waiting_on_you")) return "waiting_on_you";
  if (reasons.includes("no_check_in")) return "no_check_in";
  if (reasons.includes("no_workouts")) return "no_workouts";
  return "gone_quiet";
}

export function getInactiveClients(clients: CohortClient[]): InactiveClientSnapshot[] {
  return clients
    .map((client) => {
      const reasons = inactivityReasonsForClient(client);
      if (!reasons.length) return null;
      return {
        client,
        reasons,
        primaryReason: pickPrimaryReason(reasons),
        severity: severityScore(reasons, client),
      };
    })
    .filter((row): row is InactiveClientSnapshot => row != null)
    .sort((a, b) => b.severity - a.severity);
}

/** Clients who need a proactive workout nudge (not inbound replies). */
export function getWorkoutOutreachClients(clients: CohortClient[]): InactiveClientSnapshot[] {
  return getInactiveClients(clients).filter((row) => {
    if (row.primaryReason === "waiting_on_you") return false;
    return (
      row.reasons.includes("no_workouts") ||
      row.reasons.includes("might_churn") ||
      row.reasons.includes("gone_quiet") ||
      row.reasons.includes("no_check_in") ||
      adherenceAtRisk(row.client)
    );
  });
}

export function buildReengagementMessage(
  client: { preferred_name?: string | null; name?: string | null },
  reason: InactivityReason | string,
): string {
  const name = clientFirstName(client);

  switch (reason) {
    case "no_check_in":
      return `Yo ${name}, haven't seen your check-in yet. You good? Let's get you back on track.`;
    case "no_workouts":
      return `Yo ${name}, haven't seen a workout logged this week. You good? Let's get you back on track.`;
    case "might_churn":
      return `Yo ${name}, haven't heard from you in a bit and want to make sure you're alright. You good? Let's get you back on track.`;
    case "gone_quiet":
      return `Yo ${name}, just checking in — haven't seen much activity lately. You good? Let's get you back on track.`;
    case "waiting_on_you":
      return `Hey ${name}, saw your message — getting back to you now. How can I help this week?`;
    case "waiting_on_reply":
      return `Hey ${name}, bumping this — whenever you're free, reply so I can lock your next steps.`;
    case "onboarding":
      return `Yo ${name}, just making sure you're set — finish intake when you can and reply with the days you can train this week.`;
    default:
      return `Yo ${name}, you good? Let's get you back on track.`;
  }
}

/** Local drafts when the suggest-nudges API is unavailable. */
export function buildLocalNudgeOptions(
  client: { preferred_name?: string | null; name?: string | null },
  reason: InactivityReason | string = "no_workouts",
): Array<{ label: string; body: string }> {
  const name = clientFirstName(client);
  return [
    {
      label: "Soft check-in",
      body: buildReengagementMessage(client, reason),
    },
    {
      label: "Concrete next step",
      body: `Yo ${name}, what's one session you can hit this week? Reply with a day/time and I'll lock it in.`,
    },
    {
      label: "Schedule check",
      body: `Yo ${name}, drop the days/times you can train this week and what gear you've got — I'll set the plan around that.`,
    },
  ];
}
