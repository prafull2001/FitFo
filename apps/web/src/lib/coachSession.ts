import "server-only";

import { NextResponse } from "next/server";

export const COACH_SESSION_COOKIE = "fitfo_coach_session";
const COACH_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/** Coach API token (`coach_id.signature`) stored in an httpOnly cookie. */
export function readCoachSessionToken(value: string | undefined): string | null {
  const token = (value || "").trim();
  if (!token || !token.includes(".")) return null;
  return token;
}

export function setCoachSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(COACH_SESSION_COOKIE, token, {
    httpOnly: true,
    maxAge: COACH_SESSION_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export function clearCoachSessionCookie(response: NextResponse): void {
  response.cookies.set(COACH_SESSION_COOKIE, "", {
    httpOnly: true,
    maxAge: 0,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export function coachingApiBaseUrl(): string {
  return (
    process.env.API_INTERNAL_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_URL?.trim() ||
    "http://localhost:8000"
  ).replace(/\/+$/, "");
}
