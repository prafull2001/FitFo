import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/coaching/coaches/${encodeURIComponent(id)}/presale/reserve-retry-blast`,
    { method: "POST", body },
  );
}
