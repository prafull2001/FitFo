import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const { id } = await context.params;
  return proxyAdminApi(
    `/admin/users/developer-applications/${encodeURIComponent(id)}/ai-review`,
    { method: "POST" },
  );
}
