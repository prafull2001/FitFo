import crypto from "node:crypto";

import { NextResponse } from "next/server";

import { setAdminSessionCookie } from "@/lib/adminSession";

export const runtime = "nodejs";

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export async function POST(request: Request) {
  const expected = process.env.ADMIN_DASHBOARD_PASSWORD?.trim() ?? "";
  if (!expected) {
    return NextResponse.json(
      { detail: "ADMIN_DASHBOARD_PASSWORD is not configured." },
      { status: 503 },
    );
  }

  let password = "";
  try {
    const body = (await request.json()) as { password?: unknown };
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body." }, { status: 400 });
  }

  if (!password || !timingSafeEqual(password, expected)) {
    return NextResponse.json({ detail: "Invalid admin password." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  setAdminSessionCookie(response);
  return response;
}
