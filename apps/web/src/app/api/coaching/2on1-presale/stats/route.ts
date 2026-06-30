import { NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy so the 2:1 presale page can load spot counts without CORS. */
export async function GET() {
  try {
    const upstream = await fetch(`${API_BASE}/coaching/2on1-presale/stats`, {
      next: { revalidate: 15 },
    });
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || !body) {
      return NextResponse.json(
        { error: "stats_failed" },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, {
      status: 200,
      headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" },
    });
  } catch {
    return NextResponse.json({ error: "stats_failed" }, { status: 502 });
  }
}
