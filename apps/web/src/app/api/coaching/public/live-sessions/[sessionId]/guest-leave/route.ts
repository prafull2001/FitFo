import { NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy for browser guest leave attendance. */
export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await context.params;
  let guestId = "";
  try {
    const body = (await request.json()) as { guest_id?: string };
    guestId = body.guest_id?.trim() ?? "";
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/public/live-sessions/${encodeURIComponent(sessionId)}/guest-leave`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest_id: guestId }),
        cache: "no-store",
      },
    );
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || !body) {
      return NextResponse.json(
        body ?? { error: "guest_leave_failed" },
        { status: upstream.status || 502 },
      );
    }
    return NextResponse.json(body, { status: 200 });
  } catch {
    return NextResponse.json({ error: "guest_leave_failed" }, { status: 502 });
  }
}
