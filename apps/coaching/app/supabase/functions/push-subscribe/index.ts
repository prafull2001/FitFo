// Edge function: push-subscribe
//
// Stores web push subscriptions per client (or lead, pre-conversion, or
// coach for coach-side push). Called from the SPA after PushManager.subscribe()
// resolves.
//
// Actions (?action=):
//   subscribe      , store a fresh subscription
//   unsubscribe    , mark a subscription as removed (or delete)
//   resync         , used by sw.js pushsubscriptionchange handler
//
// Auth:
//   - Client token (X-Client-Token) for client subscriptions
//   - Coach passcode (X-Coach-Passcode) for coach subscriptions  (R4 close)
//   - Public for lead subscriptions (rate-limited; ?lead_id= required)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireClient, requireCoach, coachFromRequest } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "subscribe";
  let body: any = {};
  try { body = await req.json(); } catch {}

  // Try client auth first, then coach passcode, then fall back to lead-id mode
  const auth = await requireClient(req).catch(() => ({ ok: false }));
  const clientId = (auth as any).ok ? (auth as any).clientId : null;

  // R4 P0 close: coach push fan-out queries push_subscriptions by coach_id,
  // but nothing ever populated that column. Accept X-Coach-Passcode here so
  // the coach SPA can register and the fan-out actually has rows to send to.
  let coachId: string | null = null;
  if (!clientId) {
    const coachErr = requireCoach(req);
    if (!coachErr) {
      const coach = await coachFromRequest(supabase, req);
      coachId = coach?.id ?? null;
    }
  }

  const leadId = body.lead_id ?? url.searchParams.get("lead_id") ?? null;

  if (!clientId && !coachId && !leadId) return json({ error: "client_token_or_coach_passcode_or_lead_id_required" }, 401);

  if (leadId && !clientId && !coachId) {
    const ip = clientIp(req);
    const rl = await rateLimit(supabase, [
      { key: `push-sub:lead:${leadId}`, max: 10, windowSec: 600 },
      { key: `push-sub:ip:${ip}`, max: 50, windowSec: 600 },
    ]);
    if (!rl.allowed) return tooManyRequests(rl.blockedBy);
  }

  if (action === "unsubscribe") return await unsubscribe(supabase, clientId, coachId, leadId, body);
  if (action === "resync")      return await resync(supabase, clientId, coachId, leadId, body);
  return await subscribe(supabase, clientId, coachId, leadId, body, req);
});

async function subscribe(supabase: any, clientId: string | null, coachId: string | null, leadId: string | null, body: any, req: Request) {
  const sub = body.subscription ?? body;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    return json({ error: "invalid_subscription" }, 400);
  }
  const userAgent = req.headers.get("user-agent") ?? null;
  const platform = inferPlatform(userAgent);

  const row: any = {
    endpoint: sub.endpoint,
    p256dh: sub.keys.p256dh,
    auth: sub.keys.auth,
    user_agent: userAgent,
    platform,
    last_seen_at: new Date().toISOString(),
    failed_at: null,
    failure_reason: null,
  };
  if (clientId) row.client_id = clientId;
  if (coachId)  row.coach_id  = coachId;
  if (leadId)   row.lead_id   = leadId;

  // Upsert by the strongest identifier we have. Coach upserts on
  // (coach_id, endpoint), requires the partial unique index from migration
  // 20260604070000 OR a deduplicate-on-write retry if the index isn't there.
  const onConflict = clientId ? "client_id,endpoint" : coachId ? "coach_id,endpoint" : "lead_id,endpoint";
  let { data, error } = await supabase
    .from("push_subscriptions")
    .upsert(row, { onConflict })
    .select("id")
    .single();
  // Tolerant retry: if the conflict target doesn't have a unique index yet
  // (coach_id case on a fresh deploy before the index migrates), fall back
  // to a delete-then-insert so the SPA gets a successful response either way.
  if (error && coachId) {
    await supabase.from("push_subscriptions").delete().eq("coach_id", coachId).eq("endpoint", sub.endpoint);
    const r2 = await supabase.from("push_subscriptions").insert(row).select("id").single();
    data = r2.data; error = r2.error;
  }
  if (error) return json({ error: error.message }, 500);

  // Record opt-in timestamp (coach side: no opt_in_push_at column, skip)
  if (clientId) {
    await supabase.from("clients").update({ opt_in_push_at: new Date().toISOString() }).eq("id", clientId);
  } else if (leadId) {
    await supabase.from("leads").update({ opt_in_push_at: new Date().toISOString() }).eq("id", leadId);
  }

  return json({ ok: true, subscription_id: data.id }, 200);
}

async function unsubscribe(supabase: any, clientId: string | null, coachId: string | null, leadId: string | null, body: any) {
  if (!body.endpoint) return json({ error: "endpoint_required" }, 400);
  let q = supabase.from("push_subscriptions").delete().eq("endpoint", body.endpoint);
  if (clientId) q = q.eq("client_id", clientId);
  if (coachId)  q = q.eq("coach_id", coachId);
  if (leadId)   q = q.eq("lead_id", leadId);
  await q;

  if (clientId) {
    await supabase.from("clients").update({ opt_out_push_at: new Date().toISOString() }).eq("id", clientId);
  } else if (leadId) {
    await supabase.from("leads").update({ opt_out_push_at: new Date().toISOString() }).eq("id", leadId);
  }
  return json({ ok: true }, 200);
}

async function resync(supabase: any, clientId: string | null, coachId: string | null, leadId: string | null, body: any) {
  if (body.old_endpoint) {
    let q = supabase.from("push_subscriptions").delete().eq("endpoint", body.old_endpoint);
    if (clientId) q = q.eq("client_id", clientId);
    if (coachId)  q = q.eq("coach_id", coachId);
    if (leadId)   q = q.eq("lead_id", leadId);
    await q;
  }
  return await subscribe(supabase, clientId, coachId, leadId, body, new Request("https://dummy/"));
}

function inferPlatform(ua: string | null): string {
  if (!ua) return "web";
  if (/iPhone|iPad|iPod/.test(ua)) return "ios_pwa";
  if (/Android/.test(ua)) return "android";
  return "web";
}
