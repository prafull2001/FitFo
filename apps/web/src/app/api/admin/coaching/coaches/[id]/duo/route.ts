import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await context.params;
  return proxyAdminApi(`/admin/coaching/coaches/${encodeURIComponent(id)}/duo`);
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await context.params;
  const body = await request.text();
  return proxyAdminApi(`/admin/coaching/coaches/${encodeURIComponent(id)}/duo`, {
    method: "PUT",
    body,
  });
}
