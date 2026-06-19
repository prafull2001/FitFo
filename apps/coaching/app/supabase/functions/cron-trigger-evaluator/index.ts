// Edge function: cron-trigger-evaluator
//
// Runs every 5 minutes. For each active automation with trigger_kind='cron',
// checks whether NOW (UTC, minute-precision) matches the cron expression.
// If yes, enqueues automation_runs for the right audience.
//
// Supports standard 5-field cron expressions (min hour day-of-month month day-of-week)
// with these forms per field:
//   *       , wildcard
//   N       , exact value
//   N,M,O   , list
//   N-M     , range
//   */S     , step from 0
//   N-M/S   , range with step
//
// Audience targeting (from automations.audience):
//   lead             → all leads with status not in (closed_won, closed_lost, cold)
//   client           → all clients with status='active'
//   tier:free        → clients with tier='free' and status='active'
//   tier:group       → clients with tier='group' and status='active'
//   tier:one_on_one  → clients with tier='one_on_one' and status='active'
//   all              → both leads + active clients
//
// Idempotent: a sentinel run with step_index=-1 and meta.cron_tick='YYYY-MM-DD HH:MM'
// per (automation_id, recipient) is inserted on each match, and we skip if it already exists.
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { cronOk, cronFail } from "../_shared/cronlog.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
  const now = new Date();
  // Normalize to minute precision (drop seconds/ms)
  const tickISO = `${now.toISOString().slice(0,16)}:00`;
  const tickStr = now.toISOString().slice(0,16);   // 'YYYY-MM-DDTHH:MM'

  const { data: automations } = await supabase
    .from("automations")
    .select("*")
    .eq("trigger_kind", "cron")
    .eq("is_active", true);

  let matched = 0, queuedRuns = 0;
  for (const a of (automations ?? [])) {
    // Match cron, check the last 5 minutes of tick boundaries (so we don't miss
    // a tick if the evaluator ran a minute late).
    let hit = false;
    for (let back = 0; back < 5; back++) {
      const t = new Date(now.getTime() - back * 60_000);
      if (matchesCron(a.trigger_value, t)) { hit = true; break; }
    }
    if (!hit) continue;
    matched++;

    // Resolve recipients. R8 fix: pass automation slug so audience resolver
    // can apply signal-aware predicate filters for missed-day-poke,
    // hydration-nudge, etc. (instead of blasting every active client daily).
    const recipients = await resolveAudience(supabase, a.audience, a.slug);

    // Steps to enqueue
    const steps = (a.steps ?? []) as Array<{ delay_h?: number; channel: string; template_slug?: string }>;
    if (steps.length === 0) continue;

    for (const r of recipients) {
      // Dedup: have we already fired this automation for this recipient at this tick?
      const recipKey = r.client_id ? `c:${r.client_id}` : `l:${r.lead_id}`;
      const { data: prior } = await supabase
        .from("automation_runs")
        .select("id")
        .eq("automation_id", a.id)
        .eq("meta->>cron_tick", tickStr)
        .eq("meta->>recipient_key", recipKey)
        .limit(1);
      if (prior && prior.length > 0) continue;

      const rows = steps.map((s, i) => ({
        automation_id: a.id,
        lead_id: r.lead_id ?? null,
        client_id: r.client_id ?? null,
        step_index: i,
        scheduled_for: new Date(now.getTime() + (s.delay_h ?? 0) * 3600_000).toISOString(),
        channel: s.channel,
        status: "pending" as const,
        meta: {
          template_slug: s.template_slug,
          cron_tick: tickStr,
          recipient_key: recipKey,
        },
      }));
      if (rows.length > 0) {
        await supabase.from("automation_runs").insert(rows);
        queuedRuns += rows.length;
      }
    }
  }

  await cronOk(supabase, "cron-trigger-evaluator", { evaluated: matched, fired: queuedRuns });
  return json({ tick: tickISO, matched_automations: matched, queued_runs: queuedRuns }, 200);
  } catch (e) {
    await cronFail(supabase, "cron-trigger-evaluator", e);
    throw e;
  }
});

// ----------------------------------------------------------------------------
async function resolveAudience(supabase: any, audience: string, slug?: string): Promise<Array<{ client_id?: string; lead_id?: string }>> {
  let baseClientIds: string[] = [];
  let recipients: Array<{ client_id?: string; lead_id?: string }> = [];

  if (audience === "lead") {
    const { data } = await supabase.from("leads").select("id").not("status", "in", "(closed_won,closed_lost,cold)");
    return (data ?? []).map((x: any) => ({ lead_id: x.id }));
  }
  if (audience === "client") {
    const { data } = await supabase.from("clients").select("id").eq("status", "active");
    baseClientIds = (data ?? []).map((x: any) => x.id);
  } else if (audience.startsWith("tier:")) {
    const tier = audience.split(":")[1];
    const { data } = await supabase.from("clients").select("id").eq("status", "active").eq("tier", tier);
    baseClientIds = (data ?? []).map((x: any) => x.id);
  } else if (audience === "all") {
    const [leads, clients] = await Promise.all([
      supabase.from("leads").select("id").not("status", "in", "(closed_won,closed_lost,cold)"),
      supabase.from("clients").select("id").eq("status", "active"),
    ]);
    recipients = [...((leads.data ?? []).map((x: any) => ({ lead_id: x.id })))];
    baseClientIds = (clients.data ?? []).map((x: any) => x.id);
  } else {
    return [];
  }

  // R8 fix: slug-aware predicate gating. Without these the missed-day and
  // hydration nudges fanned out to every active client daily with no signal,
  // producing "noticed you missed a workout today" pings to clients who
  // actually trained. Predicate filters apply against the baseClientIds set.
  if (slug && baseClientIds.length > 0) {
    if (slug === "missed-day-poke") {
      // Only clients with zero workout_sessions OR zero daily_checkins for
      // yesterday's date. (Cron fires daily at 17:00 UTC = late morning PT,
      // yesterday's window is fully closed by then.)
      // P1-7 fix: workout_sessions.day is an INTEGER cycle day (1-30), NOT a
      // date, so the old .eq('day', yesterday) never matched and trainedIds was
      // always empty (firing missed-day nudges at clients who actually trained).
      // Filter on the real completion signal: completed_at within yesterday's
      // UTC window (completed_at is timestamptz; index idx_workout_sessions_completed).
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const today = new Date().toISOString().slice(0, 10);
      const [{ data: trained }, { data: checked }] = await Promise.all([
        supabase.from("workout_sessions").select("client_id")
          .in("client_id", baseClientIds)
          .not("completed_at", "is", null)
          .gte("completed_at", yesterday + "T00:00:00Z")
          .lt("completed_at", today + "T00:00:00Z"),
        supabase.from("daily_checkins").select("client_id").in("client_id", baseClientIds).eq("date", yesterday),
      ]);
      const trainedIds = new Set((trained ?? []).map((r: any) => r.client_id));
      const checkedIds = new Set((checked ?? []).map((r: any) => r.client_id));
      baseClientIds = baseClientIds.filter((cid) => !trainedIds.has(cid) && !checkedIds.has(cid));
    } else if (slug === "hydration-nudge") {
      // P1-6: hydration-nudge disabled until a real water target + water_logs.glasses
      // sum are wired (no target_water_oz / water_logs.ounces columns exist). The
      // old query selected client_macros.target_water_oz and water_logs.ounces, both
      // nonexistent (client_macros has no water column; water_logs has 'glasses' int,
      // 8oz each), so the targetMap was always empty and the nudge never fired anyway.
      // Skip the branch entirely so we never blast every active client with no signal.
      return [];
    }
  }

  return [...recipients, ...baseClientIds.map((cid) => ({ client_id: cid }))];
}

// ----------------------------------------------------------------------------
// Cron matcher
//   fields: minute (0-59), hour (0-23), day-of-month (1-31), month (1-12),
//   day-of-week (0-6, Sun=0). Uses UTC.
// ----------------------------------------------------------------------------
function matchesCron(expr: string, when: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const minute = when.getUTCMinutes();
  const hour   = when.getUTCHours();
  const dom    = when.getUTCDate();
  const month  = when.getUTCMonth() + 1;
  const dow    = when.getUTCDay();
  return matchField(parts[0], minute, 0, 59)
      && matchField(parts[1], hour,   0, 23)
      && matchField(parts[2], dom,    1, 31)
      && matchField(parts[3], month,  1, 12)
      && matchField(parts[4], dow,    0, 6);
}

function matchField(field: string, value: number, lo: number, hi: number): boolean {
  // List
  if (field.includes(",")) return field.split(",").some((sub) => matchField(sub, value, lo, hi));
  // Step
  let stepStr = "1";
  let rangeStr = field;
  if (field.includes("/")) [rangeStr, stepStr] = field.split("/");
  const step = Math.max(1, parseInt(stepStr, 10) || 1);
  // Range or single or *
  let from = lo, to = hi;
  if (rangeStr === "*") { from = lo; to = hi; }
  else if (rangeStr.includes("-")) {
    const [a, b] = rangeStr.split("-").map((s) => parseInt(s, 10));
    from = a; to = b;
  } else {
    const v = parseInt(rangeStr, 10);
    if (Number.isNaN(v)) return false;
    if (step === 1) return value === v;
    from = v; to = hi;
  }
  if (value < from || value > to) return false;
  return ((value - from) % step) === 0;
}
