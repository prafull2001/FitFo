import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  COACH_SESSION_COOKIE,
  clearCoachSessionCookie,
  readCoachSessionToken,
  setCoachSessionCookie,
} from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const store = await cookies();
  const token = readCoachSessionToken(store.get(COACH_SESSION_COOKIE)?.value);
  return NextResponse.json({ authenticated: Boolean(token) });
}

export async function POST(request: Request): Promise<NextResponse> {
  let token = "";
  try {
    const body = (await request.json()) as { token?: unknown };
    token = typeof body.token === "string" ? body.token.trim() : "";
  } catch {
    return NextResponse.json({ detail: "invalid_body" }, { status: 400 });
  }
  if (!readCoachSessionToken(token)) {
    return NextResponse.json({ detail: "invalid_token" }, { status: 400 });
  }
  const response = NextResponse.json({ ok: true });
  setCoachSessionCookie(response, token);
  return response;
}

export async function DELETE(): Promise<NextResponse> {
  const response = NextResponse.json({ ok: true });
  clearCoachSessionCookie(response);
  return response;
}
