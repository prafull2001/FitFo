import AsyncStorage from "@react-native-async-storage/async-storage";

import { hasTrainableCoachingProgram } from "./coachingProgramPlan";
import type { CoachingPlanDelivery, CoachingProgram } from "../types";

const DISMISS_KEY_PREFIX = "@fitfo:coaching-wait-modal-dismissed:v1:";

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
}): boolean {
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

export function coachWaitModalTitle(
  planDelivery: CoachingPlanDelivery | null,
  coachName: string,
): string {
  const isDuo = /&/.test(coachName);
  if (planDelivery?.status === "pending_review") {
    return isDuo ? "Your coaches are reviewing" : "Your coach is reviewing";
  }
  return "Building your plan";
}

export function coachWaitModalBody(
  planDelivery: CoachingPlanDelivery | null,
  coachName: string,
): string {
  const isDuo = /&/.test(coachName);
  if (planDelivery?.status === "pending_review") {
    return "We'll notify you when it's ready.";
  }
  return isDuo
    ? `${coachName} are on it. We'll notify you when it's ready.`
    : `${coachName} is on it. We'll notify you when it's ready.`;
}
