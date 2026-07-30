import { NextResponse } from "next/server";

import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOARD_ALL_TIME_RPC_DAYS = "9999";

/**
 * Catch-all proxy for every data-board section.
 *
 * One route instead of a file per metric family: board sections are read-only
 * GETs onto `/admin/board/*`, so the only per-section variation is the path
 * and the query string. Path segments are whitelisted to a slug charset so
 * this can't be used to reach arbitrary upstream admin endpoints.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const { path } = await context.params;
  const segments = (path ?? []).filter(Boolean);
  if (!segments.length || segments.length > 3) {
    return Response.json({ detail: "Unknown board section." }, { status: 404 });
  }
  if (!segments.every((segment) => /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(segment))) {
    return Response.json({ detail: "Invalid board section." }, { status: 400 });
  }

  const searchParams = new URL(request.url).searchParams;
  const wantsAllTime = searchParams.get("days") === "0";
  const upstreamParams = new URLSearchParams(searchParams);
  if (wantsAllTime) {
    // Older API builds rejected `days=0` at validation time; the RPC window
    // still treats 9999 as effectively all product history.
    upstreamParams.set("days", BOARD_ALL_TIME_RPC_DAYS);
  }

  const query = upstreamParams.toString();
  const upstream = await proxyAdminApi(
    `/admin/board/${segments.join("/")}${query ? `?${query}` : ""}`,
  );

  if (!wantsAllTime || upstream.status < 200 || upstream.status >= 300) {
    return upstream;
  }

  const body = await upstream.text();
  if (!body) {
    return upstream;
  }

  try {
    const payload = JSON.parse(body) as Record<string, unknown>;
    payload.days = 0;
    payload.all_time = true;
    return NextResponse.json(payload, {
      status: upstream.status,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new NextResponse(body, {
      status: upstream.status,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": upstream.headers.get("content-type") || "application/json",
      },
    });
  }
}
