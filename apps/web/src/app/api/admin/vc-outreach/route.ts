import {
  adminUnauthorizedResponse,
  isAdminAuthenticated,
  proxyAdminApi,
  proxyAdminMultipart,
} from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const url = new URL(request.url);
  if (url.searchParams.get("action") === "contacts") {
    return proxyAdminApi("/admin/vc-outreach/contacts");
  }
  return proxyAdminApi(`/admin/vc-outreach${url.search}`);
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const url = new URL(request.url);
  const action = url.searchParams.get("action");

  if (action === "openvc") {
    const formData = await request.formData();
    return proxyAdminMultipart("/admin/vc-outreach/openvc", formData);
  }

  const body = await request.text();
  const path =
    action === "test"
      ? "/admin/vc-outreach/test"
      : action === "apollo"
        ? "/admin/vc-outreach/apollo"
          : action === "contacts"
          ? "/admin/vc-outreach/contacts"
          : action === "cancel"
            ? "/admin/vc-outreach/cancel"
            : action === "autopilot"
              ? "/admin/vc-outreach/autopilot"
              : "/admin/vc-outreach/send";
  return proxyAdminApi(path, { method: "POST", body });
}

export async function DELETE(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return adminUnauthorizedResponse();
  }
  const url = new URL(request.url);
  if (url.searchParams.get("action") !== "contacts") {
    return new Response("Not found", { status: 404 });
  }
  const email = url.searchParams.get("email");
  if (!email) {
    return new Response("email required", { status: 400 });
  }
  return proxyAdminApi(
    `/admin/vc-outreach/contacts?email=${encodeURIComponent(email)}`,
    { method: "DELETE" },
  );
}
