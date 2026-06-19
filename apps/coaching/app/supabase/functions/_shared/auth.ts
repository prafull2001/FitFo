// Interim auth helpers for fitness-coaching-app.
//
// Two identity paths:
//
// 1. CLIENT identity via per-client signed token (CLIENT_TOKEN env secret).
//    Format: <client_uuid>.<hex-hmac>
//    The coach sends each client a URL containing their token. SPA stores in
//    localStorage. Every me/* and log/* function verifies the token.
//
// 2. COACH identity via passcode (COACH_PASSCODE env secret).
//    The coach types it once into the SPA, SPA stores hash in localStorage,
//    sends as X-Coach-Passcode header on every coach-only call.
//
// Replace with Supabase Auth magic-links when you're ready for multi-coach +
// stronger session management.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json, CORS } from "./security.js";

// ---------------------------------------------------------------------------
// Client token (HMAC-signed client_id)
// ---------------------------------------------------------------------------

/**
 * Verify a client signed token. Token = `<client_id>.<hex_hmac>` where
 * hex_hmac = HMAC-SHA256(client_id, CLIENT_TOKEN_SECRET) hex-encoded.
 *
 * Returns the client_id if valid, null otherwise.
 */
export async function verifyClientToken(token: string | null): Promise<string | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [clientId, sig] = parts;
  if (!isUuid(clientId) || !/^[a-f0-9]{64}$/i.test(sig)) return null;

  const secret = Deno.env.get("CLIENT_TOKEN_SECRET");
  if (!secret) {
    console.error("CLIENT_TOKEN_SECRET not configured");
    return null;
  }
  const expected = await hmacHex(secret, clientId);
  return timingSafeEqual(sig, expected) ? clientId : null;
}

/**
 * Mint a client token. The coach hits an admin endpoint with the client_id,
 * gets back a signed token to send to that client.
 */
export async function mintClientToken(clientId: string): Promise<string> {
  const secret = Deno.env.get("CLIENT_TOKEN_SECRET");
  if (!secret) throw new Error("CLIENT_TOKEN_SECRET not configured");
  const sig = await hmacHex(secret, clientId);
  return `${clientId}.${sig}`;
}

/**
 * Convenience: extract + verify the client token from common header / query
 * locations. Returns the client_id or sends a 401 response.
 */
export async function requireClient(req: Request): Promise<
  { ok: true; clientId: string } | { ok: false; response: Response }
> {
  const token =
    req.headers.get("x-client-token") ??
    new URL(req.url).searchParams.get("client_token");
  const clientId = await verifyClientToken(token);
  if (!clientId) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "unauthorized_client" }), {
        status: 401,
        headers: { ...CORS, "Content-Type": "application/json" },
      }),
    };
  }
  return { ok: true, clientId };
}

/**
 * Like requireClient, but also rejects clients whose status is not 'active'
 * (P1-13). Client tokens are permanent HMACs over the bare client_id, so the
 * only way to lock out a churned / refunded / banned client without rotating
 * the global secret (which would invalidate EVERY client at once) is to gate on
 * clients.status. A coach revokes access by flipping status away from 'active'.
 * Adopt this on write paths (logging, etc.); read paths can keep requireClient.
 */
export async function requireActiveClient(
  supabase: SupabaseClient,
  req: Request,
): Promise<{ ok: true; clientId: string } | { ok: false; response: Response }> {
  const base = await requireClient(req);
  if (!base.ok) return base;
  const { data } = await supabase
    .from("clients")
    .select("status")
    .eq("id", base.clientId)
    .maybeSingle();
  // Treat a missing row or a non-active status as locked out. Null status is
  // tolerated (legacy rows) so we never lock out a valid client by accident.
  if (data && data.status && data.status !== "active") {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "account_inactive" }), {
        status: 403,
        headers: { ...CORS, "Content-Type": "application/json" },
      }),
    };
  }
  return { ok: true, clientId: base.clientId };
}

// ---------------------------------------------------------------------------
// Coach passcode
// ---------------------------------------------------------------------------

/**
 * Compare X-Coach-Passcode header to COACH_PASSCODE env secret.
 * Constant-time comparison.
 */
export function requireCoach(req: Request): Response | null {
  const provided = req.headers.get("x-coach-passcode") ?? "";
  // Multi-coach passcode (de-pivot): Jacob and Nuno are equal partners.
  // Either JACOB_PASSCODE or NUNO_COACH_PASSCODE authenticates; both fall
  // back to the shared COACH_PASSCODE if unset (backwards compatibility).
  // Friday-demo: DEMO_PASSCODE routes to a sandboxed demo coach
  // (handle="demo") that has no clients and no leads. Used to walk new
  // coaches through the surface as it looks on launch day before anyone
  // signs up.
  const jp = Deno.env.get("JACOB_PASSCODE") ?? "";
  const np = Deno.env.get("NUNO_COACH_PASSCODE") ?? "";
  const dp = Deno.env.get("DEMO_PASSCODE") ?? "";
  const shared = Deno.env.get("COACH_PASSCODE") ?? "";
  if (!jp && !np && !dp && !shared) {
    return json({ error: "coach_passcode_not_configured" }, 500);
  }
  const matches = (jp && timingSafeEqual(provided, jp))
              || (np && timingSafeEqual(provided, np))
              || (dp && timingSafeEqual(provided, dp))
              || (shared && timingSafeEqual(provided, shared));
  if (!matches) {
    return json({ error: "unauthorized_coach" }, 401);
  }
  return null;
}

/**
 * Resolve which coach the provided passcode belongs to. Returns the coach
 * handle ("jacob" / "nuno" / "demo") or null for shared/legacy passcode.
 * "demo" routes to the sandboxed launch-day demo coach.
 */
export function resolveCoachHandleFromPasscode(req: Request): "jacob" | "nuno" | "demo" | null {
  const provided = req.headers.get("x-coach-passcode") ?? "";
  const jp = Deno.env.get("JACOB_COACH_PASSCODE") ?? Deno.env.get("JACOB_PASSCODE") ?? "";
  const np = Deno.env.get("NUNO_COACH_PASSCODE") ?? "";
  const dp = Deno.env.get("DEMO_PASSCODE") ?? "";
  if (jp && timingSafeEqual(provided, jp)) return "jacob";
  if (np && timingSafeEqual(provided, np)) return "nuno";
  if (dp && timingSafeEqual(provided, dp)) return "demo";
  return null;
}

/**
 * Resolve a coach by matching the X-Coach-Passcode header against
 * coaches.passcode_hash (SHA-256 hex of the raw passcode). This is the
 * data-driven N-coach path: a new coach = a coaches row with a passcode_hash
 * set, no code edit. Returns the coach row or null.
 */
export async function coachByPasscodeHash(
  supabase: SupabaseClient,
  req: Request,
): Promise<{ id: string; handle: string } | null> {
  const provided = req.headers.get("x-coach-passcode") ?? "";
  if (!provided) return null;
  const hash = await sha256Hex(provided);
  const { data } = await supabase
    .from("coaches")
    .select("id, handle")
    .eq("passcode_hash", hash)
    .eq("active", true)
    .maybeSingle();
  return (data as { id: string; handle: string }) ?? null;
}

/**
 * Gate a coach request allowing BOTH the env passcodes (Jacob / Nuno / demo /
 * shared) AND a DB-backed per-coach passcode (coaches.passcode_hash). Returns
 * null when authorized, else the appropriate error Response. Use this instead
 * of the sync requireCoach() in write paths that should support data-driven
 * N-coach onboarding without a code edit.
 */
export async function requireCoachDb(
  supabase: SupabaseClient,
  req: Request,
): Promise<Response | null> {
  // env passcodes first (no DB hit for the common single-coach case)
  const envErr = requireCoach(req);
  if (!envErr) return null;
  // fall back to a DB-backed per-coach passcode
  const dbCoach = await coachByPasscodeHash(supabase, req);
  if (dbCoach) return null;
  return envErr; // 401 (or 500 if no passcode is configured at all)
}

/**
 * Resolve the active coach row for an authenticated coach session.
 *
 * Selection rule: prefer real named coach rows over the legacy "coach"
 * placeholder handle from the initial single-coach seed, falling back to
 * whatever active coach exists. This keeps backward compatibility if no
 * real coach row has been seeded yet.
 */
export async function activeCoach(
  supabase: SupabaseClient,
): Promise<{ id: string; handle: string } | null> {
  const { data: named } = await supabase
    .from("coaches")
    .select("id, handle")
    .eq("active", true)
    .neq("handle", "coach")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (named) return named;
  // Fallback: any active coach (covers the legacy single-coach seed case)
  const { data } = await supabase
    .from("coaches")
    .select("id, handle")
    .eq("active", true)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return data;
}

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();

export async function sha256Hex(message: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(message));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}


/**
 * Resolve the ACTUAL coach for an authenticated coach request: per-coach
 * passcode -> that coach's row; shared/legacy passcode -> first named
 * active coach. Use this instead of activeCoach() in every write path so
 * actions attribute to the person who pressed the button.
 */
export async function coachFromRequest(
  supabase: SupabaseClient,
  req: Request,
): Promise<{ id: string; handle: string } | null> {
  const handle = resolveCoachHandleFromPasscode(req);
  // P1-14: the demo handle must resolve to the actual demo coach row, NOT
  // fall through to activeCoach() (which returns a real coach). Otherwise a
  // DEMO_PASSCODE could attribute real DMs/voice notes to Jacob/Nuno and
  // reach real clients through the write paths. Resolve demo to its own row so
  // write paths that scope by coach.id stay sandboxed.
  if (handle) {
    const { data } = await supabase
      .from("coaches")
      .select("id, handle")
      .eq("handle", handle)
      .eq("active", true)
      .maybeSingle();
    if (data) return data as { id: string; handle: string };
  }
  // Data-driven N-coach path: a coach whose passcode_hash matches the header.
  const byHash = await coachByPasscodeHash(supabase, req);
  if (byHash) return byHash;
  return await activeCoach(supabase);
}
