import crypto from "node:crypto";

import { NextResponse } from "next/server";

import {
  adminMagicLinkExpiresAt,
  createAdminMagicLinkToken,
} from "@/lib/adminSession";
import { SITE_URL } from "@/lib/siteUrls";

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
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  let password = "";
  try {
    const body = (await request.json()) as { password?: unknown };
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!password || !timingSafeEqual(password, expected)) {
    return NextResponse.json(
      { detail: "Invalid admin password." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const now = Date.now();
  const token = createAdminMagicLinkToken(now);
  if (!token) {
    return NextResponse.json(
      { detail: "ADMIN_SESSION_SECRET is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const url = `${SITE_URL.replace(/\/+$/, "")}/api/admin/magic-enter?k=${encodeURIComponent(token)}`;

  return NextResponse.json(
    {
      url,
      expiresAt: adminMagicLinkExpiresAt(now).toISOString(),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        Pragma: "no-cache",
      },
    },
  );
}
