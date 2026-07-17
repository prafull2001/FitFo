import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await params;
  return proxyAdminApi(
    `/admin/coaching/coaches/${encodeURIComponent(id)}/live-sessions`,
  );
}
