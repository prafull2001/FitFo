import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  return proxyAdminApi("/admin/coaching/coaches");
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const body = await request.text();
  return proxyAdminApi("/admin/coaching/coaches", { method: "POST", body });
}
