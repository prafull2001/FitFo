import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Catch-all proxy for the escrow payout controls
// (/admin/coaching/escrow/overview, .../allocations/{id}/release, ...).
function target(path: string[], search: string): string {
  const pathname = path.map((segment) => encodeURIComponent(segment)).join("/");
  return `/admin/coaching/escrow/${pathname}${search}`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { path } = await params;
  return proxyAdminApi(target(path, new URL(request.url).search));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { path } = await params;
  const body = await request.text();
  return proxyAdminApi(target(path, new URL(request.url).search), {
    method: "POST",
    body: body || "{}",
  });
}
