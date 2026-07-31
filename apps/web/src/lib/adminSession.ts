import "server-only";

import crypto from "node:crypto";

import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ADMIN_SESSION_COOKIE = "fitfo_admin_session";
const ADMIN_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12;

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function sign(value: string): string {
  const secret = env("ADMIN_SESSION_SECRET");
  if (!secret) {
    throw new Error("ADMIN_SESSION_SECRET is not configured.");
  }
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function createAdminSessionCookieValue(now = Date.now()): string {
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now,
      exp: now + ADMIN_SESSION_MAX_AGE_SECONDS * 1000,
    }),
  );
  return `${payload}.${sign(payload)}`;
}

export function verifyAdminSessionCookieValue(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const [payload, signature, extra] = value.split(".");
  if (!payload || !signature || extra) {
    return false;
  }

  let parsed: { exp?: unknown };
  try {
    if (!timingSafeEqual(signature, sign(payload))) {
      return false;
    }
    parsed = JSON.parse(base64UrlDecode(payload)) as { exp?: unknown };
  } catch {
    return false;
  }

  return typeof parsed.exp === "number" && parsed.exp > Date.now();
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  return verifyAdminSessionCookieValue(
    cookieStore.get(ADMIN_SESSION_COOKIE)?.value,
  );
}

export function setAdminSessionCookie(response: NextResponse): void {
  response.cookies.set(
    ADMIN_SESSION_COOKIE,
    createAdminSessionCookieValue(),
    {
      httpOnly: true,
      maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  );
}

export function adminUnauthorizedResponse(): NextResponse {
  return NextResponse.json({ detail: "Admin login required." }, { status: 401 });
}

export function getAdminApiConfig():
  | { ok: true; apiBase: string; token: string }
  | { ok: false; response: NextResponse } {
  const apiBase = (
    env("API_INTERNAL_URL") ||
    env("NEXT_PUBLIC_API_URL") ||
    "http://localhost:8000"
  ).replace(/\/+$/, "");
  const token = env("ADMIN_API_TOKEN");

  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: "ADMIN_API_TOKEN is not configured on the web app." },
        { status: 503 },
      ),
    };
  }

  return { ok: true, apiBase, token };
}

export async function proxyAdminApi(
  targetUrl: string,
  init?: { method?: string; body?: string },
): Promise<NextResponse> {
  const config = getAdminApiConfig();
  if (!config.ok) {
    return config.response;
  }

  const headers: Record<string, string> = {
    "X-Admin-Token": config.token,
  };
  if (init?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const upstream = await fetch(`${config.apiBase}${targetUrl}`, {
    cache: "no-store",
    method: init?.method ?? "GET",
    headers,
    body: init?.body,
  });
  const body = await upstream.text();
  // 204/304 responses must not carry a body — passing one (even "") makes the
  // NextResponse constructor throw, which surfaces to the client as an HTTP 500
  // even though the upstream call (e.g. DELETE) actually succeeded.
  const hasBody = body.length > 0 && upstream.status !== 204 && upstream.status !== 304;
  return new NextResponse(hasBody ? body : null, {
    status: upstream.status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type":
        upstream.headers.get("content-type") || "application/json",
    },
  });
}

const ADMIN_MAGIC_LINK_PURPOSE = "admin-magic-gen-v1";
const ADMIN_MAGIC_LINK_TTL_MS = 60 * 60 * 1000;

type AdminMagicLinkPayload = {
  iat: number;
  exp: number;
};

function signAdminMagicPayload(payloadB64: string): string {
  const secret = env("ADMIN_SESSION_SECRET");
  if (!secret) {
    throw new Error("ADMIN_SESSION_SECRET is not configured.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`${ADMIN_MAGIC_LINK_PURPOSE}:${payloadB64}`)
    .digest("base64url");
}

/** HMAC token valid for one hour from generation. */
export function createAdminMagicLinkToken(now = Date.now()): string | null {
  if (!env("ADMIN_SESSION_SECRET")) {
    return null;
  }
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now,
      exp: now + ADMIN_MAGIC_LINK_TTL_MS,
    } satisfies AdminMagicLinkPayload),
  );
  return `${payload}.${signAdminMagicPayload(payload)}`;
}

export function verifyAdminMagicLinkToken(
  token: string,
  now = Date.now(),
): boolean {
  if (!token || !env("ADMIN_SESSION_SECRET")) {
    return false;
  }

  const [payloadB64, signature, extra] = token.split(".");
  if (!payloadB64 || !signature || extra) {
    return false;
  }

  let parsed: AdminMagicLinkPayload;
  try {
    if (!timingSafeEqual(signature, signAdminMagicPayload(payloadB64))) {
      return false;
    }
    parsed = JSON.parse(base64UrlDecode(payloadB64)) as AdminMagicLinkPayload;
  } catch {
    return false;
  }

  return (
    typeof parsed.iat === "number" &&
    typeof parsed.exp === "number" &&
    parsed.iat <= now + 60_000 &&
    parsed.exp > now
  );
}

/** Instant the generated magic link stops working. */
export function adminMagicLinkExpiresAt(now = Date.now()): Date {
  return new Date(now + ADMIN_MAGIC_LINK_TTL_MS);
}

export async function proxyAdminMultipart(
  targetUrl: string,
  formData: FormData,
): Promise<NextResponse> {
  const config = getAdminApiConfig();
  if (!config.ok) {
    return config.response;
  }

  const upstream = await fetch(`${config.apiBase}${targetUrl}`, {
    cache: "no-store",
    method: "POST",
    headers: { "X-Admin-Token": config.token },
    body: formData,
  });
  const body = await upstream.text();
  const hasBody = body.length > 0 && upstream.status !== 204 && upstream.status !== 304;
  return new NextResponse(hasBody ? body : null, {
    status: upstream.status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type":
        upstream.headers.get("content-type") || "application/json",
    },
  });
}
