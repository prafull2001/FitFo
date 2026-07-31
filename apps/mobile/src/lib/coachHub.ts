/**
 * Presentation helpers for the Coach Hub cards. Pure functions so the badge /
 * countdown logic can be unit-tested without rendering.
 */

import type { CoachingHubLive } from "./api";
import type {
  CoachingHubCommunity,
  CoachingHubEntitlement,
  CoachingHubResponse,
  CoachingTier,
} from "./api";
import type { CoachingPlanDelivery, CoachingProgram } from "../types";
import { hasTrainableCoachingProgram } from "./coachingProgramPlan";
import { isSwimWorkout } from "./swimProgram";

const EMPTY_CHECK_IN: CoachingHubEntitlement["checkIn"] = {
  submittedThisWeek: false,
  dueAt: null,
  nextOpensAt: null,
  lastSubmittedAt: null,
  daysLeft: null,
};

function entitlementFromCommunity(community: CoachingHubCommunity): CoachingHubEntitlement | null {
  const coach = community.coach;
  const coachId = coach?.id ?? community.coachId;
  if (!coachId) {
    return null;
  }

  const displayName =
    community.name?.trim() ||
    coach?.name ||
    null;

  return {
    id: `community:${community.id}`,
    coach: {
      id: coachId,
      name: displayName,
      handle: coach?.handle ?? null,
      avatarUrl: coach?.avatarUrl ?? null,
    },
    offer: null,
    checkIn: EMPTY_CHECK_IN,
    communityRoom: {},
    directRoom: {},
    directCoaches: [],
    live: { status: "none" },
  };
}

/** Active entitlements, falling back to community membership when the hub has none. */
export function resolveHubEntitlements(
  hub: CoachingHubResponse | null | undefined,
): CoachingHubEntitlement[] {
  const active = hub?.activeEntitlements ?? [];
  if (active.length > 0) {
    return active;
  }

  const synthetic: CoachingHubEntitlement[] = [];
  const seenCoachIds = new Set<string>();
  for (const community of hub?.communities ?? []) {
    const entitlement = entitlementFromCommunity(community);
    if (!entitlement || seenCoachIds.has(entitlement.coach.id)) {
      continue;
    }
    seenCoachIds.add(entitlement.coach.id);
    synthetic.push(entitlement);
  }
  return synthetic;
}

export type PresalePreviewState = {
  active: boolean;
  launchAt: string | null;
  entitlement: CoachingHubEntitlement | null;
};

/** Whether the member is in pre-launch presale preview (countdown + presale chat). */
export function resolvePresalePreview(
  hub: CoachingHubResponse | null | undefined,
): PresalePreviewState {
  for (const entitlement of resolveHubEntitlements(hub)) {
    const subscription = entitlement.subscription;
    if (subscription?.presalePreview && subscription.launchAt) {
      return {
        active: true,
        launchAt: subscription.launchAt,
        entitlement,
      };
    }
  }
  return { active: false, launchAt: null, entitlement: null };
}

const COMMUNITY_ENTITLEMENT_PREFIX = "community:";
const OUTREACH_ENTITLEMENT_PREFIX = "outreach:";

/** Synthetic hub rows for community-only members (no paid coaching entitlement). */
export function isCommunityOnlyHubEntitlement(
  entitlement: CoachingHubEntitlement | null | undefined,
): boolean {
  return Boolean(
    entitlement?.id?.trim().startsWith(COMMUNITY_ENTITLEMENT_PREFIX),
  );
}

/** Webinar / live-outreach waitlist leads — Direct DM only, not a coaching plan. */
export function isOutreachOnlyHubEntitlement(
  entitlement: CoachingHubEntitlement | null | undefined,
): boolean {
  return Boolean(
    entitlement?.id?.trim().startsWith(OUTREACH_ENTITLEMENT_PREFIX),
  );
}

/** Community or outreach synthetic rows that must not unlock the Coaching tab shell. */
export function isNonPlanHubEntitlement(
  entitlement: CoachingHubEntitlement | null | undefined,
): boolean {
  return (
    isCommunityOnlyHubEntitlement(entitlement) ||
    isOutreachOnlyHubEntitlement(entitlement)
  );
}

/**
 * True when the member has a real coaching entitlement that expects a training
 * plan / intake — not just free community access or inbound outreach DM.
 */
export function hasCoachingPlanEntitlement(
  hub: CoachingHubResponse | null | undefined,
): boolean {
  return resolveHubEntitlements(hub).some(
    (entitlement) => !isNonPlanHubEntitlement(entitlement),
  );
}

/**
 * The plan entitlement that drives the member shell — the first real
 * (non-community, non-outreach) coaching entitlement.
 */
export function resolvePlanEntitlement(
  hub: CoachingHubResponse | null | undefined,
): CoachingHubEntitlement | null {
  return (
    resolveHubEntitlements(hub).find(
      (entitlement) => !isNonPlanHubEntitlement(entitlement),
    ) ?? null
  );
}

/**
 * Which coaching experience to render. Driven by the plan entitlement's
 * package tier: `low_tier` gets the lighter self-serve (demo) flow; everything
 * else — including missing/legacy offers — stays on the full `high_tier` flow.
 */
export function resolveCoachingTier(
  hub: CoachingHubResponse | null | undefined,
): CoachingTier {
  const planEntitlement = resolvePlanEntitlement(hub);
  // The grant's own tier wins over the resolved offer's tier - a low_tier
  // access code should open the community flow even when the coach has no
  // published low_tier offer for it to point at.
  const tier = planEntitlement?.tier ?? planEntitlement?.offer?.tier;
  return tier === "low_tier" ? "low_tier" : "high_tier";
}

/** All outreach lead coaches (Community → Messages inbox). */
export function resolveOutreachCoaches(
  hub: CoachingHubResponse | null | undefined,
): CoachingHubEntitlement["coach"][] {
  const coaches: CoachingHubEntitlement["coach"][] = [];
  const seen = new Set<string>();
  for (const entitlement of resolveHubEntitlements(hub)) {
    if (!isOutreachOnlyHubEntitlement(entitlement)) {
      continue;
    }
    const coach = entitlement.coach;
    const coachId = coach?.id?.trim();
    if (!coachId || seen.has(coachId)) {
      continue;
    }
    seen.add(coachId);
    coaches.push(coach);
  }
  return coaches;
}

/** First outreach lead coach (back-compat). */
export function resolveOutreachCoach(
  hub: CoachingHubResponse | null | undefined,
): CoachingHubEntitlement["coach"] | null {
  return resolveOutreachCoaches(hub)[0] ?? null;
}

/** True when this coach id is an outreach / webinar lead (not the paid plan coach). */
export function isOutreachCoachId(
  hub: CoachingHubResponse | null | undefined,
  coachId: string | null | undefined,
): boolean {
  const id = coachId?.trim();
  if (!id) return false;
  return resolveOutreachCoaches(hub).some((coach) => coach.id === id);
}

/**
 * Coach ids that belong to the member coaching shell (plan / community coach,
 * including duo partners on the same entitlement). External outreach DMs are
 * not included.
 */
export function resolvePlanCoachIds(
  hub: CoachingHubResponse | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  for (const entitlement of resolveHubEntitlements(hub)) {
    if (isOutreachOnlyHubEntitlement(entitlement)) {
      continue;
    }
    const coachId = entitlement.coach?.id?.trim();
    if (coachId) ids.add(coachId);
    for (const partner of entitlement.directCoaches ?? []) {
      const partnerId = partner?.id?.trim();
      if (partnerId) ids.add(partnerId);
    }
  }
  return ids;
}

/**
 * Whether a Direct DM should open in Community → Messages (separate from the
 * Coaching tab). Outreach leads always; also any coach who isn't on the
 * member's plan when they already have a coaching plan (hub lag / edge cases).
 */
export function shouldOpenDmInCommunityInbox(
  hub: CoachingHubResponse | null | undefined,
  coachId: string | null | undefined,
): boolean {
  const id = coachId?.trim();
  if (!id) return true;
  if (isOutreachCoachId(hub, id)) return true;
  if (!hasCoachingPlanEntitlement(hub)) return true;
  return !resolvePlanCoachIds(hub).has(id);
}

type CoachingTabMemberMe = { linked?: boolean | null } | null | undefined;

/**
 * Whether the Coaching tab should show the member hub (Today/Plan/Fuel/Coach)
 * instead of Discover + claim-code. Community-only and FitFo Pro nutrition roster
 * rows must not unlock the coaching member shell.
 */
export function isCoachingTabMember(
  me: CoachingTabMemberMe,
  hub: CoachingHubResponse | null | undefined,
  options?: { hubLoading?: boolean },
): boolean {
  if (hasCoachingPlanEntitlement(hub)) {
    return true;
  }
  if (!me?.linked) {
    return false;
  }
  const hubLoading = options?.hubLoading ?? false;
  if (hub === null && hubLoading) {
    return true;
  }
  if (hub !== null) {
    return false;
  }
  return true;
}

/** Match the hub entitlement tab to the member's community row. */
export function resolveActiveCommunity(
  active: CoachingHubEntitlement | null | undefined,
  communities: CoachingHubCommunity[],
): CoachingHubCommunity | null {
  if (!active || communities.length === 0) {
    return null;
  }

  const entitlementId = active.id?.trim();
  if (entitlementId?.startsWith(COMMUNITY_ENTITLEMENT_PREFIX)) {
    const communityId = entitlementId.slice(COMMUNITY_ENTITLEMENT_PREFIX.length);
    const byEntitlement = communities.find((community) => community.id === communityId);
    if (byEntitlement) {
      return byEntitlement;
    }
  }

  const coachId = active.coach?.id?.trim();
  if (coachId) {
    const byCoach = communities.find((community) => community.coachId === coachId);
    if (byCoach) {
      return byCoach;
    }
  }

  return communities.length === 1 ? (communities[0] ?? null) : null;
}

export function checkInFrequencyLabel(intervalDays = 7): string {
  if (intervalDays === 7) return "Weekly";
  if (intervalDays === 1) return "Daily";
  return `Every ${intervalDays} days`;
}

export function checkInBadgeLabel(checkIn: {
  submittedThisWeek: boolean;
  daysLeft: number | null;
  intervalDays?: number;
}): string {
  if (checkIn.submittedThisWeek) {
    return "Submitted";
  }
  const days = checkIn.daysLeft;
  const interval = checkIn.intervalDays ?? 7;
  if (days == null) {
    return interval === 7 ? "Due this week" : "Due soon";
  }
  if (days <= 0) {
    return "Due today";
  }
  if (days === 1) {
    return "Due tomorrow";
  }
  return `Due in ${days} days`;
}

export function checkInSubmittedSubtitle(intervalDays = 7): string {
  if (intervalDays === 7) return "Submitted this week";
  if (intervalDays === 1) return "Submitted today";
  return "Submitted for this period";
}

/** "Thu 8:00 PM" style short label for a scheduled live. */
export function formatLiveTime(iso?: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function liveBadgeLabel(live: Pick<CoachingHubLive, "status" | "scheduledStartAt">): string {
  switch (live.status) {
    case "live":
      return "Live now";
    case "replay":
      return "Replay available";
    case "scheduled": {
      const when = formatLiveTime(live.scheduledStartAt);
      return when ? `Next: ${when}` : "Upcoming live";
    }
    default:
      return "No live scheduled";
  }
}

// ─── Plan card (hub training-plan summary) ──────────────────────────────────

type CompletedSession = { day?: number | null; completed_at: string | null };

/** Progress through the member's current program week, from real data. */
export interface PlanProgressSummary {
  programName: string;
  weekNumber: number;
  totalWeeks: number;
  sessionsThisWeek: number;
  sessionsDoneThisWeek: number;
  progressPct: number;
}

/**
 * The state of the hub "Your Plan" card. `building` while the coach prepares it,
 * `ready` once a program and/or nutrition plan exists, `failed` on a delivery
 * error with nothing to show, and `none` when the member has no plan yet.
 */
export type PlanCardState =
  | { kind: "none" }
  | { kind: "building"; revision: boolean; expectedAt: string | null }
  | { kind: "ready"; progress: PlanProgressSummary | null; nutritionReady: boolean }
  | { kind: "failed" };

/**
 * Summarise progress through the current program week. Returns null when there
 * is no program with weeks to report on. "Done" is counted from completed
 * sessions whose day matches one of this week's training days.
 */
export function planProgressSummary(
  program: CoachingProgram | null | undefined,
  currentWeek: number | null | undefined,
  recentSessions?: CompletedSession[],
): PlanProgressSummary | null {
  const weeks = program?.weeks ?? [];
  if (!program || weeks.length === 0) {
    return null;
  }
  const totalWeeks = weeks.length;
  const weekNumber = Math.min(Math.max(currentWeek ?? 1, 1), totalWeeks);
  const thisWeek = weeks[weekNumber - 1];
  const allWorkouts = thisWeek?.workouts ?? [];
  // Treat workouts with exercises as sessions; rest days (no exercises) don't count.
  // Swim sessions carry no exercises by design (they hold a `swim` payload
  // instead), so they're counted through the type guard. Lift weeks are
  // unaffected — `isSwimWorkout` is false for every lift workout.
  const sessions = allWorkouts.filter(
    (w) => (w.exercises?.length ?? 0) > 0 || isSwimWorkout(w),
  );
  const sessionsThisWeek = sessions.length || allWorkouts.length;
  const sessionDays = new Set(sessions.map((w, i) => w.day ?? i + 1));
  const doneDays = new Set(
    (recentSessions ?? [])
      .filter((s) => Boolean(s.completed_at) && s.day != null && sessionDays.has(s.day))
      .map((s) => s.day as number),
  );
  const sessionsDoneThisWeek = Math.min(doneDays.size, sessionsThisWeek);
  const progressPct =
    sessionsThisWeek > 0 ? Math.round((sessionsDoneThisWeek / sessionsThisWeek) * 100) : 0;

  return {
    programName: program.name,
    weekNumber,
    totalWeeks,
    sessionsThisWeek,
    sessionsDoneThisWeek,
    progressPct,
  };
}

/**
 * Decide which state the hub plan card should show from the member payload.
 * A queued/generating delivery wins (the coach is still working), otherwise we
 * fall back to whatever program / nutrition is ready to view.
 */
export function planCardState(
  plan: CoachingPlanDelivery | null | undefined,
  program: CoachingProgram | null | undefined,
  currentWeek: number | null | undefined,
  recentSessions?: CompletedSession[],
): PlanCardState {
  const progress = planProgressSummary(program, currentWeek, recentSessions);
  const trainable = hasTrainableCoachingProgram(program);

  if (plan) {
    if (plan.status === "queued" || plan.status === "generating" || plan.status === "pending_review") {
      if (trainable && plan.change_pending) {
        return {
          kind: "ready",
          progress,
          nutritionReady: false,
        };
      }
      return {
        kind: "building",
        revision: plan.kind === "revision",
        expectedAt: plan.deliver_at ?? null,
      };
    }
    if (plan.status === "failed") {
      // Prefer showing a real program over an error when one exists.
      return trainable ? { kind: "ready", progress, nutritionReady: false } : { kind: "failed" };
    }
    // Marked ready/delivered but nothing trainable yet — coach is still preparing.
    if (!trainable) {
      return {
        kind: "building",
        revision: plan.kind === "revision",
        expectedAt: plan.deliver_at ?? null,
      };
    }
    return { kind: "ready", progress, nutritionReady: false };
  }

  if (trainable) {
    return { kind: "ready", progress, nutritionReady: false };
  }
  return { kind: "none" };
}
