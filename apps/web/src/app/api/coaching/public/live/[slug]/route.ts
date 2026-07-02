import { NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy for public live status (story links). */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/public/live/${encodeURIComponent(slug)}`,
      { cache: "no-store" },
    );
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || !body) {
      return NextResponse.json(
        { error: "live_status_failed" },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, { status: 200 });
  } catch {
    return NextResponse.json({ error: "live_status_failed" }, { status: 502 });
  }
}
