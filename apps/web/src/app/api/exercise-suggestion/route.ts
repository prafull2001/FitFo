import { NextResponse } from "next/server";

import { getSuggestionsClient } from "@/lib/supabaseSuggestions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MOVEMENTS = new Set([
  "compound",
  "isolation",
  "cardio",
  "mobility",
  "stability",
]);
const MUSCLE_GROUPS = new Set([
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
  "core",
  "cardio",
  "mobility",
]);

function str(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim().slice(0, max);
  return clean || null;
}

function int(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

/** Public exercise-suggestion submit — inserts one review-queue row through
 * the anon key + an insert-only RLS policy (no service key, no env vars).
 * Suggestions never auto-enter the exercises catalog. */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ detail: "Invalid request." }, { status: 400 });
  }

  const name = str(body.name, 200);
  if (!name) {
    return NextResponse.json(
      { detail: "The exercise name is required." },
      { status: 400 },
    );
  }

  const muscleGroups = Array.isArray(body.muscle_groups)
    ? body.muscle_groups
        .map((g) => String(g).trim().toLowerCase())
        .filter((g) => MUSCLE_GROUPS.has(g))
        .slice(0, 8)
    : [];
  const equipment = Array.isArray(body.equipment)
    ? body.equipment
        .map((e) => String(e).trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 10)
    : [];
  const movementRaw = str(body.movement, 40)?.toLowerCase() ?? null;

  const payload = {
    name,
    muscle_groups: muscleGroups,
    equipment,
    movement: movementRaw && MOVEMENTS.has(movementRaw) ? movementRaw : null,
    unilateral: typeof body.unilateral === "boolean" ? body.unilateral : null,
    default_sets: int(body.default_sets, 1, 20),
    default_reps: int(body.default_reps, 1, 200),
    default_rest_sec: int(body.default_rest_sec, 0, 1200),
    step_instructions: str(body.step_instructions, 4000),
    benefits: str(body.benefits, 2000),
    common_mistakes: str(body.common_mistakes, 2000),
    about: str(body.about, 2000),
    media_url: str(body.media_url, 1000),
    submitter_email: str(body.submitter_email, 320)?.toLowerCase() ?? null,
    user_agent: (request.headers.get("user-agent") || "").slice(0, 500) || null,
  };

  try {
    // No .select() — the anon role has no SELECT policy, so an insert with
    // RETURNING would be rejected. Insert-only is exactly the point.
    const { error } = await getSuggestionsClient()
      .from("exercise_suggestions")
      .insert(payload);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (exc) {
    console.error("exercise suggestion insert failed", exc);
    return NextResponse.json(
      { detail: "Could not submit right now. Please try again." },
      { status: 500 },
    );
  }
}
