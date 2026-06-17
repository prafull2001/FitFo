import type { ImageSourcePropType } from "react-native";

import { countExercisesInPlan } from "./fitfo";
import type { SavedRoutinePreview, WorkoutExercise, WorkoutPlan } from "../types";

export interface CreatorWorkoutCatalogEntry {
  id: string;
  title: string;
  description: string;
  plan: WorkoutPlan;
  sourceUrl?: string | null;
}

export interface CreatorWorkoutCatalog {
  id: string;
  name: string;
  specialty: string;
  handle: string;
  avatar: ImageSourcePropType;
  profileUrls: readonly string[];
  workouts: readonly CreatorWorkoutCatalogEntry[];
}

function metaForPlan(plan: WorkoutPlan): { metaLeft: string; metaRight: string } {
  const exerciseCount = countExercisesInPlan(plan);
  const blockCount = plan.blocks.length;
  return {
    metaLeft:
      exerciseCount > 0
        ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
        : "Workout",
    metaRight: blockCount === 1 ? "1 block" : `${blockCount} blocks`,
  };
}

function exercise(
  name: string,
  sets: number,
  reps: number,
): WorkoutExercise {
  return {
    name,
    sets,
    reps,
    duration_sec: null,
    rest_sec: null,
    notes: null,
  };
}

const JACOB_PUSH_PLAN: WorkoutPlan = {
  title: "Jacob's Push Day",
  workout_type: "hypertrophy",
  muscle_groups: ["chest", "shoulders", "arms"],
  equipment: ["machines", "cables", "dumbbells"],
  blocks: [
    {
      name: "Push",
      exercises: [
        exercise("Cable Lateral Raises", 3, 12),
        exercise("Pec Deck", 3, 10),
        exercise("Incline Press", 3, 8),
        exercise("Machine Shoulder Press", 3, 8),
        exercise("JM Press", 3, 8),
        exercise("Single Arm Cable Extension", 2, 12),
      ],
    },
  ],
  notes: null,
};

const JACOB_PULL_PLAN: WorkoutPlan = {
  title: "Jacob's Pull Day",
  workout_type: "hypertrophy",
  muscle_groups: ["back", "arms"],
  equipment: ["machines", "cables", "barbell"],
  blocks: [
    {
      name: "Pull",
      exercises: [
        exercise("Wide-Grip Lat Pulldown", 3, 8),
        exercise("T-Bar Row", 3, 8),
        exercise("Lat Pullover", 3, 10),
        exercise("Preacher Curl", 3, 10),
        exercise("Hammer Curl", 2, 12),
      ],
    },
  ],
  notes: null,
};

const NUNO_PUSH_PLAN: WorkoutPlan = {
  title: "Nuno push workout",
  workout_type: "strength",
  muscle_groups: ["chest", "shoulders", "arms"],
  equipment: ["dumbbells", "machines", "cables"],
  blocks: [
    {
      name: "Push day",
      exercises: [
        exercise("Single arm lateral raise", 3, 8),
        exercise("Pec dec", 3, 8),
        exercise("Incline press", 3, 8),
        exercise("Shoulder press machine", 3, 8),
        exercise("Tricep dip machine", 2, 8),
        exercise("Single arm cable extension", 2, 10),
      ],
    },
  ],
  notes: null,
};

const NUNO_PULL_PLAN: WorkoutPlan = {
  title: "Nuno pull workout",
  workout_type: "strength",
  muscle_groups: ["back", "arms"],
  equipment: ["machines", "cables"],
  blocks: [
    {
      name: "Pull day",
      exercises: [
        exercise("Lat pulldown", 3, 8),
        exercise("T-bar row", 3, 8),
        exercise("Lat pullover", 3, 10),
        exercise("Preacher curl", 3, 10),
        exercise("Hammer curl", 2, 12),
      ],
    },
  ],
  notes: null,
};

const NIRV_LOWER_PLAN: WorkoutPlan = {
  title: "Nirv's Lower Day",
  workout_type: "strength",
  muscle_groups: ["legs"],
  equipment: ["barbell", "machines", "dumbbells"],
  blocks: [
    {
      name: "Lower",
      exercises: [
        exercise("Hack Squat", 4, 8),
        exercise("Romanian Deadlift", 3, 8),
        exercise("Leg Extensions", 3, 12),
        exercise("Seated Hamstring Curls", 3, 12),
        exercise("Standing Calf Raises", 3, 15),
      ],
    },
  ],
  notes: null,
};

const NIRV_UPPER_PLAN: WorkoutPlan = {
  title: "Nirv's Upper Day",
  workout_type: "strength",
  muscle_groups: ["chest", "back", "shoulders"],
  equipment: ["dumbbells", "machines", "cables"],
  blocks: [
    {
      name: "Upper",
      exercises: [
        exercise("Flat Press", 3, 8),
        exercise("Chest-Supported Row", 3, 8),
        exercise("Shoulder Press", 3, 8),
        exercise("Cable Lateral Raises", 3, 12),
        exercise("Face Pulls", 3, 15),
      ],
    },
  ],
  notes: null,
};

export const CREATOR_WORKOUT_CATALOG: readonly CreatorWorkoutCatalog[] = [
  {
    id: "jacob",
    name: "Jacob",
    specialty: "Hypertrophy",
    handle: "@jacoboestreichercoaching",
    avatar: require("../../assets/team/jacob.jpg"),
    profileUrls: [
      "https://www.tiktok.com/@jacoboestreichercoaching",
      "https://www.instagram.com/jacoboestreichercoaching",
    ],
    workouts: [
      {
        id: "jacob-push",
        title: JACOB_PUSH_PLAN.title ?? "Jacob's Push Day",
        description: "Chest, shoulders, and triceps from Jacob's hypertrophy split.",
        plan: JACOB_PUSH_PLAN,
        sourceUrl: "https://www.tiktok.com/@jacoboestreichercoaching",
      },
      {
        id: "jacob-pull",
        title: JACOB_PULL_PLAN.title ?? "Jacob's Pull Day",
        description: "Back and biceps session built around Jacob's coaching style.",
        plan: JACOB_PULL_PLAN,
        sourceUrl: "https://www.tiktok.com/@jacoboestreichercoaching",
      },
    ],
  },
  {
    id: "nuno",
    name: "Nuno",
    specialty: "Athletic",
    handle: "@nunoliftz",
    avatar: require("../../assets/team/nuno.png"),
    profileUrls: [
      "https://www.tiktok.com/@nunoliftz",
      "https://www.instagram.com/nunoliftz",
    ],
    workouts: [
      {
        id: "nuno-push",
        title: NUNO_PUSH_PLAN.title ?? "Nuno push workout",
        description: "Push-day staples from Nuno's reel-to-routine library.",
        plan: NUNO_PUSH_PLAN,
        sourceUrl: "https://www.tiktok.com/@nunoliftz",
      },
      {
        id: "nuno-pull",
        title: NUNO_PULL_PLAN.title ?? "Nuno pull workout",
        description: "Back and arm work pulled from Nuno's training content.",
        plan: NUNO_PULL_PLAN,
        sourceUrl: "https://www.tiktok.com/@nunoliftz",
      },
    ],
  },
  {
    id: "nirv",
    name: "Nirv",
    specialty: "Hybrid",
    handle: "@nirvdoesfitness",
    avatar: require("../../assets/team/nirv.png"),
    profileUrls: [
      "https://www.tiktok.com/@nirvdoesfitness",
      "https://www.instagram.com/nirvdoesfitness",
    ],
    workouts: [
      {
        id: "nirv-lower",
        title: NIRV_LOWER_PLAN.title ?? "Nirv's Lower Day",
        description: "Lower-body strength session from Nirv's programming.",
        plan: NIRV_LOWER_PLAN,
        sourceUrl: "https://www.tiktok.com/@nirvdoesfitness",
      },
      {
        id: "nirv-upper",
        title: NIRV_UPPER_PLAN.title ?? "Nirv's Upper Day",
        description: "Upper-body push and pull work from Nirv's library.",
        plan: NIRV_UPPER_PLAN,
        sourceUrl: "https://www.tiktok.com/@nirvdoesfitness",
      },
    ],
  },
] as const;

export function getCreatorWorkoutCatalog(
  creatorId: string,
): CreatorWorkoutCatalog | undefined {
  return CREATOR_WORKOUT_CATALOG.find((creator) => creator.id === creatorId);
}

export function createCreatorWorkoutPreview(
  creator: CreatorWorkoutCatalog,
  workout: CreatorWorkoutCatalogEntry,
): SavedRoutinePreview {
  const meta = metaForPlan(workout.plan);
  return {
    id: `creator:${creator.id}:${workout.id}`,
    title: workout.title,
    description: workout.description,
    metaLeft: meta.metaLeft,
    metaRight: meta.metaRight,
    badgeLabel: creator.name,
    workoutPlan: workout.plan,
    sourceUrl: workout.sourceUrl ?? null,
  };
}
