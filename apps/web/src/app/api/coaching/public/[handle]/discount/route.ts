import { NextRequest, NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy so landing pages can preview ?discount= without CORS. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ handle: string }> },
) {
  const { handle } = await params;
  const code = request.nextUrl.searchParams.get("code")?.trim() || "";
  if (!code) {
    return NextResponse.json({ error: "code_required" }, { status: 400 });
  }
  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/public/${encodeURIComponent(handle)}/discount?code=${encodeURIComponent(code)}`,
      { cache: "no-store" },
    );
    const body = await upstream.json().catch(() => null);
    if (!upstream.ok || !body) {
      return NextResponse.json(
        body && typeof body === "object" ? body : { error: "discount_failed" },
        { status: upstream.ok ? 502 : upstream.status },
      );
    }
    return NextResponse.json(body, {
      status: 200,
      headers: { "Cache-Control": "private, max-age=60" },
    });
  } catch {
    return NextResponse.json({ error: "discount_failed" }, { status: 502 });
  }
}
