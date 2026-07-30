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
  const { searchParams } = new URL(request.url);
  const query = searchParams.toString();
  return proxyAdminApi(
    `/admin/campaigns/email-opt-outs${query ? `?${query}` : ""}`,
  );
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const body = await request.text();
  return proxyAdminApi("/admin/campaigns/email-opt-outs", {
    method: "POST",
    body,
  });
}

export async function DELETE(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { searchParams } = new URL(request.url);
  const email = searchParams.get("email") ?? "";
  if (!email.trim()) {
    return Response.json({ detail: "email is required." }, { status: 422 });
  }
  return proxyAdminApi(
    `/admin/campaigns/email-opt-outs/${encodeURIComponent(email)}`,
    { method: "DELETE" },
  );
}
