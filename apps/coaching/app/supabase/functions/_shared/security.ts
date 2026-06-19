// Shared security helpers for edge functions.
//
//   - rateLimit():     call from public-facing functions (signup, intake)
//   - requireCronAuth: call from internal cron-triggered functions
//                      (adherence-eval, apply-credit, notify-daily)
//
// Both expect to be passed an authenticated supabase client created with the
// SERVICE_ROLE_KEY.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, X-Cron-Secret, X-Coach-Passcode, X-Client-Token, X-Coach-Handle",
};

/** Extract the best-guess client IP from a Deno request behind a CDN. */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

interface RateBucket { key: string; max: number; windowSec: number }

/**
 * Check N buckets in one call. Returns { allowed, blockedBy } where blockedBy
 * is the first bucket that tripped, or undefined if all passed.
 *
 * Each bucket gets ONE row written per window per key. Multiple call sites
 * sharing a key share the bucket.
 */
export async function rateLimit(
  supabase: SupabaseClient,
  buckets: RateBucket[],
): Promise<{ allowed: true } | { allowed: false; blockedBy: RateBucket }> {
  for (const b of buckets) {
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_key: b.key,
      p_max_count: b.max,
      p_window_seconds: b.windowSec,
    });
    // SECURITY (panel P1-B): fail CLOSED on RPC error. A transient failure of
    // the limiter must NOT silently disable every abuse limit at once: that
    // would open credential stuffing, signup/reset spam, and turn any
    // email-keyed account endpoint into an unthrottled mass-harvest. Treat an
    // unreachable limiter as "this bucket tripped" and log loudly.
    if (error) {
      console.error("rate_limit_rpc_error_fail_closed", b.key, error.message);
      return { allowed: false, blockedBy: b };
    }
    if (data === false) return { allowed: false, blockedBy: b };
  }
  return { allowed: true };
}

/**
 * Guards an endpoint behind a shared-secret header so only the scheduler
 * (Supabase pg_cron / external cron / GitHub Actions) can fire it.
 *
 * Set CRON_SECRET as a function secret:
 *   supabase secrets set CRON_SECRET="$(openssl rand -base64 32)"
 *
 * Callers send: X-Cron-Secret: <the secret>
 */
export function requireCronAuth(req: Request): Response | null {
  const provided = req.headers.get("x-cron-secret");
  const expected = Deno.env.get("CRON_SECRET");
  if (!expected) {
    // Configuration error, better to refuse than to be open.
    return new Response(JSON.stringify({ error: "cron_secret_not_configured" }), {
      status: 500,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
  if (provided !== expected) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
  return null; // passes
}

export function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", ...extraHeaders },
  });
}

export function tooManyRequests(bucket: RateBucket) {
  return json(
    {
      error: "rate_limited",
      bucket: bucket.key,
      max: bucket.max,
      window_seconds: bucket.windowSec,
      retry_after_seconds: bucket.windowSec, // worst case
    },
    429,
    { "Retry-After": String(bucket.windowSec) },
  );
}
