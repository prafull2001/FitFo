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
import { getStreakOverview } from "@/lib/adminUserStreak";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const bodyText = await request.text();
  const body = JSON.parse(bodyText || "{}") as { user_id?: string };

  if (adminStreakUsesDirectHandler()) {
    try {
      const userId = String(body.user_id ?? "").trim();
      if (!userId) {
        return NextResponse.json({ detail: "user_id is required." }, { status: 422 });
      }
      return NextResponse.json(await getStreakOverview(userId));
    } catch (error) {
      return handleAdminStreakError(error);
    }
  }

  return proxyAdminApi("/admin/users/streak/overview", {
    method: "POST",
    body: bodyText || "{}",
  });
}
