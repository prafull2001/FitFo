import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const { userId } = await context.params;
  const format = new URL(request.url).searchParams.get("format");
  const suffix = format ? `?format=${encodeURIComponent(format)}` : "";
  return proxyAdminApi(
    `/admin/users/${encodeURIComponent(userId)}/data-dump${suffix}`,
  );
}
