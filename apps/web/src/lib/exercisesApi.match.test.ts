import { describe, expect, it } from "vitest";

import { matchCatalogExercise, type CatalogExercise } from "./exercisesApi";

const catalog: CatalogExercise[] = [
  {
    id: "incline_db_press",
    name: "Incline Dumbbell Press",
    coarse_group: "chest",
    equipment: ["dumbbell"],
    primary_muscles: ["chest"],
    default_sets: 3,
    default_reps: 10,
    poster_url: null,
    animation_url: null,
  },
  {
    id: "db_bench_press",
    name: "Dumbbell Bench Press",
    coarse_group: "chest",
    equipment: ["dumbbell"],
    primary_muscles: ["chest"],
    default_sets: 3,
    default_reps: 10,
    poster_url: null,
    animation_url: null,
  },
  {
    id: "decline_db_press",
    name: "Decline Dumbbell Press",
    coarse_group: "chest",
    equipment: ["dumbbell"],
    primary_muscles: ["chest"],
    default_sets: 3,
    default_reps: 10,
    poster_url: null,
    animation_url: null,
  },
];

describe("matchCatalogExercise", () => {
  it("maps DB Press + low incline notes to Incline Dumbbell Press", () => {
    const found = matchCatalogExercise(catalog, "DB Press", "Low incline. Tar");
    expect(found?.id).toBe("incline_db_press");
    expect(found?.name).toBe("Incline Dumbbell Press");
  });

  it("keeps flat presses off the incline entry when notes say flat", () => {
    const found = matchCatalogExercise(catalog, "DB Press", "Flat bench");
    expect(found?.id).toBe("db_bench_press");
  });
});
