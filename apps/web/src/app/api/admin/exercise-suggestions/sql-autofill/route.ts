import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const body = await request.text();
  return proxyAdminApi("/admin/users/exercise-suggestions/sql-autofill", {
    method: "POST",
    body: body || "{}",
  });
}
