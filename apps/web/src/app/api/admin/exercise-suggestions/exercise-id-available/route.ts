import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const url = new URL(request.url);
  const query = url.searchParams.toString();
  return proxyAdminApi(
    `/admin/users/exercise-suggestions/exercise-id-available${query ? `?${query}` : ""}`,
  );
}
