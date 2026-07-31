import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Catch-all proxy for /admin/marketing/* on the FastAPI backend.
 *
 * The marketing engine has ~50 endpoints. One catch-all beats fifty
 * near-identical route files: every one of them would be the same three lines,
 * and the copies are how a route quietly ships without its auth check.
 *
 * Only the path segments and the query string are forwarded, and each segment
 * is encoded — a path is built from user-controlled ids (campaign, step,
 * contact), so it must not be able to escape the /admin/marketing prefix.
 */
function targetFor(path: string[], request: Request): string {
  const segments = path.map((segment) => encodeURIComponent(segment)).join("/");
  const query = new URL(request.url).searchParams.toString();
  return `/admin/marketing/${segments}${query ? `?${query}` : ""}`;
}

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context, method: string) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { path } = await context.params;
  const body =
    method === "GET" || method === "DELETE" ? undefined : await request.text();
  return proxyAdminApi(targetFor(path, request), { method, body });
}

export async function GET(request: Request, context: Context) {
  return handle(request, context, "GET");
}

export async function POST(request: Request, context: Context) {
  return handle(request, context, "POST");
}

export async function PATCH(request: Request, context: Context) {
  return handle(request, context, "PATCH");
}

export async function PUT(request: Request, context: Context) {
  return handle(request, context, "PUT");
}

export async function DELETE(request: Request, context: Context) {
  return handle(request, context, "DELETE");
}
