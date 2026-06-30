import { NextResponse } from "next/server";

import { isAdminAuthenticated } from "@/lib/adminSession";

export const runtime = "nodejs";

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

/** Must match the API's `coach_signup_code()` fallback in coaching_public.py. */
const DEFAULT_COACH_SIGNUP_ACCESS_CODE = "fitfo-coach-launch";

/**
 * Admin-gated proxy for coach account creation.
 *
 * Only signed-in admins (valid admin session cookie) can create coaches for
 * now. The shared backend access code lives in the web env and is injected here
 * server-side, so it's never shipped to the browser and the public backend
 * /coaching/coach-signup endpoint can't be created against directly.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ detail: "unauthorized" }, { status: 401 });
  }

  let handle = "";
  try {
    const body = (await request.json()) as { handle?: unknown };
    handle = typeof body.handle === "string" ? body.handle : "";
  } catch {
    return NextResponse.json({ detail: "invalid_body" }, { status: 400 });
  }
  if (!handle.trim()) {
    return NextResponse.json({ detail: "handle_required" }, { status: 400 });
  }

  const apiBase = (
    env("API_INTERNAL_URL") ||
    env("NEXT_PUBLIC_API_URL") ||
    "http://localhost:8000"
  ).replace(/\/+$/, "");

  const upstream = await fetch(`${apiBase}/coaching/coach-signup`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      handle: handle.trim(),
      access_code: env("COACH_SIGNUP_ACCESS_CODE") || DEFAULT_COACH_SIGNUP_ACCESS_CODE,
    }),
  });

  const text = await upstream.text();
  const hasBody =
    text.length > 0 && upstream.status !== 204 && upstream.status !== 304;
  return new NextResponse(hasBody ? text : null, {
    status: upstream.status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": upstream.headers.get("content-type") || "application/json",
    },
  });
}
