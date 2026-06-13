import type { Dispatch, SetStateAction } from "react";

import type { CoachChatMessage } from "../components/CoachSheet";
import { sendChatMessage, type ChatTurn, type WorkoutContext } from "./chat";

const SET_RECOMMENDATION_USER_MESSAGE =
  "I just logged a set. Based on my last two completed sets (weights and reps in the session snapshot), what weight and reps should I hit on the very next working set? Give one concrete recommendation.";

export async function requestCoachSetRecommendation(input: {
  workout: WorkoutContext;
  history: CoachChatMessage[];
  accessToken?: string | null;
  loggedSetLabel: string;
}): Promise<CoachChatMessage | null> {
  const history: ChatTurn[] = input.history.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  const result = await sendChatMessage(
    {
      message: SET_RECOMMENDATION_USER_MESSAGE,
      history,
      workout: input.workout,
      top_k: 8,
    },
    input.accessToken,
  );

  if (!result.answer.trim()) {
    return null;
  }

  return {
    role: "assistant",
    content: result.answer,
    citations: result.citations.length > 0 ? [...result.citations] : undefined,
    variant: "set_recommendation",
    loggedSetLabel: input.loggedSetLabel,
  };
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
