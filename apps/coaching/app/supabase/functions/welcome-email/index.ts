// Edge function: welcome-email
//
// Sends a polished "Welcome + tap to install" email after signup.
// Subject: "Welcome to Jacob and Nuno"
// Body: explains what they get + a single big button that opens the
//   /install landing page with a pre-minted ?ct=<token> so they're
//   already signed in when the PWA loads from the home screen.
//
// Called from:
//   - free-signup (paid_intent or not)
//   - fake-checkout (after the test account lands)
//
// SECURITY:
//   - Only invokes Resend when RESEND_API_KEY is set; otherwise log-only
//     so the call chain doesn't break in dev.
//   - Service-role bearer required.
//   - Rate limit: 5 emails / 10 min per client_id (prevents spam loops).
//
// Body: { client_id, kind?: 'welcome' | 'resend_install' }
// Returns: { ok: true, mode: 'sent' | 'logged_only', message_id? }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit } from "../_shared/security.js";
import { mintClientToken } from "../_shared/auth.js";

const APP_BASE_URL = Deno.env.get("APP_BASE_URL") || "https://dist-phi-two-24.vercel.app";

// The client's onboarding mail goes out under THEIR coach's own sender so a
// licensee's clients never see another coach's domain. Falls back to the env
// default, then a neutral brand, only when the coach has no from_email.
function senderFor(coachFromEmail: string | null | undefined, brand: string): string {
  if (typeof coachFromEmail === "string" && coachFromEmail.includes("@")) return coachFromEmail;
  return Deno.env.get("RESEND_FROM") ?? `${brand} <hello@coachlab.app>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = req.headers.get("authorization") === `Bearer ${serviceRoleKey}`;
  if (!isService) return json({ error: "unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}
  const clientId = body.client_id;
  if (!clientId) return json({ error: "client_id_required" }, 400);

  const rl = await rateLimit(supabase, [
    { key: `welcome-email:client:${clientId}`, max: 5, windowSec: 600 },
  ]);
  if (!rl.allowed) return json({ error: "rate_limited" }, 429);

  // Load client (and their coach so we know who to sign the email from)
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, email, tier, coach_id, coaches(brand_name, name, from_email)")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  if (!client.email) return json({ error: "no_email_on_record" }, 400);

  const token = await mintClientToken(clientId);
  const installUrl = `${APP_BASE_URL}/?route=install&ct=${encodeURIComponent(token)}`;

  const firstName = (client.preferred_name || client.name || "").split(" ")[0] || "there";
  const brand = (client.coaches as any)?.brand_name || (client.coaches as any)?.name || "Jacob and Nuno";
  const tierLabel = labelForTier(client.tier);

  const subject = `Welcome to ${brand}`;
  const html = renderHTML({ firstName, brand, tierLabel, installUrl });
  const text = renderText({ firstName, brand, tierLabel, installUrl });

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    console.log("welcome-email.logged_only", { to: client.email, subject, installUrl });
    return json({ ok: true, mode: "logged_only", install_url: installUrl });
  }

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: senderFor((client.coaches as any)?.from_email, brand),
      to: [client.email],
      reply_to: Deno.env.get("SUPPORT_EMAIL") ?? "support@jncoaching.net",
      subject,
      html,
      text,
    }),
  });
  if (!r.ok) {
    const detail = await r.text();
    console.warn("welcome-email.resend_failed", r.status, detail.slice(0, 200));
    return json({ ok: false, error: `resend_${r.status}` }, 502);
  }
  const result = await r.json().catch(() => ({}));

  // Audit
  await supabase.from("client_events").insert({
    client_id: clientId,
    kind: "welcome_email_sent",
    payload: { tier: client.tier, message_id: result.id || null },
  }).then(() => {}, () => {});

  return json({ ok: true, mode: "sent", message_id: result.id || null });
});

function labelForTier(tier: string): string {
  const m: Record<string, string> = {
    free: "Free Community",
    app: "App",
    app_calls: "App + Calls",
    solo: "Solo Training",
    solo_calls: "Solo + Calls",
    group: "Group Training",
  };
  return m[tier] || tier;
}

function renderText({ firstName, brand, tierLabel, installUrl }: { firstName: string; brand: string; tierLabel: string; installUrl: string }) {
  return `Hey ${firstName},

Welcome to ${brand}. You are in at ${tierLabel}.

Tap here to install and sign in (it is a one-tap install on your phone):
${installUrl}

What happens next:
1. Tap the link on your phone
2. Follow the 3-step "add to home screen" prompt
3. Open ${brand} from your home screen. You are already signed in.

Questions? Reply to this email.

${brand}
`;
}

function renderHTML({ firstName, brand, tierLabel, installUrl }: { firstName: string; brand: string; tierLabel: string; installUrl: string }) {
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e2e8f0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#1e293b;border-radius:16px;padding:32px;border:1px solid #334155">
      <tr><td>
        <h1 style="margin:0 0 8px 0;font-size:24px;font-weight:700;color:#fbbf24;line-height:1.2">Welcome to ${brand}</h1>
        <p style="margin:0 0 24px 0;font-size:14px;color:#94a3b8">You are in at ${tierLabel}</p>
        <p style="margin:0 0 24px 0;font-size:16px;line-height:1.5">Hey ${firstName},</p>
        <p style="margin:0 0 24px 0;font-size:16px;line-height:1.5">One tap below opens the app, walks you through pinning it to your home screen, and signs you in. No password to remember.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 24px auto">
          <tr><td bgcolor="#f59e0b" style="border-radius:12px">
            <a href="${installUrl}" style="display:inline-block;padding:18px 36px;font-size:17px;font-weight:700;color:#0f172a;text-decoration:none;border-radius:12px">Install + sign in</a>
          </td></tr>
        </table>
        <p style="margin:0 0 8px 0;font-size:14px;color:#94a3b8">What happens next:</p>
        <ol style="margin:0 0 24px 0;padding-left:20px;font-size:14px;line-height:1.7;color:#cbd5e1">
          <li>Tap the button on your phone</li>
          <li>Follow the 3-step "add to home screen" prompt</li>
          <li>Open ${brand} from your home screen. You are already signed in.</li>
        </ol>
        <p style="margin:24px 0 0 0;padding-top:24px;border-top:1px solid #334155;font-size:13px;color:#64748b;line-height:1.5">Questions? Reply to this email. We read every one.</p>
        <p style="margin:8px 0 0 0;font-size:13px;color:#64748b">${brand}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}
