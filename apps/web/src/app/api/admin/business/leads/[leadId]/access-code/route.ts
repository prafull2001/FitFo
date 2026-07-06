import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ leadId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { leadId } = await params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/business/leads/${encodeURIComponent(leadId)}/access-code`,
    {
      method: "POST",
      body: body || undefined,
    },
  );
}
