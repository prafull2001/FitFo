// Edge function: workout-template-save
//
// Coach-only. Create or update a single-session workout template in the
// coach's private library. Coaches cannot mutate global templates through
// this endpoint; if the id resolves to a row where is_global=true OR
// coach_id != resolved coach, we 403.
//
// Body: {
//   id?: string,                  // present => update existing coach-owned row
//   name: string,                 // required
//   category?: string,            // one of the allowed categories or null
//   est_duration_min?: number,    // integer minutes
//   exercises?: Array<{ exercise_name, sets, notes }>,
//   tags?: string[],
//   notes?: string,
// }
//
// Returns: { ok: true, template_id, updated: boolean }
//
// Auth: coach passcode (X-Coach-Passcode).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_CATEGORIES = new Set([
  "push","pull","legs","upper","lower","full_body","conjugate","metcon",
  "accessory","hypertrophy","strength","mobility",
]);

Deno.serve(async (req) => {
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

    // Resolve which coach owns the save.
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

    // Parse + validate body
    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

    if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
      return json({ error: "name_required" }, 400);
    }
    if (body.id && !UUID_RE.test(String(body.id))) {
      return json({ error: "invalid_id" }, 400);
    }

    // Category: allow null, otherwise must be in the allowed set
    let category: string | null = null;
    if (body.category !== undefined && body.category !== null && body.category !== "") {
      const c = String(body.category).trim().toLowerCase();
      if (!ALLOWED_CATEGORIES.has(c)) {
        return json({ error: "invalid_category" }, 400);
      }
      category = c;
    }

    // Duration: coerce to int or null
    let estDuration: number | null = null;
    if (body.est_duration_min !== undefined && body.est_duration_min !== null) {
      const n = parseInt(String(body.est_duration_min), 10);
      if (isNaN(n) || n < 0 || n > 600) {
        return json({ error: "invalid_est_duration_min" }, 400);
      }
      estDuration = n;
    }

    // Exercises: must be an array if provided
    let exercises: unknown[] = [];
    if (body.exercises !== undefined) {
      if (!Array.isArray(body.exercises)) {
        return json({ error: "exercises_must_be_array" }, 400);
      }
      exercises = body.exercises;
    }

    const tags: string[] = Array.isArray(body.tags)
      ? body.tags.filter((t: unknown) => typeof t === "string")
      : [];
    const notes: string | null = typeof body.notes === "string" ? body.notes : null;

    const common = {
      coach_id: coachRow.id,
      name: String(body.name).trim(),
      category,
      est_duration_min: estDuration,
      exercises,
      tags,
      notes,
      is_global: false,
    };

    let templateId: string;
    let updated = false;

    if (body.id) {
      // Update: only if row belongs to this coach and is not global.
      const { data: existing, error: fetchErr } = await supabase
        .from("workout_templates")
        .select("id, coach_id, is_global")
        .eq("id", body.id)
        .maybeSingle();
      if (fetchErr) return json({ error: "fetch_failed", detail: fetchErr.message }, 500);
      if (!existing) return json({ error: "template_not_found" }, 404);
      if (existing.is_global) return json({ error: "cannot_edit_global_template" }, 403);
      if (existing.coach_id !== coachRow.id) return json({ error: "forbidden" }, 403);

      const { error: updateErr } = await supabase
        .from("workout_templates")
        .update(common)
        .eq("id", body.id);
      if (updateErr) return json({ error: "update_failed", detail: updateErr.message }, 500);
      templateId = body.id;
      updated = true;
    } else {
      const { data: created, error: insertErr } = await supabase
        .from("workout_templates")
        .insert(common)
        .select("id")
        .single();
      if (insertErr || !created) return json({ error: "create_failed", detail: insertErr?.message }, 500);
      templateId = created.id;
    }

    await logEvent(supabase, updated ? "workout_template.updated" : "workout_template.created", {
      coach_id: coachRow.id,
      props: {
        template_id: templateId,
        name: common.name,
        category: common.category,
        exercise_count: Array.isArray(exercises) ? exercises.length : 0,
      },
    });

    return json({ ok: true, template_id: templateId, updated }, 200);
  } catch (e) {
    console.error("workout-template-save handler crash", e);
    return json({ error: "handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});
