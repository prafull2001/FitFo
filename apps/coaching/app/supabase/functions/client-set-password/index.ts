// Edge function: client-set-password
//
// Authenticated as a client (X-Client-Token header). Sets or rotates the
// client's password.
//
// Body: { password, current_password? }
//   - First-time set: password_set_at is null, no current_password required.
//   - Rotate: current_password REQUIRED and must verify.
//
// Returns: { ok: true, password_set_at }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";
import { hashPassword, verifyPassword } from "../_shared/password.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch {}
  const password = typeof body.password === "string" ? body.password : "";
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";

  if (!password || password.length < 8) {
    return json({ error: "password_too_short", min_length: 8 }, 400);
  }

  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `setpw:ip:${ip}`, max: 10, windowSec: 600 },
    { key: `setpw:client:${auth.clientId}`, max: 5, windowSec: 600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  const { data: client } = await supabase
    .from("clients")
    .select("id, password_hash, password_set_at, password_reset_at")
    .eq("id", auth.clientId)
    .maybeSingle();

  if (!client) return json({ error: "client_not_found" }, 404);

  // A recent reset request (a magic link emailed to the account owner) lets the
  // member set a NEW password without knowing the old one, which is the whole
  // point of "forgot password". Window: 60 minutes. This also covers a
  // post-purchase buyer whose email already carried a password.
  const RESET_WINDOW_MS = 60 * 60 * 1000;
  const hasRecentReset = !!client.password_reset_at &&
    (Date.now() - new Date(client.password_reset_at).getTime() < RESET_WINDOW_MS);

  // Rotate path: an account that already has a password must prove the current
  // one, UNLESS they arrived through a fresh reset link.
  if (client.password_set_at && client.password_hash && !hasRecentReset) {
    if (!currentPassword) {
      return json({ error: "current_password_required" }, 400);
    }
    const ok = await verifyPassword(currentPassword, client.password_hash);
    if (!ok) return json({ error: "current_password_wrong" }, 401);
  }

  const newHash = await hashPassword(password);
  const setAt = new Date().toISOString();
  const { error } = await supabase
    .from("clients")
    .update({ password_hash: newHash, password_set_at: setAt, password_reset_at: null })
    .eq("id", auth.clientId);
  if (error) { console.error("client_set_password_failed", error.message); return json({ error: "update_failed" }, 500); }

  await logEvent(supabase, "client.password.set", {
    client_id: auth.clientId,
    props: { rotate: !!client.password_set_at },
  });

  return json({ ok: true, password_set_at: setAt }, 200);
});
