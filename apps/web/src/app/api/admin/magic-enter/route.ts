import { NextResponse } from "next/server";

import {
  setAdminSessionCookie,
  verifyAdminMagicLinkToken,
} from "@/lib/adminSession";

export const runtime = "nodejs";

const NO_STORE = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("k") ?? "";

  if (!verifyAdminMagicLinkToken(token)) {
    return new NextResponse(null, { status: 404, headers: NO_STORE });
  }

  const adminUrl = new URL("/admin", request.url);
  const response = NextResponse.redirect(adminUrl, 302);
  setAdminSessionCookie(response);
  for (const [key, value] of Object.entries(NO_STORE)) {
    response.headers.set(key, value);
  }
  return response;
}
