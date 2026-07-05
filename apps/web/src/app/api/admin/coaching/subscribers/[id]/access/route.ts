import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) return adminUnauthorizedResponse();
  const { id } = await context.params;
  const body = await request.text();
  return proxyAdminApi(
    `/admin/coaching/subscribers/${encodeURIComponent(id)}/access`,
    { method: "POST", body },
  );
}
