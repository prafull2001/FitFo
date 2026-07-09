import type {
  FriendChallengeRecord,
  FriendChallengeType,
} from "../types";

export const CHALLENGE_PRESETS: Array<{
  type: FriendChallengeType;
  label: string;
  description: string;
  exerciseName?: string;
  targetWeightLbs?: number;
  targetPercentIncrease?: number;
}> = [
  {
    type: "workout_count_week",
    label: "Most workouts this week",
    description: "Who logs more sessions before the week ends?",
  },
  {
    type: "exercise_pr_percent",
    label: "Bench +25% PR",
    description: "First to hit a 25% bench press PR wins.",
    exerciseName: "Bench Press",
    targetPercentIncrease: 25,
  },
  {
    type: "exercise_weight",
    label: "225 lb squat",
    description: "First to squat 225 lbs wins.",
    exerciseName: "Squat",
    targetWeightLbs: 225,
  },
  {
    type: "exercise_weight",
    label: "135 lb bench",
    description: "First to bench 135 lbs wins.",
    exerciseName: "Bench Press",
    targetWeightLbs: 135,
  },
  {
    type: "exercise_pr_percent",
    label: "Deadlift +15% PR",
    description: "First to add 15% to your deadlift PR wins.",
    exerciseName: "Deadlift",
    targetPercentIncrease: 15,
  },
];

export function challengeDisplayTitle(challenge: FriendChallengeRecord): string {
  switch (challenge.challenge_type) {
    case "workout_count_week":
      return "Most workouts this week";
    case "exercise_pr_percent": {
      const exercise = challenge.exercise_name?.trim() || "Lift";
      const pct = challenge.target_percent_increase ?? 0;
      return `First to ${exercise} +${pct}% PR`;
    }
    case "exercise_weight": {
      const exercise = challenge.exercise_name?.trim() || "Lift";
      const weight = challenge.target_weight_lbs ?? 0;
      return `First to ${weight} lb ${exercise}`;
    }
    case "workout_together": {
      const workoutTitle = challenge.message?.trim();
      return workoutTitle ? `Train together: ${workoutTitle}` : "Train together";
    }
  }
}

export function challengeStatusLabel(status: FriendChallengeRecord["status"]): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "active":
      return "Active";
    case "completed":
      return "Completed";
    case "declined":
      return "Declined";
    case "expired":
      return "Expired";
    case "cancelled":
      return "Cancelled";
  }
}

export function challengeProgressSummary(
  challenge: FriendChallengeRecord,
  viewerUserId: string | null,
): string {
  const isChallenger = viewerUserId === challenge.challenger_user_id;
  const myProgress = isChallenger
    ? challenge.challenger_progress
    : challenge.challenged_progress;
  const theirProgress = isChallenger
    ? challenge.challenged_progress
    : challenge.challenger_progress;

  if (challenge.challenge_type === "workout_count_week") {
    return `You ${myProgress.workout_count} · Them ${theirProgress.workout_count}`;
  }

  const myBest = myProgress.best_weight_lbs;
  const target = myProgress.target_weight_lbs ?? challenge.target_weight_lbs;
  if (myBest != null && target != null) {
    return `${myBest} / ${target} lbs`;
  }
  if (target != null) {
    return `Target ${target} lbs`;
  }
  return "Waiting for progress";
}

export function friendChallengeUserLabel(
  user: FriendChallengeRecord["challenger"],
): string {
  const username = user?.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return user?.full_name?.trim() || "Friend";
}
