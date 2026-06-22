import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ coachId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { coachId } = await params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/coaching/payouts/${encodeURIComponent(coachId)}/mark-paid`,
    { method: "POST", body: body || "{}" },
  );
}
