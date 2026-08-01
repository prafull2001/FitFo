import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Catch-all proxy for /admin/lead-drip/* on the FastAPI backend.
 *
 * The 31-day coaching lead drip has had a complete admin API since it shipped
 * — status, enroll, tick, per-day preview, test send — and no proxy route, so
 * none of it was reachable from the dashboard. "Is the drip running?" could
 * only be answered over SSH, which is how it came to be believed live while it
 * had in fact never sent anything.
 */
function targetFor(path: string[], request: Request): string {
  const segments = path.map((segment) => encodeURIComponent(segment)).join("/");
  const query = new URL(request.url).searchParams.toString();
  return `/admin/lead-drip/${segments}${query ? `?${query}` : ""}`;
}

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context, method: string) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { path } = await context.params;
  const body = method === "GET" ? undefined : await request.text();
  return proxyAdminApi(targetFor(path, request), { method, body });
}

export async function GET(request: Request, context: Context) {
  return handle(request, context, "GET");
}

export async function POST(request: Request, context: Context) {
  return handle(request, context, "POST");
}
