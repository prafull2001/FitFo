import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ leadId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { leadId } = await params;
  return proxyAdminApi(
    `/admin/notifications/2on1-presale/leads/${encodeURIComponent(leadId)}/launch-link`,
    { method: "POST" },
  );
}
