// Edge function: client-request-reset
//
// Public endpoint. A member enters their email and we send them a password
// reset link: a one-tap magic link (?ct=<token>&reset=1) that signs them in
// and drops them on the "set a new password" screen.
//
// Body: { email }
// Always returns { ok: true } so the endpoint can't be used to enumerate which
// emails have accounts. Rate-limited per IP + per email.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { mintClientToken } from "../_shared/auth.js";

// Public account endpoint: gate on Origin like free-signup + redeem-promo-code
// so it can't be hit cross-origin for reset-email spam. Must include the live
// domain or real resets 403.
const ALLOWED_ORIGINS = new Set([
  "https://jncoaching.net",
  "https://www.jncoaching.net",
  "https://dist-phi-two-24.vercel.app",
  "https://multi-tier-demo.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8080",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const origin = req.headers.get("origin");
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return json({ error: "origin_not_allowed" }, 403);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch {}
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `reset:ip:${ip}`, max: 15, windowSec: 600 },
    { key: `reset:email:${email}`, max: 5, windowSec: 600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Bad email shape: still return ok (no enumeration), just do nothing.
  if (!/^\S+@\S+\.\S+$/.test(email)) return json({ ok: true }, 200);

  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, email")
    .ilike("email", email)
    .eq("status", "active")
    .maybeSingle();

  if (client) {
    try {
      // Stamp the reset window so client-set-password will let them set a NEW
      // password without the old one (that's the whole point of "forgot it").
      await supabase.from("clients").update({ password_reset_at: new Date().toISOString() }).eq("id", client.id);
      const token = await mintClientToken(client.id);
      const base = Deno.env.get("APP_PUBLIC_URL") ?? "https://jncoaching.net";
      const url = `${base}/?ct=${encodeURIComponent(token)}&reset=1`;
      const first = client.preferred_name || client.name || "there";
      const apiKey = Deno.env.get("RESEND_API_KEY");
      const from = Deno.env.get("RESEND_FROM") ?? "JN Coaching <team@send.jncoaching.net>";
      if (apiKey) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from,
            to: [client.email],
            reply_to: Deno.env.get("SUPPORT_EMAIL") ?? "support@jncoaching.net",
            subject: "Reset your JN Coaching password",
            text: `Hi ${first},\n\nTap the link below to set a new password. It signs you in and takes you straight to the reset screen.\n\n${url}\n\nThe link is good for one use. If you didn't ask to reset your password, you can ignore this email.\n\nJN Coaching`,
          }),
        });
      } else {
        console.log("reset.logged_only", { to: client.email, url });
      }
    } catch (e) {
      console.error("reset_request_failed", e);
    }
  }

  return json({ ok: true }, 200);
});
