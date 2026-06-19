// Edge function: client-login
//
// Public endpoint. Verifies a client's email + password, returns a signed
// client token (the same HMAC token the SPA uses for every me/log call).
//
// Body: { email, password }
// Returns: { token, client: { id, name, preferred_name, tier } }
//
// Rate-limited per IP + per email to slow brute force. Stronger lockout TODO
// once Friday lands and real clients start using this.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { verifyPassword } from "../_shared/password.js";
import { mintClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch {}
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return json({ error: "email_and_password_required" }, 400);
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return json({ error: "invalid_email" }, 400);
  }

  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `login:ip:${ip}`, max: 30, windowSec: 600 },
    { key: `login:email:${email}`, max: 10, windowSec: 600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Lookup by case-insensitive email AND active status (no logging in to a
  // churned/deleted client row).
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, tier, status, password_hash, password_set_at")
    .ilike("email", email)
    .eq("status", "active")
    .maybeSingle();

  // Always do the password compare path even on no-match to keep timing flat
  // (compare against a dummy hash so attackers can't enumerate emails by
  // response latency).
  const storedHash = client?.password_hash
    ?? "pbkdf2:210000:00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";
  const ok = await verifyPassword(password, storedHash);

  if (!client || !ok || !client.password_hash) {
    // Don't differentiate the error, same response whether email is unknown
    // or password is wrong. Slower path for the unknown-email case is fine.
    await logEvent(supabase, "client.login.failed", {
      props: { email_hint: email.slice(0, 3) + "***", reason: !client ? "no_match" : "wrong_password" },
    });
    return json({ error: "invalid_credentials" }, 401);
  }

  const token = await mintClientToken(client.id);
  await logEvent(supabase, "client.login.ok", {
    client_id: client.id,
    props: { method: "password" },
  });

  return json({
    token,
    client: {
      id: client.id,
      name: client.name,
      preferred_name: client.preferred_name,
      tier: client.tier,
    },
  }, 200);
});
