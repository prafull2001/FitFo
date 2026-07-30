import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import {
  COACH_SESSION_COOKIE,
  coachingApiBaseUrl,
  readCoachSessionToken,
} from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_GATEWAY_TIMEOUT_MS = 20_000;
const AI_GATEWAY_TIMEOUT_MS = 120_000;
/** JN Growth / cohort lead merge can exceed the default on large lists. */
const COHORT_GATEWAY_TIMEOUT_MS = 90_000;
/** Live Charge unpaid walks Stripe per lead — match the browser client budget. */
const CHARGE_GATEWAY_TIMEOUT_MS = 180_000;

function gatewayTimeoutMs(pathname: string): number {
  // Path segments are joined without a leading slash ("programs/generate").
  const path = pathname.toLowerCase().replace(/^\/+/, "");
  if (
    path.includes("ai-edit") ||
    path === "programs/generate" ||
    path.endsWith("/programs/generate") ||
    (path.includes("program-agent-v2") && path.includes("regenerate")) ||
    (path.includes("program-agent-v2") && path.includes("publish")) ||
    path.includes("nutrition/generate") ||
    (path.includes("plan-reviews/") && path.endsWith("/regenerate")) ||
    path.endsWith("transcribe") ||
    path.endsWith("/recording") ||
    path.endsWith("/replay") ||
    path === "me/vsl" ||
    path.endsWith("/me/vsl") ||
    path === "me/voice/clone" ||
    path.endsWith("/me/voice/clone") ||
    path.endsWith("/process-notes") ||
    // PDF client imports run an LLM extraction pass server-side.
    path.startsWith("migrations")
  ) {
    return AI_GATEWAY_TIMEOUT_MS;
  }
  if (
    path === "me/presale/charge-launch" ||
    path.endsWith("/presale/charge-launch")
  ) {
    return CHARGE_GATEWAY_TIMEOUT_MS;
  }
  if (
    path === "me-cohort" ||
    path.startsWith("me-cohort?") ||
    path === "me/2on1-launch" ||
    path.startsWith("me/2on1-launch") ||
    path === "clients/export"
  ) {
    return COHORT_GATEWAY_TIMEOUT_MS;
  }
  return DEFAULT_GATEWAY_TIMEOUT_MS;
}

async function proxy(request: NextRequest, path: string[]): Promise<NextResponse> {
  const pathname = path.map((segment) => encodeURIComponent(segment)).join("/");
  const target = `${coachingApiBaseUrl()}/coaching/${pathname}${request.nextUrl.search}`;

  const store = await cookies();
  const cookieToken = readCoachSessionToken(store.get(COACH_SESSION_COOKIE)?.value);
  const headerToken = request.headers.get("X-Coach-Token")?.trim() || "";
  const passcode = request.headers.get("X-Coach-Passcode")?.trim() || "";

  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);

  const token = cookieToken || headerToken;
  if (token) headers.set("X-Coach-Token", token);
  if (passcode) headers.set("X-Coach-Passcode", passcode);
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim() || "";
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);

  const init: RequestInit = {
    method: request.method,
    headers,
    cache: "no-store",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), gatewayTimeoutMs(pathname));
  let upstream: Response;
  try {
    upstream = await fetch(target, { ...init, signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    const timedOut = err instanceof DOMException && err.name === "AbortError";
    return NextResponse.json(
      { detail: timedOut ? "upstream_timeout" : "upstream_unreachable" },
      { status: timedOut ? 504 : 502 },
    );
  } finally {
    clearTimeout(timer);
  }
  // arrayBuffer preserves binary downloads (xlsx) and still works for JSON.
  const buf = await upstream.arrayBuffer();
  const hasBody =
    buf.byteLength > 0 && upstream.status !== 204 && upstream.status !== 304;

  const responseHeaders: Record<string, string> = {
    "Cache-Control": "no-store",
    "Content-Type": upstream.headers.get("content-type") || "application/json",
  };
  const disposition = upstream.headers.get("content-disposition");
  if (disposition) responseHeaders["Content-Disposition"] = disposition;

  return new NextResponse(hasBody ? buf : null, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function PUT(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  return proxy(request, path);
}
