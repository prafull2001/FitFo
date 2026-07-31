import { NextRequest, NextResponse } from "next/server";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Same-origin proxy so the JN billing step can preview codes without CORS. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code")?.trim() || "";
  if (!code) {
    return NextResponse.json({ error: "code_required" }, { status: 400 });
  }
  try {
    const upstream = await fetch(
      `${API_BASE}/coaching/2on1-presale/discount?code=${encodeURIComponent(code)}`,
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
