import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import {
  COACH_SESSION_COOKIE,
  coachingApiBaseUrl,
  readCoachSessionToken,
} from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Generous vs. the gateway's normal-case timeouts — a fresh generation can
// legitimately run for a while and streaming isn't the "hung request" the
// gateway's per-path timeouts are guarding against.
const STREAM_TIMEOUT_MS = 180_000;

export async function GET(request: NextRequest) {
  const store = await cookies();
  const cookieToken = readCoachSessionToken(store.get(COACH_SESSION_COOKIE)?.value);
  const headerToken = request.headers.get("X-Coach-Token")?.trim() || "";
  const passcode = request.headers.get("X-Coach-Passcode")?.trim() || "";

  const headers = new Headers();
  const token = cookieToken || headerToken;
  if (token) headers.set("X-Coach-Token", token);
  if (passcode) headers.set("X-Coach-Passcode", passcode);

  const target = `${coachingApiBaseUrl()}/coaching/precall-summary/stream${request.nextUrl.search}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const timedOut = err instanceof DOMException && err.name === "AbortError";
    return NextResponse.json(
      { detail: timedOut ? "upstream_timeout" : "upstream_unreachable" },
      { status: timedOut ? 504 : 502 },
    );
  }

  if (!upstream.ok || !upstream.body) {
    clearTimeout(timer);
    let detail = "upstream_error";
    try {
      const body = await upstream.json();
      detail = body?.detail || detail;
    } catch {
      // upstream body wasn't JSON (or was empty) — fall back to the generic detail.
    }
    return NextResponse.json({ detail }, { status: upstream.status || 502 });
  }

  // Clear the abort timer once the stream is flowing — STREAM_TIMEOUT_MS
  // guards connection setup, not the lifetime of an in-progress generation.
  clearTimeout(timer);

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
