import type {
  LeaderboardMode,
  LeaderboardResponse,
  LiveWorkoutLeaderboardResponse,
} from "../types";
import { USE_DEV_MOCK_DATA } from "./devMockData";

const MOCK_CURRENT_USER_ID = "mock-user-you";

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

const MOCK_STREAK_ENTRIES: LeaderboardResponse["entries"] = [
  {
    rank: 1,
    user_id: "mock-user-maya",
    username: "mayafit",
    full_name: "Maya Chen",
    current_streak_days: 21,
    longest_streak_days: 28,
    total_workouts: 64,
    fitfo_score: 2100,
    last_workout_id: "w1",
    last_workout_title: "Push · Chest & Triceps",
    last_workout_completed_at: hoursAgo(5),
    last_workout_exercise_count: 6,
    is_live: true,
  },
  {
    rank: 2,
    user_id: "mock-user-jordan",
    username: "jordanlifts",
    full_name: "Jordan Lee",
    current_streak_days: 18,
    longest_streak_days: 18,
    total_workouts: 52,
    fitfo_score: 1850,
    last_workout_id: "w2",
    last_workout_title: "Lower · Squat Focus",
    last_workout_completed_at: hoursAgo(20),
    last_workout_exercise_count: 5,
    is_live: false,
  },
  {
    rank: 3,
    user_id: "mock-user-alex",
    username: "alexrivera",
    full_name: "Alex Rivera",
    current_streak_days: 14,
    longest_streak_days: 19,
    total_workouts: 41,
    fitfo_score: 1600,
    last_workout_id: "w3",
    last_workout_title: "Full Body · Athlete",
    last_workout_completed_at: daysAgo(1),
    last_workout_exercise_count: 8,
    is_live: false,
  },
  {
    rank: 4,
    user_id: MOCK_CURRENT_USER_ID,
    username: "you",
    full_name: "You",
    current_streak_days: 12,
    longest_streak_days: 16,
    total_workouts: 38,
    fitfo_score: 1420,
    is_current_user: true,
    last_workout_id: "w4",
    last_workout_title: "Upper · Hypertrophy",
    last_workout_completed_at: hoursAgo(28),
    last_workout_exercise_count: 7,
    is_live: false,
  },
  {
    rank: 5,
    user_id: "mock-user-sam",
    username: "samstrong",
    full_name: "Sam Ortiz",
    current_streak_days: 11,
    longest_streak_days: 11,
    total_workouts: 29,
    fitfo_score: 1200,
    last_workout_id: "w5",
    last_workout_title: "Core + Conditioning",
    last_workout_completed_at: daysAgo(1),
    last_workout_exercise_count: 4,
    is_live: true,
  },
  {
    rank: 6,
    user_id: "mock-user-taylor",
    username: "taylorruns",
    full_name: "Taylor Brooks",
    current_streak_days: 9,
    longest_streak_days: 14,
    total_workouts: 33,
    fitfo_score: 980,
    last_workout_id: "w6",
    last_workout_title: "Glutes & Hamstrings",
    last_workout_completed_at: daysAgo(2),
    last_workout_exercise_count: 6,
  },
  {
    rank: 7,
    user_id: "mock-user-riley",
    username: "rileygains",
    full_name: "Riley Park",
    current_streak_days: 8,
    longest_streak_days: 12,
    total_workouts: 27,
    fitfo_score: 860,
    last_workout_id: "w7",
    last_workout_title: "Pull · Back & Biceps",
    last_workout_completed_at: daysAgo(2),
    last_workout_exercise_count: 6,
  },
  {
    rank: 8,
    user_id: "mock-user-casey",
    username: "caseyfit",
    full_name: "Casey Nguyen",
    current_streak_days: 7,
    longest_streak_days: 10,
    total_workouts: 22,
    fitfo_score: 740,
    last_workout_id: "w8",
    last_workout_title: "Shoulders & Arms",
    last_workout_completed_at: daysAgo(3),
    last_workout_exercise_count: 5,
  },
  {
    rank: 9,
    user_id: "mock-user-drew",
    username: "drewdaily",
    full_name: "Drew Martinez",
    current_streak_days: 6,
    longest_streak_days: 9,
    total_workouts: 19,
    fitfo_score: 620,
    last_workout_id: "w9",
    last_workout_title: "Leg Day · Quads",
    last_workout_completed_at: daysAgo(3),
    last_workout_exercise_count: 5,
  },
  {
    rank: 10,
    user_id: "mock-user-jamie",
    username: "jamieiron",
    full_name: "Jamie Walsh",
    current_streak_days: 5,
    longest_streak_days: 8,
    total_workouts: 17,
    fitfo_score: 500,
    last_workout_id: "w10",
    last_workout_title: "Push · Shoulder Focus",
    last_workout_completed_at: daysAgo(4),
    last_workout_exercise_count: 6,
  },
  {
    rank: 11,
    user_id: "mock-user-quinn",
    username: "quinnwork",
    full_name: "Quinn Ellis",
    current_streak_days: 4,
    longest_streak_days: 7,
    total_workouts: 14,
    fitfo_score: 400,
    last_workout_id: "w11",
    last_workout_title: "Mobility + Core",
    last_workout_completed_at: daysAgo(5),
    last_workout_exercise_count: 4,
  },
  {
    rank: 12,
    user_id: "mock-user-avery",
    username: "averytrain",
    full_name: "Avery Kim",
    current_streak_days: 3,
    longest_streak_days: 6,
    total_workouts: 11,
    fitfo_score: 300,
    last_workout_id: "w12",
    last_workout_title: "Full Body · Beginner",
    last_workout_completed_at: daysAgo(6),
    last_workout_exercise_count: 5,
  },
];

const MOCK_STREAK_PINNED: LeaderboardResponse["current_user_entry"] = {
  rank: 18,
  user_id: MOCK_CURRENT_USER_ID,
  username: "you",
  full_name: "You",
  current_streak_days: 12,
  longest_streak_days: 16,
  total_workouts: 38,
    fitfo_score: 800,
  is_current_user: true,
  last_workout_id: "w4",
  last_workout_title: "Upper · Hypertrophy",
  last_workout_completed_at: hoursAgo(28),
  last_workout_exercise_count: 7,
};

function buildMockLiveData(): LiveWorkoutLeaderboardResponse {
  return {
    entries: [
      {
        rank: 1,
        user_id: "mock-user-maya",
        username: "mayafit",
        full_name: "Maya Chen",
        workout_title: "Push · Chest & Triceps",
        started_at: minutesAgo(52),
        is_paused: false,
        exercise_count: 6,
        completed_set_count: 14,
        total_set_count: 18,
        elapsed_seconds: 52 * 60,
      },
      {
        rank: 2,
        user_id: "mock-user-sam",
        username: "samstrong",
        full_name: "Sam Ortiz",
        workout_title: "Core + Conditioning",
        started_at: minutesAgo(34),
        is_paused: false,
        exercise_count: 4,
        completed_set_count: 9,
        total_set_count: 12,
        elapsed_seconds: 34 * 60,
      },
      {
        rank: 3,
        user_id: MOCK_CURRENT_USER_ID,
        username: "you",
        full_name: "You",
        workout_title: "Upper · Hypertrophy",
        started_at: minutesAgo(19),
        is_paused: false,
        exercise_count: 7,
        completed_set_count: 6,
        total_set_count: 21,
        elapsed_seconds: 19 * 60,
        is_current_user: true,
      },
      {
        rank: 4,
        user_id: "mock-user-jordan",
        username: "jordanlifts",
        full_name: "Jordan Lee",
        workout_title: "Lower · Squat Focus",
        started_at: minutesAgo(61),
        is_paused: true,
        exercise_count: 5,
        completed_set_count: 11,
        total_set_count: 15,
        elapsed_seconds: 61 * 60,
      },
      {
        rank: 5,
        user_id: "mock-user-riley",
        username: "rileygains",
        full_name: "Riley Park",
        workout_title: "Pull · Back & Biceps",
        started_at: minutesAgo(12),
        is_paused: false,
        exercise_count: 6,
        completed_set_count: 3,
        total_set_count: 16,
        elapsed_seconds: 12 * 60,
      },
    ],
    current_user_entry: null,
  };
}

const MOCK_STREAK_RESPONSE: LeaderboardResponse = {
  entries: MOCK_STREAK_ENTRIES,
  current_user_entry: null,
  total_participants: MOCK_STREAK_ENTRIES.length,
  total_users: 20_000,
};

/** Optional pinned row — set USE_MOCK_PINNED_USER to preview the footer rank card. */
export const USE_MOCK_PINNED_STREAK_USER = false;

export function getMockLeaderboardData(
  mode: LeaderboardMode | "live",
): LeaderboardResponse | LiveWorkoutLeaderboardResponse {
  if (mode === "live") {
    return buildMockLiveData();
  }

  if (USE_MOCK_PINNED_STREAK_USER) {
    return {
      entries: MOCK_STREAK_ENTRIES.filter(
        (entry) => entry.user_id !== MOCK_CURRENT_USER_ID,
      ).map((entry, index) => ({ ...entry, rank: index + 1 })),
      current_user_entry: MOCK_STREAK_PINNED,
      total_participants: MOCK_STREAK_ENTRIES.length,
      total_users: 20_000,
    };
  }

  return MOCK_STREAK_RESPONSE;
}
