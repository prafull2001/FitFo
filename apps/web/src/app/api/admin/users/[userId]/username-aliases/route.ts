import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { userId } = await context.params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/users/${encodeURIComponent(userId)}/username-aliases`,
    { method: "POST", body },
  );
}
