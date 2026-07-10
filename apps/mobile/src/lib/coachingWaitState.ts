import AsyncStorage from "@react-native-async-storage/async-storage";

import { countGeneratedWeeks } from "./coachingProgramPlan";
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

  if (program && countGeneratedWeeks(program.weeks) === 0) {
    return true;
  }

  if (!program && (!planDelivery || planDelivery.status !== "ready")) {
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
    return isDuo
      ? "Your coaches are reviewing your plan"
      : "Your coach is reviewing your plan";
  }
  return isDuo
    ? `${coachName} are building your plan`
    : `${coachName} is building your plan`;
}

export function coachWaitModalBody(
  planDelivery: CoachingPlanDelivery | null,
  coachName: string,
): string {
  const isDuo = /&/.test(coachName);
  if (planDelivery?.status === "pending_review") {
    return isDuo
      ? `${coachName} are reviewing your program now. You'll get a notification when it's ready to train.`
      : `${coachName} is reviewing your program now. You'll get a notification when it's ready to train.`;
  }
  return isDuo
    ? `${coachName} are putting together your training and nutrition from your questionnaire. Check back soon — we'll notify you when it's live.`
    : `${coachName} is putting together your training and nutrition from your questionnaire. Check back soon — we'll notify you when it's live.`;
}
