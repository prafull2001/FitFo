// Edge function: leads
//
// Coach-only actions to manage the leads pipeline.
//
// Actions (?action=):
//   advance    { lead_id, status, outcome_notes? }   , move through Kanban
//   note       { lead_id, notes }                    , append coach notes
//   claim      { lead_id }                           , assign to self
//   reassign   { lead_id, coach_id }                 , give to other coach
//   approve_program     { generation_id }             , approve pending program
//   reject_program      { generation_id, reason? }    , reject pending program
//
// Auth: coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoachDb, coachFromRequest } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const VALID_STATUSES = ["new","contacted","qualified","booked","closed_won","closed_lost","cold"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // supabase must exist before the gate: requireCoachDb is async and needs it
  // to check the DB-backed per-coach passcode fallback.
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const ce = await requireCoachDb(supabase, req);
  if (ce) return ce;

  // Resolve the ACTUAL acting coach (Jacob or Nuno) from the passcode so every
  // write attributes to the person who pressed the button, not always Jacob.
  const coach = await coachFromRequest(supabase, req);
  if (!coach) return json({ error: "no_active_coach" }, 500);

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  let body: any = {};
  try { body = await req.json(); } catch {}

  switch (action) {
    case "advance":          return await advance(supabase, coach.id, body);
    case "note":             return await addNote(supabase, coach.id, body);
    case "claim":            return await claim(supabase, coach.id, body);
    case "reassign":         return await reassign(supabase, coach.id, body);
    case "approve_program":  return await approveProgram(supabase, coach.id, body);
    case "reject_program":   return await rejectProgram(supabase, coach.id, body);
    case "convert":          return await convertLead(supabase, coach.id, body);
    case "log_outreach":     return await logOutreach(supabase, coach.id, body);
    case "mark_outreach":    return await markOutreach(supabase, coach.id, body);
    default:                 return json({ error: "unknown_action", action }, 400);
  }
});

async function markOutreach(supabase: any, coachId: string, body: any) {
  if (!body.outreach_id) return json({ error: "outreach_id_required" }, 400);
  if (!["replied","booked","no_response","closed_lost"].includes(body.outcome)) {
    return json({ error: "invalid_outcome" }, 400);
  }
  const { error } = await supabase.from("outreach_log").update({
    outcome: body.outcome,
    outcome_at: new Date().toISOString(),
    notes: body.notes ?? undefined,
  }).eq("id", body.outreach_id);
  if (error) return json({ error: error.message }, 500);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: `outreach_${body.outcome}`, target_id: body.outreach_id,
  });
  return json({ ok: true }, 200);
}

async function logOutreach(supabase: any, coachId: string, body: any) {
  if (!body.client_id && !body.lead_id) return json({ error: "client_id_or_lead_id_required" }, 400);
  const validChannels = ['instagram_dm','tiktok_dm','twitter_dm','in_app_dm','email','sms','call','other'];
  if (!validChannels.includes(body.channel)) return json({ error: "invalid_channel" }, 400);

  const { data, error } = await supabase.from("outreach_log").insert({
    coach_id: coachId,
    client_id: body.client_id ?? null,
    lead_id: body.lead_id ?? null,
    channel: body.channel,
    template_slug: body.template_slug ?? null,
    message_body: body.message_body ?? null,
    reason: body.reason ?? null,
    outcome: 'sent',
    notes: body.notes ?? null,
  }).select("id").single();
  if (error) return json({ error: error.message }, 500);

  // Bump last_contacted_at on the lead so it drops out of cold_lead queue
  if (body.lead_id) {
    await supabase.from("leads").update({ last_contacted_at: new Date().toISOString() }).eq("id", body.lead_id);
    await supabase.from("lead_events").insert({
      lead_id: body.lead_id, kind: 'contacted',
      meta: { channel: body.channel, template_slug: body.template_slug, by_coach: coachId },
    });
  }

  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: `outreach_${body.channel}`, target_id: body.client_id ?? body.lead_id,
    metadata: { reason: body.reason, template_slug: body.template_slug },
  });
  await logEvent(supabase, "outreach.sent", {
    lead_id: body.lead_id ?? null,
    client_id: body.client_id ?? null,
    coach_id: coachId,
    props: {
      channel: body.channel,
      template_slug: body.template_slug ?? null,
      reason: body.reason ?? null,
    },
  });

  return json({ ok: true, outreach_id: data.id }, 200);
}

async function convertLead(supabase: any, coachId: string, body: any) {
  if (!body.lead_id) return json({ error: "lead_id_required" }, 400);
  // Post-pivot: only group tier supported. Reject anything else with tier_not_supported.
  if (body.tier && body.tier !== "group") {
    return json({ error: "tier_not_supported", error_code: "tier_not_supported" }, 400);
  }
  if (body.tier !== "group") return json({ error: "tier_required" }, 400);

  const { data: lead } = await supabase.from("leads").select("*").eq("id", body.lead_id).maybeSingle();
  if (!lead) return json({ error: "lead_not_found" }, 404);
  if (!lead.email) return json({ error: "lead_has_no_email" }, 400);

  // Jacob and Nuno jointly handle all Group Training via server-side coach IDs, so no per-client assignment here.
  const assignedCoachId = null;

  // Find existing client by email, else create
  const { data: existing } = await supabase
    .from("clients")
    .select("id")
    .eq("email", lead.email.toLowerCase())
    .maybeSingle();

  // Post-pivot: force tier='group' regardless of request body.
  const enforcedTier = "group";

  let clientId: string;
  if (existing) {
    clientId = existing.id;
    await supabase.from("clients").update({
      tier: enforcedTier,
      assigned_coach_id: assignedCoachId,
      tier_started_at: new Date().toISOString(),
      status: "active",
    }).eq("id", clientId);
  } else {
    const { data: ins, error } = await supabase.from("clients").insert({
      email: lead.email.toLowerCase(),
      name: lead.name,
      phone: lead.phone,
      coach_id: coachId,
      assigned_coach_id: assignedCoachId,
      tier: enforcedTier,
      tier_started_at: new Date().toISOString(),
      status: "active",
      source: lead.source ?? "manual_convert",
    }).select("id").single();
    if (error) return json({ error: error.message }, 500);
    clientId = ins.id;
  }

  // Mark lead won + link
  await supabase.from("leads").update({
    status: "closed_won",
    converted_client_id: clientId,
    tier_interest: enforcedTier,
  }).eq("id", body.lead_id);

  await supabase.from("lead_events").insert({
    lead_id: body.lead_id,
    kind: "purchased",
    meta: {
      method: body.method ?? "manual",
      tier: enforcedTier,
      assigned_coach_id: assignedCoachId,
      client_id: clientId,
      coach_id: coachId,
    },
  });

  // Kick onboarding automation, group only post-pivot.
  const slug = "group-onboarding";
  const { data: auto } = await supabase
    .from("automations")
    .select("id, steps, is_active")
    .eq("slug", slug)
    .maybeSingle();
  if (auto?.is_active && Array.isArray(auto.steps)) {
    const rows = auto.steps.map((s: any, i: number) => ({
      automation_id: auto.id,
      client_id: clientId,
      step_index: i,
      scheduled_for: new Date(Date.now() + (s.delay_h ?? 0) * 3600_000).toISOString(),
      channel: s.channel,
      status: "pending" as const,
      meta: { template_slug: s.template_slug },
    }));
    if (rows.length > 0) await supabase.from("automation_runs").insert(rows);
  }

  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "lead_convert", target_id: body.lead_id,
    metadata: { tier: enforcedTier, client_id: clientId, method: body.method },
  });
  await logEvent(supabase, "lead.converted", {
    lead_id: body.lead_id,
    client_id: clientId,
    coach_id: coachId,
    props: { tier: enforcedTier, method: body.method ?? "manual", assigned_coach_id: assignedCoachId },
  });

  return json({ ok: true, client_id: clientId, tier: enforcedTier }, 200);
}

async function advance(supabase: any, coachId: string, body: any) {
  if (!body.lead_id || !VALID_STATUSES.includes(body.status)) return json({ error: "lead_id_and_valid_status_required" }, 400);
  const { data, error } = await supabase
    .from("leads")
    .update({
      status: body.status,
      last_contacted_at: ["contacted","qualified","booked"].includes(body.status) ? new Date().toISOString() : undefined,
    })
    .eq("id", body.lead_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);

  await supabase.from("lead_events").insert({
    lead_id: body.lead_id,
    kind: body.status,
    meta: { coach_id: coachId, manual: true, outcome_notes: body.outcome_notes ?? null },
  });
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: `lead_${body.status}`, target_id: body.lead_id,
    metadata: { outcome_notes: body.outcome_notes ?? null },
  });
  await logEvent(supabase, "lead.advanced", {
    lead_id: body.lead_id,
    coach_id: coachId,
    props: { status: body.status, manual: true },
  });

  // Closed-lost win-back: fire 30/60/90 day touches automatically
  if (body.status === "closed_lost") {
    const { data: auto } = await supabase
      .from("automations")
      .select("id, steps, is_active")
      .eq("slug", "closed_lost_winback")
      .maybeSingle();
    if (auto?.is_active) {
      const steps = (auto.steps ?? []) as Array<{ delay_h: number; channel: string; template_slug: string }>;
      const now = Date.now();
      const rows = steps.map((s, i) => ({
        automation_id: auto.id,
        lead_id: body.lead_id,
        step_index: i,
        scheduled_for: new Date(now + (s.delay_h ?? 0) * 3600_000).toISOString(),
        channel: s.channel,
        status: "pending" as const,
        meta: { template_slug: s.template_slug, reason: "closed_lost_winback" },
      }));
      if (rows.length > 0) await supabase.from("automation_runs").insert(rows);
    }
  }

  return json({ lead: data }, 200);
}

async function addNote(supabase: any, coachId: string, body: any) {
  if (!body.lead_id || !body.notes) return json({ error: "lead_id_and_notes_required" }, 400);
  const { data, error } = await supabase
    .from("leads")
    .update({ notes: body.notes })
    .eq("id", body.lead_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "lead_note", target_id: body.lead_id,
  });
  return json({ lead: data }, 200);
}

async function claim(supabase: any, coachId: string, body: any) {
  if (!body.lead_id) return json({ error: "lead_id_required" }, 400);
  const { data, error } = await supabase
    .from("leads")
    .update({ assigned_coach_id: coachId })
    .eq("id", body.lead_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "lead_claim", target_id: body.lead_id });
  return json({ lead: data }, 200);
}

async function reassign(supabase: any, coachId: string, body: any) {
  if (!body.lead_id || !body.coach_id) return json({ error: "lead_id_and_coach_id_required" }, 400);
  const { data, error } = await supabase
    .from("leads")
    .update({ assigned_coach_id: body.coach_id })
    .eq("id", body.lead_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "lead_reassign", target_id: body.lead_id, metadata: { to: body.coach_id } });
  return json({ lead: data }, 200);
}

async function approveProgram(supabase: any, coachId: string, body: any) {
  if (!body.generation_id) return json({ error: "generation_id_required" }, 400);
  const { data: gen } = await supabase.from("program_generations").select("*").eq("id", body.generation_id).maybeSingle();
  if (!gen) return json({ error: "generation_not_found" }, 404);
  if (gen.status !== "pending_review") return json({ error: "already_decided", status: gen.status }, 409);

  // Update generation
  await supabase.from("program_generations").update({
    status: "applied",
    applied_at: new Date().toISOString(),
    applied_by_coach_id: coachId,
  }).eq("id", body.generation_id);

  // Apply to programs + bind to client's active cycle.
  // 2026-06-05 bugfix: include client_id (was missing → orphaned every
  // approved program) AND find-or-create a cycle if gen has no cycle_id.
  // Without these, me-client never finds the program (it looks via
  // cycle.program_id) and the client sees "pending" forever.
  const programPayload = gen.output_program ?? {};
  const { data: client } = await supabase.from("clients").select("coach_id").eq("id", gen.client_id).maybeSingle();
  const todayIso = new Date().toISOString().slice(0, 10);
  // Enforce the single-active-program invariant: archive any currently-active
  // program for this client before activating the approved one (matches
  // admin/decideClientProgram). Without this, each approval stacks another
  // status="active" row.
  await supabase.from("programs").update({ status: "archived" })
    .eq("client_id", gen.client_id).eq("is_template", false).eq("status", "active");
  const { data: prog, error: progErr } = await supabase.from("programs").insert({
    client_id: gen.client_id,
    coach_id: client?.coach_id ?? coachId,
    name: programPayload.name ?? "Updated program",
    sessions_per_week: programPayload.sessions_per_week ?? 4,
    time_per_session: programPayload.time_per_session ?? 60,
    nutrition_approach: programPayload.nutrition_approach ?? null,
    non_negotiables: programPayload.non_negotiables ?? [],
    weeks: programPayload.weeks ?? [],
    status: "active",
    assigned_at: new Date().toISOString(),
    start_date: todayIso,
  }).select("id").single();
  if (progErr) console.error("leads_approve_program_insert_failed", progErr.message);

  if (prog) {
    let cycleId = gen.cycle_id;
    if (!cycleId) {
      const { data: activeCycle } = await supabase
        .from("client_cycles")
        .select("id")
        .eq("client_id", gen.client_id)
        .lte("start_date", todayIso)
        .gte("end_date", todayIso)
        .order("cycle_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      cycleId = activeCycle?.id;
    }
    if (cycleId) {
      await supabase.from("client_cycles").update({ program_id: prog.id }).eq("id", cycleId);
    } else {
      // No active cycle, mint one at today + 28 days.
      const endIso = new Date(Date.now() + 28 * 86400_000).toISOString().slice(0, 10);
      const { data: lastCycle } = await supabase
        .from("client_cycles")
        .select("cycle_number")
        .eq("client_id", gen.client_id)
        .order("cycle_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      const nextCycleNum = (lastCycle?.cycle_number ?? 0) + 1;
      const programmedWorkouts = (programPayload.weeks ?? []).reduce(
        (n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0);
      const { error: cycErr } = await supabase
        .from("client_cycles")
        .insert({
          client_id: gen.client_id,
          cycle_number: nextCycleNum,
          start_date: todayIso,
          end_date: endIso,
          programmed_workouts: programmedWorkouts,
          program_id: prog.id,
        });
      if (cycErr) console.error("leads_approve_cycle_create_failed", cycErr.message);
    }
  }

  // Notify client in coach voice, NO AI mention
  await supabase.from("notifications").insert({
    client_id: gen.client_id,
    kind: "program_updated",
    title: "Jacob and Nuno updated your week",
    body: gen.coach_summary ?? "we adjusted your program based on last week. take a look.",
  });

  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "program_approve", target_id: body.generation_id });
  return json({ ok: true, program_id: prog?.id ?? null }, 200);
}

async function rejectProgram(supabase: any, coachId: string, body: any) {
  if (!body.generation_id) return json({ error: "generation_id_required" }, 400);
  await supabase.from("program_generations").update({
    status: "rejected",
    rationale_internal: body.reason ?? null,
  }).eq("id", body.generation_id);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "program_reject", target_id: body.generation_id });
  return json({ ok: true }, 200);
}
