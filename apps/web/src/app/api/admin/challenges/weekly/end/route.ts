import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  return proxyAdminApi("/admin/challenges/weekly/end", {
    method: "POST",
    body: "{}",
  });
}
