// Edge function: messages
//
// Actions:
//   send   , client → coach OR coach → client
//   read   , mark messages as read (in a thread)
//   list   , pull a thread (alternative to me-client's bulk fetch)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireClient, requireCoach, coachFromRequest } from "../_shared/auth.js";
import { pushToRecipient } from "../_shared/push_notify.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  let body: any = {};
  try { body = await req.json(); } catch {}

  // Determine identity. Try coach first, then client.
  const isCoach = !requireCoach(req);
  if (isCoach) {
    // Attribute to the coach whose passcode this is, not "first active".
    const coach = await coachFromRequest(supabase, req);
    if (!coach) return json({ error: "no_active_coach" }, 500);
    return await routeCoach(action, supabase, coach.id, coach.handle, body, req);
  }

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  return await routeClient(action, supabase, auth.clientId, body, req);
});

async function routeClient(action: string, supabase: any, clientId: string, body: any, req: Request) {
  if (action === "send") {
    const ip = clientIp(req);
    const rl = await rateLimit(supabase, [
      { key: `messages-send:client:${clientId}`, max: 30, windowSec: 600 },
      { key: `messages-send:ip:${ip}`,          max: 60, windowSec: 600 },
    ]);
    if (!rl.allowed) return tooManyRequests(rl.blockedBy);
    return await sendFromClient(supabase, clientId, body);
  }
  if (action === "read") return await markRead(supabase, { clientId }, body);
  if (action === "list") return await listThread(supabase, { clientId }, body);
  return json({ error: "unknown_action" }, 400);
}

async function routeCoach(action: string, supabase: any, coachId: string, coachHandle: string, body: any, req: Request) {
  if (action === "send") return await sendFromCoach(supabase, coachId, coachHandle, body);
  if (action === "read") return await markRead(supabase, { coachId, coachHandle }, body);
  if (action === "list") return await listThread(supabase, { coachId, coachHandle }, body);
  return json({ error: "unknown_action" }, 400);
}

async function sendFromClient(supabase: any, clientId: string, body: any) {
  if (!body.body || body.body.trim().length === 0) return json({ error: "body_required" }, 400);
  if (body.body.length > 5000) return json({ error: "body_too_long" }, 400);

  // Pick recipient coach. post-pivot: all clients (free, group) DM Jacob.
  // default to the client's coach_id (the one who onboarded them).
  const { data: client } = await supabase
    .from("clients")
    .select("coach_id, assigned_coach_id, tier")
    .eq("id", clientId)
    .single();
  if (!client) return json({ error: "client_not_found" }, 404);

  let toCoach: string | null = null;
  if (body.to_coach_id) {
    // Verify the chosen coach is active before accepting
    const { data: c } = await supabase
      .from("coaches")
      .select("id, active")
      .eq("id", body.to_coach_id)
      .maybeSingle();
    if (c?.active) toCoach = c.id;
  }
  if (!toCoach) toCoach = client.coach_id ?? null;
  if (!toCoach) return json({ error: "no_coach_assigned" }, 400);

  const { data, error } = await supabase
    .from("messages")
    .insert({
      from_client_id: clientId,
      to_coach_id: toCoach,
      body: body.body.trim(),
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);

  // Push + bell for the coach, fire-and-forget.
  (async () => {
    const { data: c } = await supabase
      .from("clients")
      .select("preferred_name, name")
      .eq("id", clientId)
      .maybeSingle();
    const who = c?.preferred_name ?? c?.name ?? "A client";
    const preview = body.body.trim().slice(0, 120);
    await supabase.from("notifications").insert({
      coach_id: toCoach,
      kind: "dm_inbound",
      title: `New DM from ${who}`,
      body: preview,
      link_path: "/messages",
    }).then(() => {}, () => {});
    await pushToRecipient(supabase, { coach_id: toCoach }, {
      title: `New DM from ${who}`,
      body: preview,
      url: "/",
      tag: "dm",
    }, "client_messages");
  })().catch(() => {});

  return json({ message: data }, 200);
}

async function sendFromCoach(supabase: any, coachId: string, coachHandle: string, body: any) {
  if (!body.body || body.body.trim().length === 0) return json({ error: "body_required" }, 400);
  if (!body.to_client_id) return json({ error: "to_client_id_required" }, 400);

  // P1-14 follow-on: demo passcode is sandboxed. A demo coach may only DM
  // clients it owns. Real coaches (Jacob/Nuno) co-run the shared cohort and
  // are unrestricted.
  if (coachHandle === "demo") {
    const { data: target } = await supabase
      .from("clients")
      .select("coach_id, assigned_coach_id")
      .eq("id", body.to_client_id)
      .maybeSingle();
    const demoOwned = !!target && (target.coach_id === coachId || target.assigned_coach_id === coachId);
    if (!demoOwned) return json({ error: "demo_cannot_message_real_clients" }, 403);
  }

  const { data, error } = await supabase
    .from("messages")
    .insert({
      from_coach_id: coachId,
      to_client_id: body.to_client_id,
      body: body.body.trim(),
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);

  // Push + in-app notification for the client, fire-and-forget.
  (async () => {
    const preview = body.body.trim().slice(0, 120);
    await supabase.from("notifications").insert({
      client_id: body.to_client_id,
      kind: "dm_inbound",
      title: "new message from your coaches",
      body: preview,
      link_path: "/messages",
    }).then(() => {}, () => {});
    await pushToRecipient(supabase, { client_id: body.to_client_id }, {
      title: "Your coaches sent you a message",
      body: preview,
      url: "/",
      tag: "dm",
    }, "messages");
  })().catch(() => {});

  return json({ message: data }, 200);
}

async function markRead(supabase: any, who: { clientId?: string; coachId?: string; coachHandle?: string }, body: any) {
  if (!body.message_ids || !Array.isArray(body.message_ids)) {
    return json({ error: "message_ids_required" }, 400);
  }
  let q = supabase.from("messages").update({ read_at: new Date().toISOString() }).in("id", body.message_ids);
  // Client path: only mark messages addressed to this client as read.
  if (who.clientId) q = q.eq("to_client_id", who.clientId);
  if (who.coachId) {
    // P1-9: real coaches (Jacob/Nuno) co-run the shared cohort, so read state
    // must not diverge per coach. Mark every coach-directed inbound message in
    // the client's thread read, not just ones addressed to self. Demo stays
    // scoped to its own inbox.
    if (who.coachHandle !== "demo") {
      q = q.not("to_coach_id", "is", null);
    } else {
      q = q.eq("to_coach_id", who.coachId);
    }
  }
  const { data, error } = await q.select();
  if (error) return json({ error: error.message }, 500);
  return json({ updated: data?.length ?? 0 }, 200);
}

async function listThread(supabase: any, who: { clientId?: string; coachId?: string; coachHandle?: string }, body: any) {
  // For client: thread with their coach (single thread).
  // For coach: thread with a specific client (body.client_id required).
  let q = supabase.from("messages")
    .select("id, body, read_at, created_at, from_client_id, from_coach_id, to_client_id, to_coach_id")
    .order("created_at", { ascending: true })
    .limit(200);

  if (who.clientId) {
    q = q.or(`from_client_id.eq.${who.clientId},to_client_id.eq.${who.clientId}`);
  } else if (who.coachId) {
    if (!body.client_id) return json({ error: "client_id_required" }, 400);
    if (who.coachHandle !== "demo") {
      // P1-9: real coaches (Jacob/Nuno) co-run the shared cohort. Scope the
      // thread by the CLIENT only so each coach sees the partner's replies too.
      q = q.or(`to_client_id.eq.${body.client_id},from_client_id.eq.${body.client_id}`);
    } else {
      // Demo stays sandboxed to its own DM history with the client.
      q = q.or(`and(from_coach_id.eq.${who.coachId},to_client_id.eq.${body.client_id}),and(from_client_id.eq.${body.client_id},to_coach_id.eq.${who.coachId})`);
    }
  }
  const { data, error } = await q;
  if (error) return json({ error: error.message }, 500);
  return json({ messages: data ?? [] }, 200);
}
