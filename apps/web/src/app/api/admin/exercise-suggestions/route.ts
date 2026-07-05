import { NextResponse } from "next/server";

import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
} from "@/lib/adminSession";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin list of community exercise suggestions — reads Supabase directly
 * (no FastAPI hop), newest first. */
export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const url = new URL(request.url);
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get("limit") || "200", 10) || 200, 1),
    1000,
  );
  const offset = Math.max(
    parseInt(url.searchParams.get("offset") || "0", 10) || 0,
    0,
  );

  try {
    const { data, error, count } = await getSupabaseAdmin()
      .from("exercise_suggestions")
      .select(
        "id, name, muscle_groups, equipment, movement, unilateral, " +
          "default_sets, default_reps, default_rest_sec, step_instructions, " +
          "benefits, common_mistakes, about, media_url, submitter_email, " +
          "status, created_at",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return NextResponse.json({
      suggestions: data ?? [],
      total: count ?? data?.length ?? 0,
      limit,
      offset,
    });
  } catch (exc) {
    console.error("exercise suggestions list failed", exc);
    return NextResponse.json(
      { detail: "Could not load suggestions." },
      { status: 500 },
    );
  }
}
