import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Catch-all proxy for every data-board section.
 *
 * One route instead of a file per metric family: board sections are read-only
 * GETs onto `/admin/board/*`, so the only per-section variation is the path
 * and the query string. Path segments are whitelisted to a slug charset so
 * this can't be used to reach arbitrary upstream admin endpoints.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }

  const { path } = await context.params;
  const segments = (path ?? []).filter(Boolean);
  if (!segments.length || segments.length > 3) {
    return Response.json({ detail: "Unknown board section." }, { status: 404 });
  }
  if (!segments.every((segment) => /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(segment))) {
    return Response.json({ detail: "Invalid board section." }, { status: 400 });
  }

  const query = new URL(request.url).searchParams.toString();
  return proxyAdminApi(`/admin/board/${segments.join("/")}${query ? `?${query}` : ""}`);
}
