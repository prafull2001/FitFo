import { NextResponse } from "next/server";

import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
} from "@/lib/adminSession";
import {
  ADMIN_RPC_SECRET,
  getSuggestionsClient,
} from "@/lib/supabaseSuggestions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin list of community exercise suggestions. Double-gated: the admin
 * session cookie here, plus the shared secret checked inside the
 * admin_list_exercise_suggestions() SECURITY DEFINER function. */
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
    const { data, error } = await getSuggestionsClient().rpc(
      "admin_list_exercise_suggestions",
      { p_secret: ADMIN_RPC_SECRET, p_limit: limit, p_offset: offset },
    );
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    return NextResponse.json({
      suggestions: rows,
      total: rows.length,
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
