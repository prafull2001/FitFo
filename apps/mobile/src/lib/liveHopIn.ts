import {
  ApiError,
  fetchFriendProfile,
  fetchLiveHopInPreview,
  takeMemberCompletedWorkout,
  takeMemberSavedWorkout,
} from "./api";
import { titlesMatch } from "./liveHopInMatch";
import type {
  FriendProfileResponse,
  FriendSavedWorkoutSummary,
  FriendWorkoutSummary,
  LiveHopInResponse,
  SavedWorkoutRecord,
} from "../types";

export { normalizeWorkoutTitle } from "./liveHopInMatch";

function hopInFromSavedWorkout(
  record: SavedWorkoutRecord,
  hostUserId: string,
  isFriend: boolean,
): LiveHopInResponse | null {
  if (!record.workout_plan) {
    return null;
  }
  return {
    user_id: hostUserId,
    workout_title: record.title,
    saved_workout_id: record.id,
    completed_workout_id: null,
    workout_plan: record.workout_plan,
    can_hop_in: true,
    is_friend: isFriend,
    host_group_id: null,
  };
}

function matchSavedWorkout(
  profile: FriendProfileResponse,
  workoutTitle: string,
): FriendSavedWorkoutSummary | null {
  return (
    (profile.saved_workouts ?? []).find((workout) =>
      titlesMatch(workout.title, workoutTitle),
    ) ?? null
  );
}

function matchRecentWorkout(
  profile: FriendProfileResponse,
  workoutTitle: string,
): FriendWorkoutSummary | null {
  return (
    profile.recent_workouts.find((workout) => titlesMatch(workout.title, workoutTitle)) ??
    null
  );
}

async function resolveViaFriendProfile(
  accessToken: string,
  hostUserId: string,
  workoutTitle: string,
): Promise<LiveHopInResponse | null> {
  const profile = await fetchFriendProfile(accessToken, hostUserId, {
    resolveLiveHopIn: true,
  });
  if (profile.live_hop_in?.can_hop_in && profile.live_hop_in.workout_plan) {
    return profile.live_hop_in;
  }

  const savedMatch = matchSavedWorkout(profile, workoutTitle);
  if (savedMatch) {
    try {
      const record = await takeMemberSavedWorkout(accessToken, hostUserId, savedMatch.id);
      return hopInFromSavedWorkout(record, hostUserId, Boolean(profile.is_friend));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) {
        throw error;
      }
    }
  }

  const recentMatch = matchRecentWorkout(profile, workoutTitle);
  if (recentMatch) {
    try {
      const record = await takeMemberCompletedWorkout(
        accessToken,
        hostUserId,
        recentMatch.id,
      );
      return hopInFromSavedWorkout(record, hostUserId, Boolean(profile.is_friend));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) {
        throw error;
      }
    }
  }

  return null;
}

export async function resolveLiveHopInPreview(
  accessToken: string,
  hostUserId: string,
  workoutTitle: string,
): Promise<LiveHopInResponse> {
  try {
    return await fetchLiveHopInPreview(accessToken, hostUserId);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) {
      throw error;
    }
  }

  const fallback = await resolveViaFriendProfile(accessToken, hostUserId, workoutTitle);
  if (fallback) {
    return fallback;
  }

  throw new Error(
    "We couldn't load their workout plan. Open their profile to save it, or try again in a moment.",
  );
}
