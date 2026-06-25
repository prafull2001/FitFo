import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminMultipart,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await context.params;
  const formData = await request.formData();
  return proxyAdminMultipart(
    `/admin/coaching/coaches/${encodeURIComponent(id)}/avatar`,
    formData,
  );
}
