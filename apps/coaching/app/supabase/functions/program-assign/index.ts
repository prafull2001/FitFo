// Edge function: program-assign
//
// Coach-only. Pick a template + a client, clone the template into a new
// programs row scoped to that client.
//
// Flow:
//   1. Look up template by id (must be is_template=true, belong to this coach).
//   2. Look up client by id (must be on this coach's roster).
//   3. INSERT a new programs row with:
//        is_template = false
//        parent_program_id = <template_id>
//        client_id = <client_id>
//        coach_id = <coach_id>
//        status = 'active'
//        assigned_at = now()
//        start_date = body.start_date (or today)
//        weeks = <copy of template.weeks>
//        + every customizable field copied from the template (name, type,
//          sessions_per_week, time_per_session, equipment, nutrition_approach,
//          non_negotiables, tags, est_weeks, description).
//   4. (Optional) Mark the client's existing active assignment as archived so
//      only one assigned program is active at a time. This is the common
//      pattern but we keep it behind body.replace_existing=true so a coach
//      could stack programs if they really want.
//
// Body: {
//   template_id: uuid,
//   client_id: uuid,
//   start_date?: 'YYYY-MM-DD',
//   replace_existing?: boolean,   // default true, archive prior active assignment
//   name_override?: string,       // optional rename for this assignment
// }
// Returns: { ok: true, program_id, archived_previous: boolean }
//
// Auth: coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    const ce = requireCoach(req);
    if (ce) return ce;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Resolve the calling coach (per-coach passcode first, then fallback)
    const coachHandle = resolveCoachHandleFromPasscode(req);
    let coachRow: { id: string; handle: string } | null = null;
    if (coachHandle) {
      const { data } = await supabase
        .from("coaches")
        .select("id, handle")
        .eq("handle", coachHandle)
        .eq("active", true)
        .maybeSingle();
      coachRow = data ?? null;
    }
    if (!coachRow) coachRow = await activeCoach(supabase);
    if (!coachRow) return json({ error: "no_active_coach" }, 500);

    // Parse body with null/array guard
    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

    if (!body.template_id || !UUID_RE.test(String(body.template_id))) {
      return json({ error: "template_id_required" }, 400);
    }
        // Batch mode: client_ids[] fans out to the single-client path
    // server-side (one request from the SPA instead of N).
    if (Array.isArray(body.client_ids) && body.client_ids.length > 0 && !body.client_id) {
      const ids = body.client_ids.filter((x: any) => UUID_RE.test(String(x))).slice(0, 250);
      const results: any[] = [];
      for (const cid of ids) {
        try {
          const r = await fetch(req.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": req.headers.get("authorization") ?? "",
              "apikey": req.headers.get("apikey") ?? "",
              "x-coach-passcode": req.headers.get("x-coach-passcode") ?? "",
            },
            body: JSON.stringify({ ...body, client_ids: undefined, client_id: cid }),
          });
          const j = await r.json().catch(() => ({}));
          results.push({ client_id: cid, ok: !j.error, error: j.error ?? null });
        } catch (e) {
          results.push({ client_id: cid, ok: false, error: String(e).slice(0, 120) });
        }
      }
      const failed = results.filter((x) => !x.ok);
      return json({ ok: failed.length === 0, assigned: results.length - failed.length, failed }, 200);
    }

    if (!body.client_id || !UUID_RE.test(String(body.client_id))) {
      return json({ error: "client_id_required" }, 400);
    }
    if (body.start_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.start_date))) {
      return json({ error: "invalid_start_date" }, 400);
    }

    // Load template, must be a template and either owned by this coach OR
    // a shared template (we treat coach_id-null templates as shared, but the
    // initial seed scopes everything by coach so this is mostly a future
    // hook).
    const { data: tpl, error: tplErr } = await supabase
      .from("programs")
      .select(
        "id, coach_id, is_template, name, description, weeks, program_type, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, tags, est_weeks",
      )
      .eq("id", body.template_id)
      .maybeSingle();
    if (tplErr) return json({ error: "template_fetch_failed", detail: tplErr.message }, 500);
    if (!tpl) return json({ error: "template_not_found" }, 404);
    if (!tpl.is_template) return json({ error: "not_a_template" }, 400);
    // Allow assigning a template that belongs to either this coach or
    // null-coach (shared library). Block templates owned by *another* coach.
    // Shared cohort: real coaches (Jacob, Nuno) may assign any template; only
    // the demo coach is restricted to its own.
    if (tpl.coach_id && tpl.coach_id !== coachRow.id && coachRow.handle === "demo") {
      return json({ error: "forbidden_template" }, 403);
    }

    // Load client, must exist and (in the multi-coach world) be on this
    // coach's roster. We check both coach_id (free-tier source coach) and
    // assigned_coach_id (paid 1-on-1 assignment) to cover both shapes.
    const { data: client, error: clientErr } = await supabase
      .from("clients")
      .select("id, coach_id, assigned_coach_id, name, tier")
      .eq("id", body.client_id)
      .maybeSingle();
    if (clientErr) return json({ error: "client_fetch_failed", detail: clientErr.message }, 500);
    if (!client) return json({ error: "client_not_found" }, 404);
    const ownsClient =
      coachRow.handle !== "demo" ||
      client.coach_id === coachRow.id ||
      client.assigned_coach_id === coachRow.id;
    if (!ownsClient) return json({ error: "forbidden_client" }, 403);

    // Optionally archive the prior active assignment. Default to true so we
    // don't accidentally leave two active programs in the client's app at
    // once (the UI today expects one).
    const replaceExisting = body.replace_existing !== false;
    let archivedPrevious = false;
    if (replaceExisting) {
      const { data: prior } = await supabase
        .from("programs")
        .select("id")
        .eq("client_id", body.client_id)
        .eq("status", "active")
        .eq("is_template", false);
      if (prior && prior.length > 0) {
        const { error: archErr } = await supabase
          .from("programs")
          .update({ status: "archived" })
          .eq("client_id", body.client_id)
          .eq("status", "active")
          .eq("is_template", false);
        if (archErr) {
          console.error("archive_prior_failed", archErr);
          // Non-fatal: continue with assignment so the coach is not blocked.
        } else {
          archivedPrevious = true;
        }
      }
    }

    // Clone template → new assignment row. weeks is jsonb, Supabase JS
    // serializes the object directly, no re-stringify needed.
    const startDate = body.start_date ?? new Date().toISOString().slice(0, 10);
    const nameOverride = typeof body.name_override === "string" && body.name_override.trim()
      ? body.name_override.trim()
      : tpl.name;

    const { data: created, error: insertErr } = await supabase
      .from("programs")
      .insert({
        coach_id: coachRow.id,
        client_id: body.client_id,
        parent_program_id: tpl.id,
        is_template: false,
        status: "active",
        assigned_at: new Date().toISOString(),
        start_date: startDate,
        name: nameOverride,
        description: tpl.description,
        // Copy the workout blueprint verbatim. Coach edits on this row never
        // mutate the template (parent_program_id is a soft link only).
        weeks: tpl.weeks,
        program_type: tpl.program_type,
        sessions_per_week: tpl.sessions_per_week ?? 5,
        time_per_session: tpl.time_per_session ?? 45,
        equipment: tpl.equipment,
        nutrition_approach: tpl.nutrition_approach,
        non_negotiables: tpl.non_negotiables,
        tags: tpl.tags ?? [],
        est_weeks: tpl.est_weeks ?? (Array.isArray(tpl.weeks) ? (tpl.weeks as any[]).length : null),
      })
      .select("id")
      .single();
    if (insertErr || !created) {
      return json({ error: "assign_failed", detail: insertErr?.message }, 500);
    }

    // 2026-06-05 bugfix: bind the new program to an active client_cycle.
    // Without this, me-client never finds the program (it looks via
    // cycle.program_id) and the client sees "pending" forever. Mirror the
    // same find-or-create logic program-generate uses.
    {
      const todayIso = new Date().toISOString().slice(0, 10);
      const { data: existingCycle } = await supabase
        .from("client_cycles")
        .select("id, start_date, end_date")
        .eq("client_id", body.client_id)
        .lte("start_date", todayIso)
        .gte("end_date", todayIso)
        .order("cycle_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingCycle) {
        const { error: cycUpErr } = await supabase
          .from("client_cycles")
          .update({ program_id: created.id })
          .eq("id", existingCycle.id);
        if (cycUpErr) console.error("program_assign_cycle_bind_failed", cycUpErr.message);
      } else {
        const weeksLen = Array.isArray(tpl.weeks) ? (tpl.weeks as any[]).length : 4;
        const startMs = new Date(startDate + "T00:00:00Z").getTime();
        const endIso = new Date(startMs + weeksLen * 7 * 86400_000).toISOString().slice(0, 10);
        const { data: lastCycle } = await supabase
          .from("client_cycles")
          .select("cycle_number")
          .eq("client_id", body.client_id)
          .order("cycle_number", { ascending: false })
          .limit(1)
          .maybeSingle();
        const nextCycleNum = (lastCycle?.cycle_number ?? 0) + 1;
        const programmedWorkouts = (tpl.weeks ?? []).reduce(
          (n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0);
        const { error: cycInsErr } = await supabase
          .from("client_cycles")
          .insert({
            client_id: body.client_id,
            cycle_number: nextCycleNum,
            start_date: startDate,
            end_date: endIso,
            programmed_workouts: programmedWorkouts,
            program_id: created.id,
          });
        if (cycInsErr) console.error("program_assign_cycle_create_failed", cycInsErr.message);
      }
    }

    await logEvent(supabase, "program.assigned", {
      coach_id: coachRow.id,
      client_id: body.client_id,
      props: {
        program_id: created.id,
        template_id: tpl.id,
        template_name: tpl.name,
        start_date: startDate,
        archived_previous: archivedPrevious,
      },
    });

    return json({
      ok: true,
      program_id: created.id,
      template_id: tpl.id,
      client_id: body.client_id,
      archived_previous: archivedPrevious,
      start_date: startDate,
    }, 200);
  } catch (e) {
    console.error("program-assign handler crash", e);
    return json({ error: "handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});
