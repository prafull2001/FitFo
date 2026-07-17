import { NextResponse } from "next/server";
import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";
import {
  adminStreakUsesDirectHandler,
  handleAdminStreakError,
} from "@/lib/adminStreakRoute";
import { previewStreakRestore } from "@/lib/adminUserStreak";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const bodyText = await request.text();
  const body = JSON.parse(bodyText || "{}") as {
    user_id?: string;
    target_days?: number;
  };

  if (adminStreakUsesDirectHandler()) {
    try {
      const userId = String(body.user_id ?? "").trim();
      const targetDays = Number(body.target_days);
      if (!userId) {
        return NextResponse.json({ detail: "user_id is required." }, { status: 422 });
      }
      return NextResponse.json(await previewStreakRestore(userId, targetDays));
    } catch (error) {
      return handleAdminStreakError(error);
    }
  }

  return proxyAdminApi("/admin/users/streak/preview", {
    method: "POST",
    body: bodyText || "{}",
  });
}
