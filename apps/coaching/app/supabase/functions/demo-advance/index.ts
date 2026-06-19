// Edge function: demo-advance
//
// Time-travel control for the demo coach account. Lets Jacob + Nuno walk the
// real weekly cycle on the seeded demo cohort: advance a day (new check-ins +
// weigh-ins) or a week (fresh progression suggestions, macro reviews, and
// weekly flags to approve), so they can go through the actual process end to
// end before finalizing the master programs.
//
// HARD SAFETY: every write is scoped to clients where is_test = true AND
// coach_id = the calling coach, and the caller must be an is_demo coach. It can
// never touch a real client row.
//
// Auth: X-Coach-Passcode (DB passcode hash). Body: { step: "day"|"week"|"reset" }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { coachByPasscodeHash } from "../_shared/auth.js";

const ri = (a: number, b: number) => Math.floor(a + Math.random() * (b - a + 1));
const rf = (a: number, b: number) => Math.round((a + Math.random() * (b - a)) * 10) / 10;
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
const shuffle = <T>(arr: T[]): T[] => arr.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map((p) => p[1]);

function mondayISO(d: Date): string {
  const x = new Date(d);
  const day = (x.getUTCDay() + 6) % 7; // 0 = Monday
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const coach = await coachByPasscodeHash(supabase, req);
  if (!coach) return json({ error: "unauthorized" }, 401);

  const { data: coachRow } = await supabase
    .from("coaches").select("id, is_demo").eq("id", coach.id).maybeSingle();
  if (!coachRow?.is_demo) return json({ error: "not_a_demo_account" }, 403);

  const body = await req.json().catch(() => ({}));
  const step = body.step === "day" ? "day" : body.step === "reset" ? "reset" : "week";

  // Demo cohort only. is_test=true is the unbreakable guard.
  const { data: clients, error: cErr } = await supabase
    .from("clients")
    .select("id, tier, baseline")
    .eq("coach_id", coach.id)
    .eq("is_test", true);
  if (cErr) return json({ error: "clients_query_failed", detail: cErr.message }, 500);
  const ids = (clients ?? []).map((c) => c.id);
  if (!ids.length) return json({ error: "no_demo_clients" }, 400);

  const coached = (clients ?? []).filter((c) => ["solo", "solo_calls", "group"].includes(c.tier));
  const startWeight = (c: any) => Number(c?.baseline?.weight_lbs) || ri(150, 230);

  const out: Record<string, number> = {};

  // ---- DAY: new check-in + weigh-in for today ----
  if (step === "day") {
    const today = new Date().toISOString().slice(0, 10);
    await supabase.from("daily_checkins").delete().in("client_id", ids).eq("date", today);
    await supabase.from("weight_logs").delete().in("client_id", ids).eq("date", today);
    const checkins = (clients ?? []).map((c) => ({
      client_id: c.id, date: today,
      // both are text enums, not booleans
      workout_completed: pick(["yes", "yes", "modified", "skipped"]),
      nutrition_on_plan: pick(["yes", "mostly", "mostly", "no"]),
      mood: ri(3, 5), energy: ri(3, 5), sleep_quality: ri(3, 5),
      weight: rf(startWeight(c) - 4, startWeight(c) + 1),
      submitted_at: new Date().toISOString(), morning_completed_at: new Date().toISOString(),
    }));
    const weights = (clients ?? []).map((c) => ({
      client_id: c.id, date: today, weight_lbs: rf(startWeight(c) - 4, startWeight(c) + 1),
      created_at: new Date().toISOString(),
    }));
    const r1 = await supabase.from("daily_checkins").insert(checkins);
    const r2 = await supabase.from("weight_logs").insert(weights);
    if (r1.error) return json({ error: "checkin_insert_failed", detail: r1.error.message }, 500);
    out.check_ins = checkins.length;
    out.weigh_ins = r2.error ? 0 : weights.length;
    return json({ ok: true, step, ...out }, 200);
  }

  // ---- WEEK / RESET: rebuild the approval queues for a fresh week ----
  // Clear the prior demo pending items so they don't pile up (test clients only).
  await supabase.from("program_change_suggestions").delete().in("client_id", ids).eq("status", "pending");
  await supabase.from("weekly_review_flags").delete().in("client_id", ids);
  const { data: pendMacros } = await supabase
    .from("client_macros").select("id").in("client_id", ids).eq("pending_coach_approval", true);
  const pendIds = (pendMacros ?? []).map((m) => m.id);
  if (pendIds.length) {
    await supabase.from("macro_adjustments").delete().in("new_macros_id", pendIds);
    await supabase.from("client_macros").delete().in("id", pendIds);
  }

  if (step === "reset") {
    return json({ ok: true, step, cleared_suggestions: true, cleared_macros: pendIds.length }, 200);
  }

  // active program per coached client (for the suggestion's program_id)
  const { data: progs } = await supabase
    .from("programs").select("id, client_id, status")
    .in("client_id", coached.map((c) => c.id))
    .in("status", ["active", "draft"]);
  const progByClient: Record<string, string> = {};
  for (const p of (progs ?? [])) if (!progByClient[p.client_id]) progByClient[p.client_id] = p.id;

  const EXES = ["Barbell Back Squat", "Bench Press", "Romanian Deadlift", "Barbell Row", "Overhead Press", "Lat Pulldown", "Leg Press", "Incline Dumbbell Press"];
  const nowIso = new Date().toISOString();

  // 1) progression suggestions
  const sugg: any[] = [];
  for (const c of coached) {
    const progId = progByClient[c.id];
    if (!progId) continue;
    if (Math.random() < 0.65 && sugg.length < 14) {
      const ex = pick(EXES);
      const heavy = /squat|deadlift|leg press|romanian/i.test(ex);
      const w = heavy ? ri(185, 315) : /bench|press|row|pulldown/i.test(ex) ? ri(95, 205) : ri(25, 90);
      const inc = heavy ? 10 : 5;
      const rpe = rf(6.5, 8.5);
      const newLoad = w + inc, newReps = 5, newRpe = 8, sets = 4;
      sugg.push({
        client_id: c.id, coach_id: coach.id, program_id: progId, kind: "progression",
        dedupe_key: `${c.id}:progression:demoadv:${Date.now()}`,
        summary: `${ex}: cleared the top of the rep range two sessions in a row, time to add load.`,
        changes: [{
          exercise: ex, action: "add_load",
          // structured fields the coach can edit before approving
          set_count: sets, reps: newReps, load_lbs: newLoad, rpe: newRpe,
          from: `${w} lb x 9 @ RPE ${rpe}`,
          to: `${newLoad} lb x ${newReps} @ RPE ${newRpe}`,
          reason: `hit 9 reps (top of the 5-9 range) at RPE ${rpe} two sessions running, double progression says add load`,
        }],
        payload: {}, status: "pending", created_at: nowIso,
      });
    }
  }
  if (sugg.length) {
    const r = await supabase.from("program_change_suggestions").insert(sugg);
    out.progression_reviews = r.error ? 0 : sugg.length;
  } else out.progression_reviews = 0;

  // 2) macro reviews (group / solo_calls weight-goal clients)
  const macroClients = shuffle(coached.filter((c) => ["group", "solo_calls"].includes(c.tier))).slice(0, 6);
  let macroCount = 0;
  for (const c of macroClients) {
    const gk = pick(["cut", "lean_gain", "maintain"]);
    const raise = Math.random() < 0.5;
    const kcal = ri(1900, 2700);
    const dk = raise ? ri(80, 160) : -ri(80, 160);
    const macId = crypto.randomUUID();
    const ins = await supabase.from("client_macros").insert({
      id: macId, client_id: c.id, effective_from: new Date().toISOString().slice(0, 10),
      target_kcal: kcal + dk, target_protein_g: ri(150, 220),
      target_carbs_g: Math.max(80, ri(180, 320) + Math.round(dk / 4)), target_fat_g: ri(55, 90),
      weekly_weight_target_lbs: gk === "cut" ? -1 : gk === "lean_gain" ? 0.5 : 0,
      goal_kind: gk, is_current: false, adjustment_source: "auto_adjust",
      pending_coach_approval: true, created_at: nowIso,
    });
    if (ins.error) continue;
    await supabase.from("macro_adjustments").insert({
      client_id: c.id, ran_at: nowIso,
      rolling_weight_avg_lbs: rf(startWeight(c) - 6, startWeight(c) + 2),
      prior_weight_avg_lbs: rf(startWeight(c) - 4, startWeight(c) + 4),
      actual_delta_lbs: rf(-1.5, 1.2), target_delta_lbs: raise ? 0.5 : -1,
      adherence_pct: ri(70, 96), decision: raise ? "raise_macros" : "cut_macros",
      kcal_delta: dk, protein_g_delta: 0, carbs_g_delta: Math.round(dk / 4), fat_g_delta: 0,
      new_macros_id: macId,
      notes: raise ? "Weight stalled at high adherence, nudge calories up." : "Loss slower than target, small calorie cut.",
    });
    macroCount++;
  }
  out.macro_reviews = macroCount;

  // 3) weekly review flags (this week)
  const wk = mondayISO(new Date());
  const flagClients = shuffle(coached).slice(0, 7);
  const flags: any[] = [];
  for (const c of flagClients) {
    const kinds = shuffle(["adherence", "plateau", "rpe_drift", "quiz_want_more", "manual_ask"]).slice(0, ri(1, 2));
    for (const fk of kinds) {
      const reason = ({
        adherence: "Logged under 60 percent of sessions this week.",
        plateau: "Weight flat for 3 weeks at good adherence.",
        rpe_drift: "Average RPE climbing on the main lifts.",
        quiz_want_more: "Asked for more volume in the weekly check-in.",
        manual_ask: "Flagged a question for the coach.",
      } as Record<string, string>)[fk];
      flags.push({ client_id: c.id, week_start_date: wk, flag_kind: fk, flag_reason: reason, severity: ri(1, 3), created_at: nowIso });
    }
  }
  if (flags.length) {
    const r = await supabase.from("weekly_review_flags").insert(flags);
    out.weekly_flags = r.error ? 0 : flags.length;
  } else out.weekly_flags = 0;

  return json({ ok: true, step, ...out }, 200);
});
