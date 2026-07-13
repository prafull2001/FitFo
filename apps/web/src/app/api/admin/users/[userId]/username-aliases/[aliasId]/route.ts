import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ userId: string; aliasId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { userId, aliasId } = await context.params;
  return proxyAdminApi(
    `/admin/users/${encodeURIComponent(userId)}/username-aliases/${encodeURIComponent(aliasId)}`,
    { method: "DELETE" },
  );
}
