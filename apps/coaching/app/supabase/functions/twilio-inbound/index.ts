// Edge function: twilio-inbound
//
// Twilio webhook target for inbound SMS. Two jobs:
//   1. Detect STOP-family keywords and write opt_out_sms_at on the matching
//      lead/client. Reply with TwiML confirmation.
//   2. For everything else, log the inbound to sms_log and post a coach
//      notification so they can reply in their own voice.
//
// Twilio requires this endpoint be HTTPS POST with form-encoded body and
// signed via X-Twilio-Signature. We verify the signature unless
// TWILIO_AUTH_TOKEN is unset (dev mode).
//
// Returns TwiML XML, never JSON. Twilio will read <Response> and act.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

const STOP_KEYWORDS = new Set([
  "STOP", "STOPALL", "QUIT", "END", "REVOKE",
  "OPT OUT", "OPTOUT", "CANCEL", "UNSUBSCRIBE",
]);
const START_KEYWORDS = new Set(["START", "YES", "UNSTOP"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return twiml("Method not allowed", 405);

  const rawBody = await req.text();

  // ---- Verify Twilio signature ---------------------------------------------
  // R30z2 (audit P0 #4): fail-closed when TWILIO_AUTH_TOKEN is unset. The
  // previous "if (authToken)" guard meant a missing secret would silently
  // accept ANY unauthenticated POST, including spoofed inbound SMS from
  // arbitrary callers. Now: missing token = 503 (not configured). Missing
  // signature when token IS set = 401.
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  const sig = req.headers.get("x-twilio-signature");
  if (!authToken) {
    console.error("twilio_inbound_auth_token_unset");
    return twiml("Service not configured", 503);
  }
  if (!sig) return twiml("Missing signature", 401);
  const verified = await verifyTwilioSignature(req.url, rawBody, sig, authToken);
  if (!verified) return twiml("Invalid signature", 401);

  const form = new URLSearchParams(rawBody);
  const from = form.get("From") ?? "";
  const body = (form.get("Body") ?? "").trim();
  const messageSid = form.get("MessageSid") ?? null;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // ---- Find matching lead / client by phone --------------------------------
  // Phones come in E.164 from Twilio. Try exact match on both tables.
  const { data: client } = await supabase
    .from("clients")
    .select("id, coach_id, assigned_coach_id, preferred_name, name")
    .eq("phone", from)
    .maybeSingle();
  const { data: lead } = !client ? await supabase
    .from("leads")
    .select("id, assigned_coach_id, name")
    .eq("phone", from)
    .maybeSingle() : { data: null };

  // ---- Log every inbound to sms_log ----------------------------------------
  await supabase.from("sms_log").insert({
    client_id: client?.id ?? null,
    lead_id: lead?.id ?? null,
    direction: "inbound",
    phone: from,
    body,
    twilio_sid: messageSid,
    status: "received",
  });

  // Log every inbound to the unified events stream too (separate from sms_log row).
  await logEvent(supabase, "sms.inbound", {
    lead_id: lead?.id ?? null,
    client_id: client?.id ?? null,
    props: { from, has_body: !!body, twilio_sid: messageSid },
  });

  // ---- STOP keyword handling -----------------------------------------------
  const upper = body.toUpperCase();
  if (STOP_KEYWORDS.has(upper) || [...STOP_KEYWORDS].some((kw) => upper.startsWith(kw + " "))) {
    const now = new Date().toISOString();
    if (client) await supabase.from("clients").update({ opt_out_sms_at: now }).eq("id", client.id);
    if (lead)   await supabase.from("leads").update({ opt_out_sms_at: now }).eq("id", lead.id);
    await logEvent(supabase, "sms.opt_out", {
      lead_id: lead?.id ?? null,
      client_id: client?.id ?? null,
      props: { keyword: upper.split(" ")[0] },
    });
    return twiml(
      `<Response><Message>You're unsubscribed. We'll stop texting. Reply START to opt back in.</Message></Response>`
    );
  }

  // ---- START / UNSTOP: re-opt-in -------------------------------------------
  if (START_KEYWORDS.has(upper)) {
    const now = new Date().toISOString();
    if (client) await supabase.from("clients").update({ opt_in_sms_at: now, opt_out_sms_at: null }).eq("id", client.id);
    if (lead)   await supabase.from("leads").update({ opt_in_sms_at: now, opt_out_sms_at: null }).eq("id", lead.id);
    await logEvent(supabase, "sms.opt_in", {
      lead_id: lead?.id ?? null,
      client_id: client?.id ?? null,
      props: { keyword: upper },
    });
    return twiml(
      `<Response><Message>You're back in. We'll reach out when there's something for you.</Message></Response>`
    );
  }

  // ---- Real reply: route to coach in-app inbox ------------------------------
  // Prefer assigned_coach_id, fall back to coach_id, fall back to first active coach.
  let coachId: string | null = client?.assigned_coach_id ?? client?.coach_id ?? lead?.assigned_coach_id ?? null;
  if (!coachId) {
    const { data: anyCoach } = await supabase.from("coaches").select("id").eq("active", true).order("created_at").limit(1).maybeSingle();
    coachId = anyCoach?.id ?? null;
  }

  if (coachId && client?.id) {
    // Mirror to messages table so the coach sees it in their Messages tab
    await supabase.from("messages").insert({
      from_client_id: client.id,
      to_coach_id: coachId,
      body: `[via SMS] ${body}`,
    });
  } else if (coachId && lead?.id) {
    // Log a lead_event so the coach sees the inbound when they open the lead
    await supabase.from("lead_events").insert({
      lead_id: lead.id,
      kind: "contacted",
      meta: { direction: "inbound", channel: "sms", body, from_coach_id: coachId, twilio_sid: messageSid },
    });
  }

  // No auto-reply for real conversations. The coach handles it.
  return twiml(`<Response></Response>`);
});

function twiml(xmlOrError: string, status = 200): Response {
  // If it's a status>=400, wrap the message as plain text
  if (status >= 400) {
    return new Response(xmlOrError, { status, headers: { ...CORS, "Content-Type": "text/plain" } });
  }
  return new Response(xmlOrError, { status, headers: { ...CORS, "Content-Type": "text/xml" } });
}

// ----------------------------------------------------------------------------
// Twilio signature verification.
// Twilio signs: HMAC-SHA1(authToken, fullUrl + concat(sorted params + values))
// ----------------------------------------------------------------------------
async function verifyTwilioSignature(url: string, body: string, sig: string, authToken: string): Promise<boolean> {
  const params = new URLSearchParams(body);
  const sortedKeys = [...params.keys()].sort();
  const concat = sortedKeys.map((k) => k + (params.get(k) ?? "")).join("");
  const data = url + concat;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
  );
  const sigBytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const computed = btoa(String.fromCharCode(...new Uint8Array(sigBytes)));
  return computed === sig;
}
