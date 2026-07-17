import "server-only";

import { NextResponse } from "next/server";

import {
  AdminStreakError,
  adminStreakErrorStatus,
} from "./adminUserStreak";
import { isAdminStreakDirectEnabled } from "./adminSupabase";

export async function handleAdminStreakError(error: unknown): Promise<NextResponse> {
  if (error instanceof AdminStreakError) {
    return NextResponse.json(
      { detail: error.message || error.code },
      { status: adminStreakErrorStatus(error.code) },
    );
  }
  const message = error instanceof Error ? error.message : "streak_request_failed";
  return NextResponse.json({ detail: message }, { status: 500 });
}

export function adminStreakUsesDirectHandler(): boolean {
  return isAdminStreakDirectEnabled();
}
