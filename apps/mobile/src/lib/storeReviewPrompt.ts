import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, InteractionManager } from "react-native";

import { openStoreReview } from "./openStoreReview";
import { posthog } from "./posthog";
import { STORE_REVIEW_NAME } from "./storeCopy";
import {
  getStoreReviewPromptStorageKey,
  STORE_REVIEW_PROMPT_DELAY_MS,
  qualifiesForStoreReviewPrompt,
} from "./storeReviewPromptLogic";

export {
  getStoreReviewPromptStorageKey,
  getWorkoutCompletionRatio,
  qualifiesForStoreReviewPrompt,
  STORE_REVIEW_COMPLETION_RATIO_THRESHOLD,
  STORE_REVIEW_PROMPT_DELAY_MS,
} from "./storeReviewPromptLogic";

const promptedUserIdsThisSession = new Set<string>();

async function markStoreReviewPromptHandled(userId: string): Promise<void> {
  await AsyncStorage.setItem(getStoreReviewPromptStorageKey(userId), "1");
}

/** One-time App Store review ask after a logged workout session. */
export async function maybePromptStoreReviewAfterWorkout(options: {
  userId: string;
  completionRatio: number;
  trigger?: string;
}): Promise<void> {
  const { userId, completionRatio, trigger = "workout_completed" } = options;

  if (!qualifiesForStoreReviewPrompt(completionRatio)) {
    return;
  }
  if (promptedUserIdsThisSession.has(userId)) {
    return;
  }

  try {
    const alreadyPrompted = await AsyncStorage.getItem(
      getStoreReviewPromptStorageKey(userId),
    );
    if (alreadyPrompted === "1") {
      return;
    }

    promptedUserIdsThisSession.add(userId);

    setTimeout(() => {
      InteractionManager.runAfterInteractions(() => {
        posthog.capture("store_review_prompt_shown", { trigger });

        Alert.alert(
          "Enjoying Fitfo?",
          `If this session helped, would you mind leaving a quick ${STORE_REVIEW_NAME}? It helps other lifters find us.`,
          [
            {
              text: "Not Now",
              style: "cancel",
              onPress: () => {
                void markStoreReviewPromptHandled(userId).catch(() => undefined);
                posthog.capture("store_review_prompt_dismissed", { trigger });
              },
            },
            {
              text: "Rate Fitfo",
              onPress: () => {
                void markStoreReviewPromptHandled(userId).catch(() => undefined);
                posthog.capture("store_review_requested", { trigger });
                void openStoreReview()
                  .then((result) => {
                    if (result === "failed") {
                      posthog.capture("store_review_request_failed", {
                        message: "Could not open App Store review page",
                      });
                    }
                  })
                  .catch((error) => {
                    posthog.capture("store_review_request_failed", {
                      message:
                        error instanceof Error
                          ? error.message
                          : "Unknown store review error",
                    });
                  });
              },
            },
          ],
        );
      });
    }, STORE_REVIEW_PROMPT_DELAY_MS);
  } catch {
    // Review prompts are opportunistic; never block workout completion.
  }
}
