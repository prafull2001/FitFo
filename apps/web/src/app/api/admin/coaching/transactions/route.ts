import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const qs = new URL(request.url).search; // forwards ?coach_id=&limit=&offset=
  return proxyAdminApi(`/admin/coaching/transactions${qs}`);
}
