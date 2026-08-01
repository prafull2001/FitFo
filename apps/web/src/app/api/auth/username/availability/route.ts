import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export async function GET(request: Request) {
  const username = new URL(request.url).searchParams.get("username")?.trim();
  if (!username) {
    return NextResponse.json({ detail: "Username is required." }, { status: 400 });
  }

  try {
    const query = new URLSearchParams({ username });
    const upstream = await fetch(
      `${API_BASE}/auth/username/availability?${query.toString()}`,
      { cache: "no-store" },
    );
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
      },
    });
  } catch {
    return NextResponse.json(
      { detail: "Username availability is temporarily unavailable." },
      { status: 502 },
    );
  }
}
