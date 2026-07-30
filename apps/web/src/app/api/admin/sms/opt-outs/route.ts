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
  return proxyAdminApi(`/admin/sms/opt-outs${query ? `?${query}` : ""}`);
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const body = await request.text();
  return proxyAdminApi("/admin/sms/opt-outs", { method: "POST", body });
}

export async function DELETE(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const { searchParams } = new URL(request.url);
  const phone = searchParams.get("phone") ?? "";
  if (!phone.trim()) {
    return Response.json({ detail: "phone is required." }, { status: 422 });
  }
  return proxyAdminApi(`/admin/sms/opt-outs/${encodeURIComponent(phone)}`, {
    method: "DELETE",
  });
}
