import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) return adminUnauthorizedResponse();
  const query = new URL(request.url).searchParams.toString();
  return proxyAdminApi(
    `/admin/coaching/subscribers/user-search${query ? `?${query}` : ""}`,
  );
}
