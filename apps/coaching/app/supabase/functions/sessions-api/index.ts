// edge function: sessions-api
//
// actions:
//   create    , coach creates a group session
//   update    , coach updates (reschedule, set join_url, set recording_url, cancel)
//   rsvp      , client rsvps to a session
//   mark-attendance, coach marks attended after the session

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient, requireCoach, coachFromRequest } from "../_shared/auth.js";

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

  if (["create","update","mark-attendance"].includes(action)) {
    const ce = requireCoach(req);
    if (ce) return ce;
    const coach = await coachFromRequest(supabase, req);
    if (!coach) return json({ error: "no_active_coach" }, 500);
    if (action === "create") return await create(supabase, coach.id, body);
    if (action === "update") return await update(supabase, coach.id, body, coach.handle);
    if (action === "mark-attendance") return await markAttendance(supabase, coach.id, body);
  }

  if (action === "rsvp") {
    const auth = await requireClient(req);
    if (!auth.ok) return auth.response;
    return await rsvp(supabase, auth.clientId, body);
  }

  return json({ error: "unknown_action", action }, 400);
});

async function create(supabase: any, coachId: string, body: any) {
  if (!body.scheduled_for) return json({ error: "scheduled_for_required" }, 400);
  if (body.type !== "group") return json({ error: "invalid_type", got: body.type, expected: "group" }, 400);
  const { data, error } = await supabase
    .from("sessions")
    .insert({
      coach_id: coachId,
      client_id: body.client_id ?? null,
      type: body.type,
      title: body.title ?? null,
      description: body.description ?? null,
      scheduled_for: body.scheduled_for,
      duration_min: body.duration_min ?? 60,
      join_url: body.join_url ?? null,
    })
    .select()
    .single();
  if (error) {
    console.error("session_create_failed", error?.message ?? error);
    return json({ error: "session_save_failed" }, 500);
  }
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "session_create", target_id: data.id });
  return json({ session: data }, 200);
}

async function update(supabase: any, coachId: string, body: any, coachHandle?: string) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const updates: any = {};
  for (const k of ["title","description","scheduled_for","duration_min","join_url","recording_url","recording_notes","cancelled"]) {
    if (k in body) updates[k] = body[k];
  }
  // Group calls are shared-cohort resources: any real coach (Jacob, Nuno) can
  // post the join link, upload the recording, or cancel. Demo stays scoped.
  let uq = supabase.from("sessions").update(updates).eq("id", body.id);
  if (coachHandle === "demo") uq = uq.eq("coach_id", coachId);
  const { data, error } = await uq.select().single();
  if (error) {
    console.error("session_update_failed", error?.message ?? error);
    return json({ error: "session_save_failed" }, 500);
  }
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "session_update", target_id: body.id, metadata: updates });
  return json({ session: data }, 200);
}

async function rsvp(supabase: any, clientId: string, body: any) {
  if (!body.session_id || !["yes","no","maybe"].includes(body.rsvp)) {
    return json({ error: "session_id_and_rsvp_required" }, 400);
  }
  // verify the session exists, group only post-pivot
  const { data: session } = await supabase
    .from("sessions")
    .select("id, type, client_id, coach_id")
    .eq("id", body.session_id)
    .maybeSingle();
  if (!session) return json({ error: "session_not_found" }, 404);
  const { data, error } = await supabase
    .from("session_attendees")
    .upsert({
      session_id: body.session_id,
      client_id: clientId,
      rsvp: body.rsvp,
      responded_at: new Date().toISOString(),
    }, { onConflict: "session_id,client_id" })
    .select()
    .single();
  if (error) {
    console.error("session_rsvp_failed", error?.message ?? error);
    return json({ error: "rsvp_failed" }, 500);
  }
  return json({ attendee: data }, 200);
}

async function markAttendance(supabase: any, coachId: string, body: any) {
  if (!body.session_id || !Array.isArray(body.attendees)) {
    return json({ error: "session_id_and_attendees_required" }, 400);
  }
  const results = [];
  for (const a of body.attendees) {
    const { data, error } = await supabase
      .from("session_attendees")
      .upsert({
        session_id: body.session_id,
        client_id: a.client_id,
        attended: !!a.attended,
      }, { onConflict: "session_id,client_id" })
      .select()
      .single();
    if (error) console.error("session_attendance_upsert_failed", error?.message ?? error);
    results.push({ client_id: a.client_id, ok: !error, error: error ? "attendance_save_failed" : undefined });
  }
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "session_attendance", target_id: body.session_id });
  return json({ results }, 200);
}
