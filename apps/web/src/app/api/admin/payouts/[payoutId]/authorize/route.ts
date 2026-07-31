import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ payoutId: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { payoutId } = await params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/payouts/${encodeURIComponent(payoutId)}/authorize`,
    { method: "POST", body },
  );
}
