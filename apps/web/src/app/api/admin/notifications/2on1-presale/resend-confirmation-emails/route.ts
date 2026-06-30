import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const url = new URL(request.url);
  const qs = url.searchParams.toString();
  const target = qs
    ? `/admin/notifications/2on1-presale/resend-confirmation-emails?${qs}`
    : "/admin/notifications/2on1-presale/resend-confirmation-emails";
  return proxyAdminApi(target, { method: "POST" });
}
