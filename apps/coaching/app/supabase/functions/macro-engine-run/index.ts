// Edge function: macro-engine-run
//
// Sunday-night cron. Iterates over every active paid client (tier in
// 'group' or 'one_on_one') and decides whether to bump or cut their macros
// based on the past two weeks of weight + adherence.
//
// Always writes a row to `macro_adjustments` for every client the engine
// looked at, even no-ops. That gives coaches a complete audit log when
// they ask "why didn't my client's macros change last week?".
//
// When macros DO change, we write a new row to `client_macros` with
// pending_coach_approval=false (auto-applied) and flip the old
// is_current=false. The client sees the new macros immediately and gets
// an in-app notification. Coach is notified too and can revise after
// the fact.
//
// Auth: cron-secret header. Fired by pg_cron (the SQL schedule lives at
// the bottom of this file as a comment showing how it was registered).

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";
import { mapPool } from "../_shared/batch.js";

// =============================================================================
// Decision rule constants. Pulled out so coaches/PMs can tune from one spot
// without spelunking through the logic.
// =============================================================================
const ADHERENCE_LOW_THRESHOLD = 70;            // < this = flag for coach, do not auto-adjust
const ADHERENCE_HIGH_THRESHOLD = 90;           // >= this = engine trusts the data enough to act
const TARGET_HIT_BAND_LOW = 0.7;               // |actual| < |target * 0.7| = changing too slowly
const TARGET_HIT_BAND_HIGH = 1.3;              // |actual| > |target * 1.3| = changing too fast
const CUT_GOALS = new Set(["cut", "aggressive_cut"]);
const GAIN_GOALS = new Set(["lean_gain", "aggressive_gain"]);
const MAINTAIN_GOALS = new Set(["recomp", "maintain"]);

// Macro deltas for each adjustment direction (per the spec).
const CUT_KCAL_DELTA = -100;
const CUT_CARBS_DELTA = -10;
const CUT_FAT_DELTA = -3;
const RAISE_KCAL_DELTA = +150;
// Split the +150 kcal: roughly +25g carbs (=100 kcal) + +6g fat (=54 kcal).
// Slight rounding overshoot is fine, coaches see + approve before clients
// get it.
const RAISE_CARBS_DELTA = +25;
const RAISE_FAT_DELTA = +6;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST" && req.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  // Cron secret guard. The pg_cron job sends X-Cron-Secret with the value
  // matching the CRON_SECRET env var.
  const cronGuard = requireCronAuth(req);
  if (cronGuard) return cronGuard;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Pull every active paid client. Free tier doesn't get auto-adjust
  // (they're not paying for coaching).
  // Nutrition macro auto-adjust is a Group-tier benefit. (Was ['group',
  // 'one_on_one']; one_on_one is a dead pre-pivot value, removed.)
  const { data: clients, error: clientsErr } = await supabase
    .from("clients")
    .select("id, name, coach_id, assigned_coach_id, tier, status")
    .eq("tier", "group")
    .eq("status", "active");
  // Approval-first mode: per-coach setting. When macro_auto_apply=false the
  // engine stages adjustments for Monday review instead of publishing.
  const { data: coachRows } = await supabase.from("coaches").select("id, macro_auto_apply");
  const coachAutoApply: Record<string, boolean> = {};
  (coachRows ?? []).forEach((c: any) => { coachAutoApply[c.id] = c.macro_auto_apply !== false; });
  (globalThis as any).__coachAutoApply = coachAutoApply;
  if (clientsErr) {
    console.error("macro_engine.clients_query_failed", clientsErr.message);
    return json({ error: "clients_query_failed", detail: clientsErr.message }, 500);
  }

  const results = {
    total: clients?.length ?? 0,
    changed: 0,
    held: 0,
    flagged_low_adherence: 0,
    insufficient_data: 0,
    errors: 0,
  };
  const perClientLog: any[] = [];

  // Bounded concurrency keeps the engine inside the wall-clock at 500+ clients
  // (was a fully serial for-of loop doing 4-6 round-trips per client).
  await mapPool(clients ?? [], 6, async (client) => {
    try {
      const decision = await processClient(supabase, client);
      perClientLog.push({ client_id: client.id, name: client.name, ...decision.summary });
      if (decision.kind === "change") results.changed += 1;
      else if (decision.kind === "hold") results.held += 1;
      else if (decision.kind === "low_adherence") results.flagged_low_adherence += 1;
      else if (decision.kind === "insufficient_data") results.insufficient_data += 1;
    } catch (err) {
      results.errors += 1;
      console.error("macro_engine.client_failed", client.id, (err as Error)?.message ?? err);
      perClientLog.push({ client_id: client.id, error: (err as Error)?.message ?? String(err) });
    }
  });

  await logEvent(supabase, "macro_engine.run_completed", { props: results });

  return json({ ok: true, summary: results, per_client: perClientLog }, 200);
});

// =============================================================================
// Per-client decision pipeline.
// =============================================================================

interface ClientRow {
  id: string;
  name: string;
  coach_id: string | null;
  assigned_coach_id: string | null;
  tier: string;
  status: string;
}

type Decision =
  | { kind: "change"; summary: Record<string, unknown> }
  | { kind: "hold"; summary: Record<string, unknown> }
  | { kind: "low_adherence"; summary: Record<string, unknown> }
  | { kind: "insufficient_data"; summary: Record<string, unknown> };

async function processClient(supabase: SupabaseClient, client: ClientRow): Promise<Decision> {
  // ---------------------------------------------------------------
  // 1. Pull current macro row. No active row = client hasn't been
  //    set up yet; we can't adjust nothing.
  // ---------------------------------------------------------------
  const { data: currentMacros, error: macrosErr } = await supabase
    .from("client_macros")
    .select("*")
    .eq("client_id", client.id)
    .eq("is_current", true)
    .maybeSingle();
  if (macrosErr) throw new Error("current_macros_query_failed: " + macrosErr.message);
  if (!currentMacros) {
    await insertAdjustmentRow(supabase, client.id, {
      decision: "insufficient_data",
      notes: "no_active_client_macros_row",
    });
    return { kind: "insufficient_data", summary: { reason: "no_current_macros" } };
  }

  // ---------------------------------------------------------------
  // 2. Pull last 14 days of weight_logs. Need at least 4 entries in
  //    the current 7-day window AND 4 in the prior 7-day window to
  //    trust the rolling average.
  // ---------------------------------------------------------------
  const today = new Date();
  const startD14 = isoDate(addDays(today, -13));   // 14 days inclusive
  const cutoffD7 = isoDate(addDays(today, -6));    // current week starts here

  const { data: weights, error: wErr } = await supabase
    .from("weight_logs")
    .select("date, weight_lbs")
    .eq("client_id", client.id)
    .gte("date", startD14)
    .order("date", { ascending: true });
  if (wErr) throw new Error("weight_logs_query_failed: " + wErr.message);

  // -----------------------------------------------------------------
  // P0-6: weekly-recap fallback. Group-tier clients drive their data
  // through the Saturday weekly_check_ins recap, not daily logs, so
  // the old 4-current + 4-prior weight_logs gate guaranteed
  // insufficient_data forever for them.
  //
  // Reconciliation rule:
  //  - Always start from weight_logs (daily / wearable signal, the
  //    cleanest source when present).
  //  - If we have < 4 weight_logs in the last 14 days, pull the
  //    latest 2 weekly_check_ins.weight_lbs and merge them in as
  //    synthetic datapoints (dated to week_start). Daily wins on
  //    date collision so we never overwrite a wearable read with a
  //    self-report.
  //  - Relaxed gate: proceed if combined sources give >= 2
  //    datapoints spanning >= 10 days. Old rule (4+4) still preferred
  //    for the cleanest read but we no longer block on it.
  // -----------------------------------------------------------------
  let mergedWeights: { date: string; weight_lbs: number; source: string }[] =
    (weights ?? []).map((w: any) => ({ date: w.date, weight_lbs: Number(w.weight_lbs), source: "daily" }));
  if (mergedWeights.length < 4) {
    const { data: recentWeekly } = await supabase
      .from("weekly_check_ins")
      .select("week_start, weight_lbs")
      .eq("client_id", client.id)
      .not("weight_lbs", "is", null)
      .order("week_start", { ascending: false })
      .limit(2);
    const haveDates = new Set(mergedWeights.map((w) => w.date));
    for (const wk of recentWeekly ?? []) {
      if (haveDates.has(wk.week_start)) continue;
      mergedWeights.push({ date: wk.week_start, weight_lbs: Number(wk.weight_lbs), source: "weekly" });
    }
    mergedWeights.sort((a, b) => a.date.localeCompare(b.date));
  }

  const currentWindow = mergedWeights.filter((w) => w.date >= cutoffD7);
  const priorWindow = mergedWeights.filter((w) => w.date < cutoffD7);
  const totalPoints = mergedWeights.length;
  const spanDays = totalPoints >= 2
    ? Math.round((new Date(mergedWeights[totalPoints - 1].date).getTime() - new Date(mergedWeights[0].date).getTime()) / 86400_000)
    : 0;
  const cleanGate = currentWindow.length >= 4 && priorWindow.length >= 4;
  const relaxedGate = totalPoints >= 2 && spanDays >= 10 && currentWindow.length >= 1 && priorWindow.length >= 1;

  if (!cleanGate && !relaxedGate) {
    await insertAdjustmentRow(supabase, client.id, {
      decision: "insufficient_data",
      notes: `weights_thin: total=${totalPoints} span=${spanDays}d current=${currentWindow.length} prior=${priorWindow.length}`,
      rolling_weight_avg_lbs: avg(currentWindow.map((w) => w.weight_lbs)),
      prior_weight_avg_lbs: avg(priorWindow.map((w) => w.weight_lbs)),
    });
    return {
      kind: "insufficient_data",
      summary: { reason: "thin_weight_data", current: currentWindow.length, prior: priorWindow.length, total: totalPoints },
    };
  }

  const currentAvg = avg(currentWindow.map((w) => w.weight_lbs))!;
  const priorAvg = avg(priorWindow.map((w) => w.weight_lbs))!;
  const actualDelta = round2(currentAvg - priorAvg);
  const targetDelta = Number(currentMacros.weekly_weight_target_lbs ?? 0);

  // ---------------------------------------------------------------
  // 3. Pull last 7 days of daily_checkins → adherence pct.
  //    yes=100, mostly=70, no=30. Average across all reported days.
  // ---------------------------------------------------------------
  const { data: checkins, error: cErr } = await supabase
    .from("daily_checkins")
    .select("date, nutrition_on_plan")
    .eq("client_id", client.id)
    .gte("date", cutoffD7);
  if (cErr) throw new Error("daily_checkins_query_failed: " + cErr.message);

  const adherenceScores = (checkins ?? [])
    .map((c) => {
      if (c.nutrition_on_plan === "yes") return 100;
      if (c.nutrition_on_plan === "mostly") return 70;
      if (c.nutrition_on_plan === "no") return 30;
      return null;
    })
    .filter((s): s is number => s != null);

  // P0-6: weekly-recap fallback for adherence. If we have < 3 daily
  // entries in the last 7 days (sparse daily signal), pull the latest
  // weekly_check_ins.adherence_nutrition_pct and use that. Daily wins
  // when both exist, the engine prefers higher-frequency signal.
  let adherencePct: number | null = adherenceScores.length > 0
    ? Math.round(adherenceScores.reduce((a, b) => a + b, 0) / adherenceScores.length)
    : null;
  let adherenceSource: "daily" | "weekly" | "none" = adherencePct != null ? "daily" : "none";
  if (adherenceScores.length < 3) {
    const { data: latestWeekly } = await supabase
      .from("weekly_check_ins")
      .select("adherence_nutrition_pct")
      .eq("client_id", client.id)
      .not("adherence_nutrition_pct", "is", null)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestWeekly?.adherence_nutrition_pct != null && adherencePct == null) {
      adherencePct = Math.round(Number(latestWeekly.adherence_nutrition_pct));
      adherenceSource = "weekly";
    }
  }

  // If neither daily nor weekly produced a value, treat as insufficient
  // data, but still log the row so the coach sees it.
  if (adherencePct == null) {
    await insertAdjustmentRow(supabase, client.id, {
      decision: "insufficient_data",
      notes: "no_daily_checkins_in_last_7_days",
      rolling_weight_avg_lbs: currentAvg,
      prior_weight_avg_lbs: priorAvg,
      actual_delta_lbs: actualDelta,
      target_delta_lbs: targetDelta,
    });
    return { kind: "insufficient_data", summary: { reason: "no_checkins" } };
  }

  // ---------------------------------------------------------------
  // 4. Decision tree
  // ---------------------------------------------------------------
  const goal = String(currentMacros.goal_kind ?? "");
  const isCutGoal = CUT_GOALS.has(goal);
  const isGainGoal = GAIN_GOALS.has(goal);
  const isMaintainGoal = MAINTAIN_GOALS.has(goal);

  // 4a. Adherence too low, flag the coach, never adjust. Adjusting
  //     macros on noisy data sends the wrong signal to the client.
  if (adherencePct < ADHERENCE_LOW_THRESHOLD) {
    const adjId = await insertAdjustmentRow(supabase, client.id, {
      decision: "low_adherence_flag_only",
      notes: `adherence ${adherencePct}% < ${ADHERENCE_LOW_THRESHOLD}%, coach review`,
      rolling_weight_avg_lbs: currentAvg,
      prior_weight_avg_lbs: priorAvg,
      actual_delta_lbs: actualDelta,
      target_delta_lbs: targetDelta,
      adherence_pct: adherencePct,
    });
    await notifyCoach(supabase, client, {
      kind: "macro_adjust_flag",
      title: `${client.name} is at ${adherencePct}% adherence`,
      body: `Macros held. Reach out: nutrition not on plan enough to read the weight trend.`,
      adjustment_id: adjId,
    });
    return {
      kind: "low_adherence",
      summary: { adherence_pct: adherencePct, actual_delta: actualDelta, target_delta: targetDelta },
    };
  }

  // 4b. Adherence is good enough to act. Now decide direction.
  let changeKind: "cut_macros" | "raise_macros" | "hold" = "hold";

  if (adherencePct >= ADHERENCE_HIGH_THRESHOLD) {
    // We have a clean signal. Compare actual vs target.
    // For maintain/recomp goals the band is centered at 0 (any meaningful
    // drift is "too fast"). For cut/gain goals we use the target as the
    // expected magnitude.
    const absActual = Math.abs(actualDelta);
    const absTarget = Math.abs(targetDelta);

    if (isMaintainGoal) {
      // Maintain: weight should be stable. If they're drifting more than
      // 0.5 lb/week either direction, nudge the opposite way.
      if (actualDelta < -0.5) changeKind = "raise_macros";        // losing too much, eat more
      else if (actualDelta > 0.5) changeKind = "cut_macros";      // gaining when we wanted maintain
      else changeKind = "hold";
    } else if (isCutGoal) {
      // We expect actualDelta to be negative (losing). Target is also negative.
      // Too slow = not losing fast enough = need to cut further.
      // Too fast = losing too fast = need to raise.
      if (absActual < absTarget * TARGET_HIT_BAND_LOW) changeKind = "cut_macros";
      else if (absActual > absTarget * TARGET_HIT_BAND_HIGH) changeKind = "raise_macros";
      else changeKind = "hold";
    } else if (isGainGoal) {
      // We expect actualDelta to be positive. Same logic, mirrored.
      if (absActual < absTarget * TARGET_HIT_BAND_LOW) changeKind = "raise_macros";
      else if (absActual > absTarget * TARGET_HIT_BAND_HIGH) changeKind = "cut_macros";
      else changeKind = "hold";
    } else {
      // Unknown goal, hold. (Shouldn't happen given the check constraint.)
      changeKind = "hold";
    }
  }
  // Else (70 <= adherence < 90): hold. The data isn't quite clean enough
  // to trust the direction; coach can review the row.

  // R9 fix: trajectory-aware stall response. The plain decision tree above
  // will keep cutting a cutter who's stalled, or hold a maintainer who is
  // stuck. Read the last two macro_adjustments rows; if BOTH were the same
  // cut/raise direction we're about to repeat, flip to a stimulus_change:
  //   cutter: refeed for one week (back to maintenance), notes "diet break"
  //   gainer: hold instead of raising again (let the body catch up)
  // This prevents the metabolic-grind pattern and gives the body a reset.
  if (changeKind === "cut_macros" || changeKind === "raise_macros") {
    const { data: priorAdjustments } = await supabase
      .from("macro_adjustments")
      .select("decision, ran_at")
      .eq("client_id", client.id)
      .order("ran_at", { ascending: false })
      .limit(2);
    const lastTwo = (priorAdjustments ?? []).map((r: any) => r.decision);
    const isStalledCutter = isCutGoal
      && changeKind === "cut_macros"
      && lastTwo.length >= 2
      && lastTwo.every((d: string) => d === "cut_macros");
    const isStalledGainer = isGainGoal
      && changeKind === "raise_macros"
      && lastTwo.length >= 2
      && lastTwo.every((d: string) => d === "raise_macros");
    if (isStalledCutter) {
      changeKind = "stalled_refeed" as any;  // computed below
    } else if (isStalledGainer) {
      changeKind = "hold";  // let the body catch up
    }
  }

  // ---------------------------------------------------------------
  // 5. Apply the decision
  // ---------------------------------------------------------------
  if (changeKind === "hold") {
    await insertAdjustmentRow(supabase, client.id, {
      decision: "hold",
      notes: adherencePct < ADHERENCE_HIGH_THRESHOLD
        ? `adherence ${adherencePct}%, in middle band, holding`
        : `on target: actual ${actualDelta} vs target ${targetDelta}`,
      rolling_weight_avg_lbs: currentAvg,
      prior_weight_avg_lbs: priorAvg,
      actual_delta_lbs: actualDelta,
      target_delta_lbs: targetDelta,
      adherence_pct: adherencePct,
    });
    return {
      kind: "hold",
      summary: { adherence_pct: adherencePct, actual_delta: actualDelta, target_delta: targetDelta },
    };
  }

  // changeKind is now "cut_macros", "raise_macros", or "stalled_refeed".
  // stalled_refeed: bring calories back to a maintenance estimate for one
  // week to break the plateau. Estimate maintenance by undoing 2 weeks of
  // cuts (i.e. add back 2× |CUT_KCAL_DELTA|) and keep protein steady.
  const isRefeed = (changeKind as string) === "stalled_refeed";
  const kcalDelta = isRefeed
    ? Math.abs(CUT_KCAL_DELTA) * 2
    : (changeKind === "cut_macros" ? CUT_KCAL_DELTA : RAISE_KCAL_DELTA);
  const proteinDelta = 0;  // protein unchanged in both directions per spec
  const carbsDelta = isRefeed
    ? Math.abs(CUT_CARBS_DELTA) * 2
    : (changeKind === "cut_macros" ? CUT_CARBS_DELTA : RAISE_CARBS_DELTA);
  const fatDelta = isRefeed
    ? Math.abs(CUT_FAT_DELTA) * 2
    : (changeKind === "cut_macros" ? CUT_FAT_DELTA : RAISE_FAT_DELTA);

  // Don't let macros go negative or absurdly low.
  const newKcal = Math.max(1000, Number(currentMacros.target_kcal) + kcalDelta);
  const newProtein = Math.max(60, Number(currentMacros.target_protein_g) + proteinDelta);
  const newCarbs = Math.max(50, Number(currentMacros.target_carbs_g) + carbsDelta);
  const newFat = Math.max(25, Number(currentMacros.target_fat_g) + fatDelta);

  // Approval-first coaches get the adjustment STAGED: new row sits
  // pending + not current, the old numbers stay live, nothing tells the
  // client, and the Monday macro queue carries Approve/Revise.
  const autoApply = ((globalThis as any).__coachAutoApply ?? {})[client.assigned_coach_id ?? client.coach_id] !== false;

  if (autoApply) {
    // Flip first, insert second: the unique partial index
    // (idx_client_macros_current) requires exactly one is_current=true per
    // client. This order keeps the constraint satisfied at every moment.
    const { error: flipErr } = await supabase
      .from("client_macros")
      .update({ is_current: false })
      .eq("id", currentMacros.id);
    if (flipErr) throw new Error("flip_current_failed: " + flipErr.message);
  }

  const { data: newMacroRow, error: insertMacroErr } = await supabase
    .from("client_macros")
    .insert({
      client_id: client.id,
      effective_from: isoDate(today),
      target_kcal: newKcal,
      target_protein_g: newProtein,
      target_carbs_g: newCarbs,
      target_fat_g: newFat,
      weekly_weight_target_lbs: currentMacros.weekly_weight_target_lbs,
      goal_kind: currentMacros.goal_kind,
      is_current: autoApply,
      adjustment_source: "auto_adjust",
      pending_coach_approval: !autoApply,
      notes: (autoApply ? "auto-applied: " : "staged for your approval: ") + (isRefeed
        ? `stalled trajectory after 2+ consecutive cuts, refeed week (back to maintenance) at ${adherencePct}% adherence. resume cut next week.`
        : `${changeKind} based on actual ${actualDelta} vs target ${targetDelta} at ${adherencePct}% adherence`),
    })
    .select("id")
    .single();
  if (insertMacroErr || !newMacroRow) {
    // Roll back the flip so we're not left with zero current rows.
    if (autoApply) {
      await supabase.from("client_macros").update({ is_current: true }).eq("id", currentMacros.id);
    }
    throw new Error("insert_new_macros_failed: " + (insertMacroErr?.message ?? "unknown"));
  }

  // CRITICAL SYNC: the client app (me-client) and the coach set-nutrition
  // panel both read nutrition_targets, NOT client_macros. Without this
  // upsert the engine announces new macros that the client can never see.
  // Approval-first mode: hold the sync until the coach approves (the
  // approve handler performs it).
  const { error: syncErr } = !autoApply ? { error: null } : await supabase
    .from("nutrition_targets")
    .upsert({
      client_id: client.id,
      calories: newKcal,
      protein_g: newProtein,
      carbs_g: newCarbs,
      fat_g: newFat,
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
  if (syncErr) console.warn("macro_engine.nutrition_targets_sync_failed", client.id, syncErr.message);

  const adjId = await insertAdjustmentRow(supabase, client.id, {
    decision: changeKind,
    notes: `auto-adjust: ${changeKind}, applied. coach can revise.`,
    rolling_weight_avg_lbs: currentAvg,
    prior_weight_avg_lbs: priorAvg,
    actual_delta_lbs: actualDelta,
    target_delta_lbs: targetDelta,
    adherence_pct: adherencePct,
    kcal_delta: kcalDelta,
    protein_g_delta: proteinDelta,
    carbs_g_delta: carbsDelta,
    fat_g_delta: fatDelta,
    new_macros_id: newMacroRow.id,
  });

  // R10 fix: branch coach + client copy on refeed week so the trajectory-aware
  // diet break reads as intentional coaching, not a generic raise.
  const coachActionLabel = isRefeed
    ? "diet break"
    : (changeKind === "cut_macros" ? "cut" : "raised");
  const coachBody = !autoApply
    ? `Pending your approval: ${newKcal}kcal / ${newProtein}p / ${newCarbs}c / ${newFat}f. Nothing reaches the client until you approve it in Macros.`
    : isRefeed
      ? `Refeed week (back to maintenance): ${newKcal}kcal / ${newProtein}p / ${newCarbs}c / ${newFat}f. Stalled after 2+ consecutive cuts at ${adherencePct}% adherence. Resume cut next week unless you revise.`
      : `Live now: ${newKcal}kcal / ${newProtein}p / ${newCarbs}c / ${newFat}f. Actual ${actualDelta} vs target ${targetDelta}. Tap to revise.`;
  await notifyCoach(supabase, client, {
    kind: isRefeed ? "macro_adjust_refeed" : "macro_adjust_applied",
    title: `Macros ${coachActionLabel} for ${client.name} (auto)`,
    body: coachBody,
    adjustment_id: adjId,
  });

  // Tell the client their macros moved (skip entirely in approval-first
  // mode: nothing changed for them yet). No coach names in copy; each
  // deployment carries its own brand.
  try {
    if (!autoApply) throw { skip: true };
    const clientNotifBody = isRefeed
      ? "your macros for this week are a refeed (back to maintenance). this is on purpose, it breaks the plateau. open nutrition to see them."
      : "your macros for this week are live. open the nutrition tab to see them.";
    const { error: clientNotifErr } = await supabase.from("notifications").insert({
      client_id: client.id,
      kind: isRefeed ? "macros_refeed" : "macros_updated",
      title: isRefeed ? "refeed week" : "macros updated",
      body: clientNotifBody,
      link_path: "/nutrition",
    });
    if (clientNotifErr) {
      console.warn("macro_engine.client_notif_insert_failed", client.id, clientNotifErr.message);
    }
  } catch (notifErr) {
    if (!(notifErr as any)?.skip) {
      console.warn("macro_engine.client_notif_threw", client.id, (notifErr as Error)?.message ?? notifErr);
    }
  }

  return {
    kind: "change",
    summary: {
      direction: changeKind,
      adherence_pct: adherencePct,
      actual_delta: actualDelta,
      target_delta: targetDelta,
      new_kcal: newKcal,
      new_protein_g: newProtein,
      new_carbs_g: newCarbs,
      new_fat_g: newFat,
    },
  };
}

// =============================================================================
// Helpers
// =============================================================================

interface AdjustmentRow {
  decision:
    | "cut_macros" | "raise_macros" | "hold"
    | "insufficient_data" | "low_adherence_flag_only"
    | "stalled_refeed";
  notes?: string;
  rolling_weight_avg_lbs?: number | null;
  prior_weight_avg_lbs?: number | null;
  actual_delta_lbs?: number | null;
  target_delta_lbs?: number | null;
  adherence_pct?: number | null;
  kcal_delta?: number;
  protein_g_delta?: number;
  carbs_g_delta?: number;
  fat_g_delta?: number;
  new_macros_id?: string | null;
}

async function insertAdjustmentRow(
  supabase: SupabaseClient,
  clientId: string,
  row: AdjustmentRow,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("macro_adjustments")
    .insert({
      client_id: clientId,
      decision: row.decision,
      notes: row.notes ?? null,
      rolling_weight_avg_lbs: row.rolling_weight_avg_lbs ?? null,
      prior_weight_avg_lbs: row.prior_weight_avg_lbs ?? null,
      actual_delta_lbs: row.actual_delta_lbs ?? null,
      target_delta_lbs: row.target_delta_lbs ?? null,
      adherence_pct: row.adherence_pct ?? null,
      kcal_delta: row.kcal_delta ?? 0,
      protein_g_delta: row.protein_g_delta ?? 0,
      carbs_g_delta: row.carbs_g_delta ?? 0,
      fat_g_delta: row.fat_g_delta ?? 0,
      new_macros_id: row.new_macros_id ?? null,
    })
    .select("id")
    .single();
  if (error) {
    console.error("macro_engine.adjustment_insert_failed", clientId, error.message);
    return null;
  }
  return data?.id ?? null;
}

interface NotifyArgs {
  kind: string;
  title: string;
  body: string;
  adjustment_id: string | null;
}

async function notifyCoach(
  supabase: SupabaseClient,
  client: ClientRow,
  args: NotifyArgs,
): Promise<void> {
  // Coach lookup: assigned_coach_id (multi-coach world) wins over coach_id
  // (legacy single-coach world). If neither is set, fall back to ANY active
  // coach so the notification doesn't disappear.
  let coachId = client.assigned_coach_id ?? client.coach_id ?? null;
  if (!coachId) {
    const { data: anyCoach } = await supabase
      .from("coaches")
      .select("id")
      .eq("active", true)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    coachId = anyCoach?.id ?? null;
  }

  // Try to insert a notifications row (existing table, see migration
  // 20260527150000_food_log_extensions.sql). If the table is unavailable
  // for any reason, fall back to an event log entry so we never lose the
  // coach signal.
  let notified = false;
  if (coachId) {
    const { error } = await supabase.from("notifications").insert({
      client_id: client.id,
      coach_id: coachId,
      kind: args.kind,
      title: args.title,
      body: args.body,
      link_path: args.adjustment_id ? `/coach/macros?adjustment=${args.adjustment_id}` : "/coach/macros",
    });
    if (!error) {
      notified = true;
      // Stamp coach_notified_at on the audit row so we know the coach got it.
      if (args.adjustment_id) {
        await supabase
          .from("macro_adjustments")
          .update({ coach_notified_at: new Date().toISOString() })
          .eq("id", args.adjustment_id);
      }
    } else {
      console.warn("macro_engine.notifications_insert_failed", error.message);
    }
  }

  // Always log the event regardless of notifications success.
  await logEvent(supabase, "macro_engine.coach_notified", {
    client_id: client.id,
    coach_id: coachId,
    props: {
      kind: args.kind,
      title: args.title,
      adjustment_id: args.adjustment_id,
      notifications_row_written: notified,
    },
  });
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  return round2(sum / nums.length);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}
