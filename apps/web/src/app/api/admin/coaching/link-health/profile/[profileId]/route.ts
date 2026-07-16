import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ profileId: string }> },
) {
  if (!(await isAdminAuthenticated())) return adminUnauthorizedResponse();
  const { profileId } = await context.params;
  return proxyAdminApi(
    `/admin/coaching/link-health/profile/${encodeURIComponent(profileId)}`,
  );
}
