import {
  CHALLENGE_PRESETS,
  challengeDisplayTitle,
  challengeProgressSummary,
  challengeStatusLabel,
} from "./friendChallenges";
import { canSendFriendChallenge, FREE_FRIEND_CHALLENGES_SENT } from "./freemium";
import type { FriendChallengeRecord } from "../types";

describe("friendChallenges", () => {
  it("formats challenge titles", () => {
    expect(
      challengeDisplayTitle({
        id: "1",
        challenger_user_id: "a",
        challenged_user_id: "b",
        challenge_type: "workout_count_week",
        status: "active",
        challenger_progress: { workout_count: 2 },
        challenged_progress: { workout_count: 1 },
      }),
    ).toBe("Most workouts this week");

    expect(
      challengeDisplayTitle({
        id: "2",
        challenger_user_id: "a",
        challenged_user_id: "b",
        challenge_type: "exercise_weight",
        status: "active",
        exercise_name: "Squat",
        target_weight_lbs: 225,
        challenger_progress: { workout_count: 0 },
        challenged_progress: { workout_count: 0 },
      }),
    ).toBe("First to 225 lb Squat");
  });

  it("summarizes weekly workout progress", () => {
    const challenge: FriendChallengeRecord = {
      id: "1",
      challenger_user_id: "me",
      challenged_user_id: "friend",
      challenge_type: "workout_count_week",
      status: "active",
      challenger_progress: { workout_count: 3 },
      challenged_progress: { workout_count: 2 },
    };
    expect(challengeProgressSummary(challenge, "me")).toBe("You 3 · Them 2");
  });

  it("enforces free send limits", () => {
    expect(canSendFriendChallenge({ sentCount: 2, isPro: false })).toBe(true);
    expect(canSendFriendChallenge({ sentCount: 3, isPro: false })).toBe(false);
    expect(canSendFriendChallenge({ sentCount: 99, isPro: true })).toBe(true);
    expect(FREE_FRIEND_CHALLENGES_SENT).toBe(3);
  });

  it("labels statuses", () => {
    expect(challengeStatusLabel("pending")).toBe("Pending");
    expect(challengeStatusLabel("completed")).toBe("Completed");
  });

  it("includes useful presets", () => {
    expect(CHALLENGE_PRESETS.some((preset) => preset.label.includes("225"))).toBe(
      true,
    );
  });
});
