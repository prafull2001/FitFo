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
  const { searchParams } = new URL(request.url);
  const query = searchParams.toString();
  return proxyAdminApi(`/admin/campaigns/send-log${query ? `?${query}` : ""}`);
}
