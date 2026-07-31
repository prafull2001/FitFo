import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import {
  COACH_SESSION_COOKIE,
  coachingApiBaseUrl,
  readCoachSessionToken,
} from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// This is a deployment-platform ceiling, not an application timeout.
// The backend begins SSE immediately, so normal requests should finish
// far below this value.
export const maxDuration = 300;

async function readUpstreamError(response: Response): Promise<string> {
  const fallback = "upstream_error";

  try {
    const body = (await response.json()) as { detail?: unknown };
    return typeof body.detail === "string" && body.detail
      ? body.detail
      : fallback;
  } catch {
    return fallback;
  }
}

export async function GET(request: NextRequest) {
  const clientId = request.nextUrl.searchParams.get("client_id")?.trim();

  if (!clientId) {
    return NextResponse.json(
      { detail: "client_id_required" },
      { status: 400 },
    );
  }

  const store = await cookies();
  const cookieToken = readCoachSessionToken(
    store.get(COACH_SESSION_COOKIE)?.value,
  );
  const headerToken = request.headers.get("X-Coach-Token")?.trim() ?? "";
  const passcode = request.headers.get("X-Coach-Passcode")?.trim() ?? "";

  const headers = new Headers({
    Accept: "text/event-stream",
  });

  const token = cookieToken || headerToken;

  if (token) {
    headers.set("X-Coach-Token", token);
  }

  if (passcode) {
    headers.set("X-Coach-Passcode", passcode);
  }

  const baseUrl = coachingApiBaseUrl().replace(/\/+$/, "");
  const target = new URL(`${baseUrl}/coaching/precall-summary/stream`);
  target.searchParams.set("client_id", clientId);

  let upstream: Response;

  try {
    upstream = await fetch(target, {
      method: "GET",
      headers,
      cache: "no-store",

      // Closing the panel aborts:
      // browser -> Next.js -> FastAPI -> OpenAI response stream.
      signal: request.signal,
    });
  } catch {
    // The browser has already disconnected, so no useful response body
    // can be delivered. 499 is commonly used for client-closed requests.
    if (request.signal.aborted) {
      return new Response(null, { status: 499 });
    }

    return NextResponse.json(
      { detail: "upstream_unreachable" },
      { status: 502 },
    );
  }

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { detail: await readUpstreamError(upstream) },
      { status: upstream.status || 502 },
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type":
        upstream.headers.get("content-type") ??
        "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}