import { NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy so the success page never hits cross-origin CORS on poll. */
export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("session_id")?.trim();
  if (!sessionId) {
    return NextResponse.json({ ready: false }, { status: 400 });
  }

  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/checkout/status?session_id=${encodeURIComponent(sessionId)}`,
      { cache: "no-store" },
    );
    const body = await upstream.json().catch(() => ({ ready: false }));
    return NextResponse.json(body, { status: upstream.ok ? 200 : upstream.status });
  } catch {
    return NextResponse.json({ ready: false }, { status: 502 });
  }
}
