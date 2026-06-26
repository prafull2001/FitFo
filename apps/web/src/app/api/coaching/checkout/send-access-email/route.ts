import { NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy for the success-page access-code email fallback. */
export async function POST(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("session_id")?.trim();
  if (!sessionId) {
    return NextResponse.json({ ready: false }, { status: 400 });
  }

  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/checkout/send-access-email?session_id=${encodeURIComponent(sessionId)}`,
      { method: "POST", cache: "no-store" },
    );
    const body = await upstream.json().catch(() => ({ ready: false }));
    return NextResponse.json(body, { status: upstream.ok ? 200 : upstream.status });
  } catch {
    return NextResponse.json({ ready: false }, { status: 502 });
  }
}
