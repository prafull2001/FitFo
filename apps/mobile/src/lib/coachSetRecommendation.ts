import type { Dispatch, SetStateAction } from "react";

import { replaceEmDashes } from "./replaceEmDashes";
import { sendChatMessage, type ChatTurn, type WorkoutContext } from "./chat";
import type { CoachChatMessage } from "../types";
import { buildDeterministicSetRecommendation } from "./coachProgression";
import {
  buildCoachSetRecommendationRequest,
  type CoachSetRecommendationIntent,
} from "./coachSetRecommendationIntent";

export type { CoachSetRecommendationIntent } from "./coachSetRecommendationIntent";
export {
  hasPendingSetOnFocusExercise,
  resolveCoachSetRecommendationIntent,
} from "./coachSetRecommendationIntent";

export async function requestCoachSetRecommendation(input: {
  workout: WorkoutContext;
  history: CoachChatMessage[];
  accessToken?: string | null;
  loggedSetLabel: string;
  intent: CoachSetRecommendationIntent;
}): Promise<CoachChatMessage | null> {
  const deterministic = buildDeterministicSetRecommendation(
    input.workout,
    input.intent,
  );

  const request = buildCoachSetRecommendationRequest(input.intent);
  const canUseLlm = Boolean(input.accessToken?.trim() && request);

  if (canUseLlm) {
    const history: ChatTurn[] = input.history.map((message) => ({
      role: message.role,
      content: message.content,
    }));

    try {
      const result = await sendChatMessage(
        {
          message: request.message,
          history,
          workout: input.workout,
          top_k: 8,
        },
        input.accessToken,
      );

      if (result.answer.trim()) {
        return {
          role: "assistant",
          content: replaceEmDashes(result.answer),
          citations: result.citations.length > 0 ? [...result.citations] : undefined,
          variant: "set_recommendation",
          loggedSetLabel: input.loggedSetLabel,
        };
      }
    } catch {
      // Fall through to deterministic recommendation.
    }
  }

  if (deterministic) {
    return {
      role: "assistant",
      content: deterministic,
      variant: "set_recommendation",
      loggedSetLabel: input.loggedSetLabel,
    };
  }

  return null;
}

export function appendCoachSetRecommendation(
  setMessages: Dispatch<SetStateAction<CoachChatMessage[]>>,
  loggedSetLabel: string,
  recommendation: CoachChatMessage,
) {
  setMessages((current) => [
    ...current,
    {
      role: "user",
      content: `Logged ${loggedSetLabel}`,
      variant: "set_logged",
    },
    recommendation,
  ]);
}
