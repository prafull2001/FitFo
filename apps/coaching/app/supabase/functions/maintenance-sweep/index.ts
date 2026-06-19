// Edge function: maintenance-sweep  (cron, daily)
//
// Two self-healing safety nets that the audit flagged as P0:
//
//  1. EXPIRE TIER GRANTS (P0-3): manual grants / promo free_grants / fake-checkout
//     set clients.tier_grant_expires_at but nothing ever reverted them, so every
//     comp/promo/test grant was effectively permanent. Real Stripe subscribers
//     never have tier_grant_expires_at set, so they are untouched.
//
//  2. HEAL STRANDED CYCLES (P0-4): a paid client whose client_cycle window has
//     lapsed (e.g. the weekly cron missed a run) shows "Rest day" forever because
//     me-client only returns a cycle covering today. adherence-eval only creates
//     the NEXT cycle for cycles it actively processes, and never re-touches one
//     whose earned_free_month is already stamped, so an already-stranded client
//     never self-heals. This creates a CURRENT cycle (starting today) carrying the
//     client's active program forward, so nobody is stranded regardless of cron gaps.
//
// Cron-only (X-Cron-Secret). Idempotent: a client who already has a current cycle
// or an expired-and-reverted grant is skipped.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";

const PAID_TIERS = ["app", "app_calls", "solo", "solo_calls", "group"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const denied = requireCronAuth(req);
  if (denied) return denied;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const end28 = new Date(Date.now() + 28 * 86400_000).toISOString().slice(0, 10);

  // ---- 1. Expire lapsed tier grants -------------------------------------
  let reverted = 0;
  const { data: expired } = await supabase
    .from("clients")
    .select("id, tier")
    .lt("tier_grant_expires_at", nowIso)
    .neq("tier", "free");
  for (const c of expired ?? []) {
    const { error } = await supabase
      .from("clients")
      .update({
        tier: "free",
        tier_granted_via: null,
        tier_grant_expires_at: null,
        tier_changed_at: nowIso,
      })
      .eq("id", c.id);
    if (!error) reverted++;
  }

  // ---- 2. Heal stranded cycles ------------------------------------------
  let healed = 0;
  const { data: paid } = await supabase
    .from("clients")
    .select("id")
    .eq("status", "active")
    .in("tier", PAID_TIERS);
  for (const c of paid ?? []) {
    // Already has a cycle covering today? skip.
    const { data: cur } = await supabase
      .from("client_cycles")
      .select("id")
      .eq("client_id", c.id)
      .lte("start_date", today)
      .gte("end_date", today)
      .maybeSingle();
    if (cur) continue;

    // Need an active program to bind; if none, the intake/draft/approve flow
    // (or program-generate-tick) owns creating the first program, not us.
    const { data: prog } = await supabase
      .from("programs")
      .select("id, weeks")
      .eq("client_id", c.id)
      .eq("is_template", false)
      .eq("status", "active")
      .order("assigned_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!prog?.id) continue;

    const { data: last } = await supabase
      .from("client_cycles")
      .select("cycle_number")
      .eq("client_id", c.id)
      .order("cycle_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const programmed = Array.isArray(prog.weeks)
      ? prog.weeks.reduce((n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0)
      : 0;

    const { error } = await supabase.from("client_cycles").insert({
      client_id: c.id,
      cycle_number: (last?.cycle_number ?? 0) + 1,
      start_date: today,
      end_date: end28,
      programmed_workouts: programmed,
      program_id: prog.id,
    });
    if (!error) healed++;
  }

  return json({ ok: true, grants_reverted: reverted, cycles_healed: healed }, 200);
});
