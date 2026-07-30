import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  formatCoachDisplayName,
  isDuoCoachingIdentity,
} from "./coachingCommunityDisplay";
import { hasTrainableCoachingProgram } from "./coachingProgramPlan";
import type { CoachingPlanDelivery, CoachingProgram } from "../types";

export type CoachWaitIdentity = {
  coachName?: string | null;
  handle?: string | null;
  communityName?: string | null;
  duoAvatarUrls?: string[] | null;
  directCoachCount?: number | null;
};

const DISMISS_KEY_PREFIX = "@fitfo:coaching-wait-modal-dismissed:v1:";

/** Platform FitFo Pro nutrition owner — not a human coach / coaching product. */
export const FITFO_PRO_PLATFORM_COACH_ID = "a1000000-0000-4000-8000-0000000000f1";

export function isFitFoProPlatformCoach(coach: {
  id?: string | null;
  handle?: string | null;
  name?: string | null;
} | null | undefined): boolean {
  if (!coach) return false;
  if (String(coach.id || "").trim() === FITFO_PRO_PLATFORM_COACH_ID) return true;
  const handle = String(coach.handle || "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
  if (handle === "fitfo-pro") return true;
  return String(coach.name || "").trim().toLowerCase() === "fitfo pro";
}

export function coachingWaitModalStorageKey(clientId: string | null | undefined): string {
  return `${DISMISS_KEY_PREFIX}${clientId || "anonymous"}`;
}

export async function readCoachWaitModalDismissed(
  clientId: string | null | undefined,
): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(coachingWaitModalStorageKey(clientId));
    return value === "1";
  } catch {
    return false;
  }
}

export async function writeCoachWaitModalDismissed(
  clientId: string | null | undefined,
): Promise<void> {
  try {
    await AsyncStorage.setItem(coachingWaitModalStorageKey(clientId), "1");
  } catch {
    // Non-fatal — modal may reappear next session.
  }
}

/** True when intake is done but the coach has not delivered a trainable plan yet. */
export function isWaitingForCoachDelivery(args: {
  intakeCompleted: boolean;
  program: CoachingProgram | null;
  planDelivery: CoachingPlanDelivery | null;
  /** FitFo Pro self-serve is not coaching — never wait on that platform coach. */
  isPlatformProCoach?: boolean;
}): boolean {
  if (args.isPlatformProCoach) return false;
  if (!args.intakeCompleted) return false;

  const { program, planDelivery } = args;

  if (
    planDelivery &&
    (planDelivery.status === "queued" ||
      planDelivery.status === "generating" ||
      planDelivery.status === "pending_review")
  ) {
    return true;
  }

  if (!hasTrainableCoachingProgram(program)) {
    return true;
  }

  return false;
}

function resolveWaitIdentity(
  coachName: string,
  identity?: CoachWaitIdentity | null,
): CoachWaitIdentity {
  return {
    coachName: identity?.coachName ?? coachName,
    handle: identity?.handle ?? null,
    communityName: identity?.communityName ?? null,
    duoAvatarUrls: identity?.duoAvatarUrls ?? null,
    directCoachCount: identity?.directCoachCount ?? null,
  };
}

export function coachWaitModalTitle(
  planDelivery: CoachingPlanDelivery | null,
  coachName: string,
  identity?: CoachWaitIdentity | null,
): string {
  const resolved = resolveWaitIdentity(coachName, identity);
  const isDuo = isDuoCoachingIdentity(resolved);
  if (planDelivery?.status === "pending_review") {
    return isDuo ? "Your coaches are reviewing" : "Your coach is reviewing";
  }
  return "Building your plan";
}

export function coachWaitModalBody(
  planDelivery: CoachingPlanDelivery | null,
  coachName: string,
  identity?: CoachWaitIdentity | null,
): string {
  const resolved = resolveWaitIdentity(coachName, identity);
  if (isFitFoProPlatformCoach({ name: resolved.coachName ?? coachName })) {
    return "We'll notify you when it's ready.";
  }
  const isDuo = isDuoCoachingIdentity(resolved);
  if (planDelivery?.status === "pending_review") {
    return "We'll notify you when it's ready.";
  }
  const displayName = formatCoachDisplayName({
    coachName: resolved.coachName,
    handle: resolved.handle,
    communityName: resolved.communityName,
    fallback: coachName,
  });
  return isDuo
    ? `${displayName} are on it. We'll notify you when it's ready.`
    : `${displayName} is on it. We'll notify you when it's ready.`;
}
