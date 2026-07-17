import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { id } = await params;
  const sessionId = new URL(request.url).searchParams.get("session_id")?.trim();
  if (!sessionId) {
    return new Response(JSON.stringify({ detail: "session_id is required." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const qs = new URLSearchParams({ session_id: sessionId });
  return proxyAdminApi(
    `/admin/coaching/coaches/${encodeURIComponent(id)}/webinar-funnel?${qs.toString()}`,
  );
}
