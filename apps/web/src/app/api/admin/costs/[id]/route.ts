import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await context.params;
  const body = await request.text();
  return proxyAdminApi(`/admin/costs/${id}`, { method: "PATCH", body });
}

export async function DELETE(_request: Request, context: RouteContext) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await context.params;
  return proxyAdminApi(`/admin/costs/${id}`, { method: "DELETE" });
}
