// Edge function: program-template-push
//
// R23 P0 #5 (Lauren, 80-client coach). Solves the "master template never
// propagates" problem: program-template-save updates the template row, but
// the 50 client-assignment rows that point at it via parent_program_id stay
// frozen on whatever weeks JSON they were cloned with at assignment time.
// A coach editing Upper/Lower would otherwise have to manually re-edit every
// active client — the #1 reason a real operator would leave Trainerize, which
// has Master Programs / push-to-assigned.
//
// Flow:
//   1. Coach passcode auth, coach must own the template.
//   2. Load the template (programs row with is_template=true).
//   3. Find every active client assignment where parent_program_id = template_id
//      AND is_template = false AND status = 'active'.
//   4. For each: update that programs row in-place with the latest template's
//      weeks JSON + the customizable fields (name, sessions_per_week,
//      time_per_session, equipment, nutrition_approach, non_negotiables).
//      Keep client_id, coach_id, parent_program_id, status='active'.
//      Their workouts log + check-ins live in separate tables, untouched.
//   5. Audit row in coach_actions + a logged event per push.
//
// Body: { template_id: uuid }
// Returns: { ok: true, pushed_count: N, client_ids: [...] }
//
// Auth: coach passcode. NOT an admin action because it's a fan-out write
// that warrants its own log line per call (vs. admin/index.ts which catches
// the lower-volume ops).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

    // Rate limit: this fans out N writes per call. A buggy SPA or angry user
    // could otherwise hammer the DB. 30/hr per coach IP is plenty for normal
    // ops (Lauren saves Upper/Lower a few times a week, not 30/min).
    const ip = clientIp(req);
    const rate = await rateLimit(supabase, [
      { key: `tpl-push:${ip}`, max: 30, windowSec: 3600 },
    ]);
    if (!rate.allowed) return tooManyRequests(rate.blockedBy);

    // Resolve which coach owns the push. Same shape as program-template-save.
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

    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

    const templateId = String(body.template_id ?? "").trim();
    if (!templateId) return json({ error: "template_id_required" }, 400);
    if (!UUID_RE.test(templateId)) return json({ error: "invalid_template_id" }, 400);

    // Load template. Must be a template AND owned by this coach (or shared,
    // i.e. coach_id null — matches program-assign's ownership rules).
    const { data: tpl, error: tplErr } = await supabase
      .from("programs")
      .select(
        "id, coach_id, is_template, name, description, weeks, program_type, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, tags, est_weeks",
      )
      .eq("id", templateId)
      .maybeSingle();
    if (tplErr) return json({ error: "template_fetch_failed", detail: tplErr.message }, 500);
    if (!tpl) return json({ error: "template_not_found" }, 404);
    if (!tpl.is_template) return json({ error: "not_a_template" }, 400);
    // Real coaches (Jacob, Nuno) co-run a shared cohort and may push any
    // template; the demo coach is restricted to its own.
    if (tpl.coach_id && tpl.coach_id !== coachRow.id && coachRow.handle === "demo") {
      return json({ error: "forbidden_template" }, 403);
    }

    // Find every active client assignment cloned from this template.
    // Match on parent_program_id, is_template=false, status='active'. Any
    // archived/completed copies stay frozen (intentional — they may belong
    // to a finished cycle the client is referring back to).
    const { data: assignments, error: aErr } = await supabase
      .from("programs")
      .select("id, client_id, coach_id")
      .eq("parent_program_id", templateId)
      .eq("is_template", false)
      .eq("status", "active");
    if (aErr) return json({ error: "assignments_fetch_failed", detail: aErr.message }, 500);

    const targets = assignments ?? [];
    if (targets.length === 0) {
      // Idempotent no-op. Still log + audit so the coach gets a clear "0
      // pushed" toast and the audit trail shows the attempt.
      await supabase.from("coach_actions").insert({
        coach_id: coachRow.id,
        action: "program_template_push",
        target_id: templateId,
        metadata: { pushed_count: 0, template_name: tpl.name },
      });
      await logEvent(supabase, "program_template.pushed", {
        coach_id: coachRow.id,
        props: { template_id: templateId, pushed_count: 0, template_name: tpl.name },
      });
      return json({ ok: true, pushed_count: 0, client_ids: [] }, 200);
    }

    // Build the patch once. Copy every customizable surface from the template
    // so the assigned row mirrors the template exactly (minus identity fields
    // like client_id/coach_id/parent_program_id which we keep). description +
    // tags + est_weeks + program_type are included too — they show in the
    // client-side program card so they need to stay in sync.
    const patch = {
      name: tpl.name,
      description: tpl.description,
      weeks: tpl.weeks,
      program_type: tpl.program_type,
      sessions_per_week: tpl.sessions_per_week ?? 5,
      time_per_session: tpl.time_per_session ?? 45,
      equipment: tpl.equipment,
      nutrition_approach: tpl.nutrition_approach,
      non_negotiables: tpl.non_negotiables,
      tags: tpl.tags ?? [],
      est_weeks: tpl.est_weeks ?? (Array.isArray(tpl.weeks) ? (tpl.weeks as any[]).length : null),
    };

    // Fan out the update. One UPDATE per target row (Supabase JS doesn't
    // support per-row patches in a single statement here, but with N ~ 80
    // sequential updates is fine — single-digit ms each on a hot connection).
    const clientIds: string[] = [];
    const failed: { id: string; err: string }[] = [];
    for (const row of targets) {
      const { error: updErr } = await supabase
        .from("programs")
        .update(patch)
        .eq("id", row.id);
      if (updErr) {
        failed.push({ id: row.id, err: updErr.message });
        continue;
      }
      if (row.client_id) clientIds.push(row.client_id);

      // Surface a notification on each affected client so they see "your
      // program was updated" next time they open the app. Keeps the
      // coach-voice tone consistent with admin/createProgramOverride.
      if (row.client_id) {
        await supabase.from("notifications").insert({
          client_id: row.client_id,
          coach_id: row.coach_id ?? coachRow.id,
          kind: "program_updated",
          title: "Your program was updated",
          body: `${tpl.name} got a refresh. Check the Workouts tab.`,
        });
      }
    }

    const pushedCount = clientIds.length;

    await supabase.from("coach_actions").insert({
      coach_id: coachRow.id,
      action: "program_template_push",
      target_id: templateId,
      metadata: {
        pushed_count: pushedCount,
        template_name: tpl.name,
        client_ids: clientIds,
        failed_count: failed.length,
        failed: failed.slice(0, 10),
      },
    });

    await logEvent(supabase, "program_template.pushed", {
      coach_id: coachRow.id,
      props: {
        template_id: templateId,
        template_name: tpl.name,
        pushed_count: pushedCount,
        failed_count: failed.length,
      },
    });

    return json({
      ok: true,
      pushed_count: pushedCount,
      client_ids: clientIds,
      failed_count: failed.length,
    }, 200);
  } catch (e) {
    console.error("program-template-push handler crash", e);
    return json({ error: "handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});
