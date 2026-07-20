import { NextResponse } from "next/server";

import { DEMO_FIXTURE, type DemoDashboard } from "@/lib/demoDashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read-only backend feed for the public /demo client app.
 *
 * The demo account's access token lives only in server env (FITFO_DEMO_ACCESS_TOKEN)
 * and is attached here, so it is never exposed to the browser. Only this GET is
 * proxied — there is deliberately no POST handler, which is what makes the demo
 * safe to expose publicly: a visitor cannot write to the demo account no matter
 * what they click, because no write path exists on this origin.
 *
 * Falls back to the local fixture whenever the demo account is unconfigured or
 * the API is unreachable, so /demo always renders something real-looking.
 */

const API_BASE = (
  process.env.API_INTERNAL_URL?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  "http://localhost:8000"
).replace(/\/+$/, "");

/** Cache the upstream payload briefly so a demo link in a group chat can't fan out into per-visitor API load. */
const REVALIDATE_SECONDS = 60;

function fixtureResponse(reason: string) {
  return NextResponse.json(
    { ...DEMO_FIXTURE, source: "fixture" as const, fixture_reason: reason },
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=60" } },
  );
}

export async function GET() {
  const token = process.env.FITFO_DEMO_ACCESS_TOKEN?.trim();
  if (!token) return fixtureResponse("not_configured");

  const coachId = process.env.FITFO_DEMO_COACH_ID?.trim();
  const query = coachId ? `?coach_id=${encodeURIComponent(coachId)}` : "";

  try {
    const res = await fetch(`${API_BASE}/coaching/client/daily-dashboard${query}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      next: { revalidate: REVALIDATE_SECONDS },
    });

    if (!res.ok) return fixtureResponse(`upstream_${res.status}`);

    const payload = (await res.json()) as DemoDashboard;
    // An unlinked/entitlement-less demo account returns a valid 200 with no
    // program attached, which would render an empty shell — prefer the fixture.
    if (!payload?.available || !payload?.linked) return fixtureResponse("demo_account_not_linked");

    return NextResponse.json(
      { ...payload, source: "live" as const },
      { headers: { "Cache-Control": "public, max-age=0, s-maxage=60" } },
    );
  } catch {
    return fixtureResponse("upstream_unavailable");
  }
}
