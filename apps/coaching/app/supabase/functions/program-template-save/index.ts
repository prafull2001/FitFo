// Edge function: program-template-save
//
// Coach-only. Save (create or update) a program template in the coach's
// library. Templates are programs where is_template=true, client_id is null,
// and parent_program_id is null. When the coach later assigns a template to
// a client, program-assign clones the row with is_template=false and
// parent_program_id pointing back at the template.
//
// Body: {
//   id?: string,                       // present => update existing template
//   name: string,                      // required
//   description?: string,
//   weeks: Array<Week>,                // jsonb shape defined in initial_schema.sql
//   program_type?: string,             // 'hypertrophy' | 'strength' | 'conjugate' | 'beginner' | ...
//   sessions_per_week?: number,
//   time_per_session?: number,
//   equipment?: string,
//   nutrition_approach?: string,
//   non_negotiables?: string[],
//   tags?: string[],
//   est_weeks?: number,
// }
// Returns: { ok: true, program_id, is_template: true }
//
// Auth: coach passcode. The save is scoped to the calling coach via
// activeCoach() lookup so a coach cannot edit another coach's template by
// passing an id.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

// Reject non-UUID id at the edge to avoid Postgres 22P02 leaking error text.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  // Top-level try/catch so unhandled exceptions return JSON (the SPA always
  // parses JSON and would crash on the Supabase HTML gateway page).
  try {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    // Coach passcode gate
    const ce = requireCoach(req);
    if (ce) return ce;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Resolve which coach owns the save. If per-coach passcodes are wired
    // (jacob/nuno), use that handle; otherwise fall back to activeCoach()
    // which returns whichever named coach is seeded.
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

    // Parse + validate body (null/array guard so body.x access never crashes)
    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

    // Delete path: { id, delete: true }. Hard delete is safe for the
    // library: assigned client copies keep working because
    // programs.parent_program_id is ON DELETE SET NULL.
    if (body.delete === true) {
      if (!body.id || !UUID_RE.test(String(body.id))) return json({ error: "invalid_id" }, 400);
      const { data: existing, error: fetchErr } = await supabase
        .from("programs")
        .select("id, coach_id, is_template, name")
        .eq("id", body.id)
        .maybeSingle();
      if (fetchErr) return json({ error: "fetch_failed" }, 500);
      if (!existing) return json({ error: "template_not_found" }, 404);
      // P1-27: shared library. Any real coach (Jacob, Nuno) may delete any
      // template, consistent with the shared coach_templates read and
      // program-template-push. Only the demo coach is restricted to its own.
      if (coachRow.handle === "demo" && existing.coach_id !== coachRow.id) return json({ error: "forbidden" }, 403);
      if (!existing.is_template) return json({ error: "not_a_template" }, 400);
      const { error: delErr } = await supabase.from("programs").delete().eq("id", body.id);
      if (delErr) return json({ error: "delete_failed", detail: delErr.message }, 500);
      await logEvent(supabase, "program_template.deleted", {
        coach_id: coachRow.id,
        props: { program_id: body.id, name: existing.name },
      });
      return json({ ok: true, deleted: true }, 200);
    }

    if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
      return json({ error: "name_required" }, 400);
    }
    if (!Array.isArray(body.weeks)) {
      return json({ error: "weeks_must_be_array" }, 400);
    }
    if (body.id && !UUID_RE.test(String(body.id))) {
      return json({ error: "invalid_id" }, 400);
    }

    // Common columns. Sessions/time/equipment are optional but the table
    // requires sensible defaults, keep them aligned with the existing
    // schema defaults (5 sessions, 45 min).
    const common = {
      coach_id: coachRow.id,
      name: String(body.name).trim(),
      description: body.description ?? null,
      weeks: body.weeks,
      program_type: body.program_type ?? null,
      sessions_per_week: typeof body.sessions_per_week === "number" ? body.sessions_per_week : 5,
      time_per_session: typeof body.time_per_session === "number" ? body.time_per_session : 45,
      equipment: body.equipment ?? null,
      nutrition_approach: body.nutrition_approach ?? null,
      non_negotiables: Array.isArray(body.non_negotiables) ? body.non_negotiables : null,
      tags: Array.isArray(body.tags) ? body.tags : [],
      est_weeks: typeof body.est_weeks === "number" ? body.est_weeks : Array.isArray(body.weeks) ? body.weeks.length : null,
      is_template: true,
      client_id: null,
      parent_program_id: null,
      status: "active" as const,
    };

    let programId: string;
    let updated = false;

    if (body.id) {
      // Update path, only allow when the existing row belongs to this coach
      // AND is a template. We never let a coach mutate a client-assigned copy
      // through this endpoint (that's program-assign / admin update-program).
      const { data: existing, error: fetchErr } = await supabase
        .from("programs")
        .select("id, coach_id, is_template")
        .eq("id", body.id)
        .maybeSingle();
      if (fetchErr) return json({ error: "fetch_failed", detail: fetchErr.message }, 500);
      if (!existing) return json({ error: "template_not_found" }, 404);
      // P1-27: shared library. Any real coach may edit any template; demo only
      // its own. Preserve the original owner so an edit doesn't silently
      // reassign the template off the brand coach.
      if (coachRow.handle === "demo" && existing.coach_id !== coachRow.id) return json({ error: "forbidden" }, 403);
      if (!existing.is_template) return json({ error: "not_a_template" }, 400);

      const { error: updateErr } = await supabase
        .from("programs")
        .update({ ...common, coach_id: existing.coach_id })
        .eq("id", body.id);
      if (updateErr) return json({ error: "update_failed", detail: updateErr.message }, 500);
      programId = body.id;
      updated = true;
    } else {
      // Create path
      const { data: created, error: insertErr } = await supabase
        .from("programs")
        .insert(common)
        .select("id")
        .single();
      if (insertErr || !created) return json({ error: "create_failed", detail: insertErr?.message }, 500);
      programId = created.id;
    }

    await logEvent(supabase, updated ? "program_template.updated" : "program_template.created", {
      coach_id: coachRow.id,
      props: {
        program_id: programId,
        name: common.name,
        weeks_count: Array.isArray(body.weeks) ? body.weeks.length : 0,
        program_type: common.program_type,
      },
    });

    return json({ ok: true, program_id: programId, is_template: true, updated }, 200);
  } catch (e) {
    console.error("program-template-save handler crash", e);
    return json({ error: "handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});
