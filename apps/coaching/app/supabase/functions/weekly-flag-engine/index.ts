// Edge function: weekly-flag-engine
//
// Sunday-night cron. Iterates all active Group Training clients and computes
// flag state per the 8 hard-flag rules from the tier proposal. Writes rows
// to weekly_review_flags. Coach Monday queue reads from there.
//
// PARKED: deploy only when MULTI_TIER_ENABLED flips to true per HOW_TO_SHIP.md.
//
// Cron registration: see HOW_TO_SHIP.md step 5 (Sunday 11pm UTC).
//
// Body: { week_start_date?: ISO date string, force?: boolean }
//   If week_start_date omitted, uses the upcoming Monday.
//   force=true re-runs even if a flag_engine_runs row exists for this week.
//
// Returns: { clients_processed, flags_created, duration_ms }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";
import { sendCoachEmail } from "../_shared/coach_email.js";
import { mapPool } from "../_shared/batch.js";

type FlagKind =
  | "rpe_drift"
  | "adherence"
  | "injury"
  | "equipment_change"
  | "plateau"
  | "quiz_stale"
  | "quiz_quitting"
  | "quiz_want_more"
  | "manual_ask";

interface DerivedFlag {
  kind: FlagKind;
  reason: string;
  severity: 1 | 2 | 3;
  metadata?: Record<string, unknown>;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Auth: cron secret (pg_cron) OR a coach passcode (manual rerun). It was
  // previously wide open, which let anyone trigger runs and burn the weekly
  // idempotency slot (R4 panel, Mara).
  const cronOk = !requireCronAuth(req);
  const coachOk = !requireCoach(req);
  if (!cronOk && !coachOk) return json({ error: "unauthorized" }, 401);

  if (!MULTI_TIER_ENABLED) {
    return json({ skipped: "multi_tier_not_enabled", clients_processed: 0, flags_created: 0 }, 200);
  }

  const startedAt = Date.now();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}
  const weekStartDate = body.week_start_date || nextMondayISO();

  // Idempotency: skip if already ran this week unless force=true
  if (!body.force) {
    const { data: existingRun } = await supabase
      .from("flag_engine_runs")
      .select("id, clients_processed, flags_created")
      .eq("week_start_date", weekStartDate)
      .maybeSingle();
    if (existingRun) {
      return json({
        skipped: "already_ran_this_week",
        week_start_date: weekStartDate,
        ...existingRun,
      });
    }
  }

  // Pull every active Group tier client
  const { data: clients, error: clientsErr } = await supabase
    .from("clients")
    .select("id, name, tier, archetype_id, last_coach_review_at")
    .eq("tier", "group")
    .is("paused_until", null);
  if (clientsErr) return json({ error: "client_query_failed", detail: clientsErr.message }, 500);

  let flagsCreated = 0;
  const errors: any[] = [];

  // Bounded concurrency: deriveFlagsForClient runs ~7 sub-queries per client;
  // a serial loop over the whole roster cannot finish at 500. (Parked behind
  // MULTI_TIER_ENABLED; hardened now so turning it on is safe.)
  await mapPool(clients ?? [], 8, async (client: any) => {
    try {
      const derived = await deriveFlagsForClient(supabase, client.id);
      for (const flag of derived) {
        const { error } = await supabase
          .from("weekly_review_flags")
          .upsert(
            {
              client_id: client.id,
              week_start_date: weekStartDate,
              flag_kind: flag.kind,
              flag_reason: flag.reason,
              severity: flag.severity,
              metadata: flag.metadata ?? {},
            },
            { onConflict: "client_id,week_start_date,flag_kind", ignoreDuplicates: false },
          );
        if (error) {
          errors.push({ client_id: client.id, flag_kind: flag.kind, error: error.message });
        } else {
          flagsCreated++;
        }
      }
    } catch (e) {
      errors.push({ client_id: client.id, error: String(e) });
    }
  });

  // Sunday digest: tell every active coach what Monday is waiting with
  // (logged-only until RESEND_API_KEY is configured).
  if (flagsCreated > 0) {
    sendCoachEmail(
      supabase,
      null,
      `Monday queue: ${flagsCreated} flag${flagsCreated === 1 ? "" : "s"} need your eyes`,
      `The Sunday review sweep flagged ${flagsCreated} item${flagsCreated === 1 ? "" : "s"} across ${clients?.length ?? 0} clients (plateaus, missed workouts, quitting risk). They are pinned to your Monday review queue in the app.`,
      "weekly_review",
    ).catch(() => {});
  }

  const durationMs = Date.now() - startedAt;
  await supabase.from("flag_engine_runs").insert({
    week_start_date: weekStartDate,
    clients_processed: clients?.length ?? 0,
    flags_created: flagsCreated,
    duration_ms: durationMs,
    errors,
  });

  return json({
    clients_processed: clients?.length ?? 0,
    flags_created: flagsCreated,
    duration_ms: durationMs,
    errors,
  });
});

// Derives flag rows for a single client by reading their recent training data.
async function deriveFlagsForClient(supabase: any, clientId: string): Promise<DerivedFlag[]> {
  const flags: DerivedFlag[] = [];

  const twoWeeksAgoIso = new Date(Date.now() - 14 * 86400_000).toISOString();
  const oneWeekAgoIso = new Date(Date.now() - 7 * 86400_000).toISOString();
  const oneWeekAgoDate = oneWeekAgoIso.slice(0, 10);

  // REWRITTEN (R3 panel, Mara): every detector below reads tables and
  // columns that actually exist. The previous version queried phantom
  // schema (client_checkins, preweek_quiz_responses, workout_logs.logged_at)
  // so no rule could ever fire in production.
  const [
    { data: logs },
    { data: sessions },
    { data: checkins },
    { data: weekly },
    { data: plan },
    { data: askEvents },
    { data: cycleRow },
  ] = await Promise.all([
    supabase.from("workout_logs")
      .select("created_at, rpe, session_id, exercise_name, weight_lbs, reps, completed")
      .eq("client_id", clientId)
      .gte("created_at", twoWeeksAgoIso)
      .order("created_at", { ascending: true }),
    supabase.from("workout_sessions")
      .select("id, completed_at")
      .eq("client_id", clientId)
      .not("completed_at", "is", null)
      .gte("completed_at", oneWeekAgoIso),
    supabase.from("daily_checkins")
      .select("date, soreness, notes, journal_tags")
      .eq("client_id", clientId)
      .gte("date", oneWeekAgoDate),
    supabase.from("weekly_check_ins")
      .select("week_start, what_did_not, next_week_focus")
      .eq("client_id", clientId)
      .gte("week_start", new Date(Date.now() - 10 * 86400_000).toISOString().slice(0, 10))
      .order("week_start", { ascending: false })
      .limit(1),
    supabase.from("weekly_plans")
      .select("week_start, days_unavailable_training, week_notes, diet_notes")
      .eq("client_id", clientId)
      .gte("week_start", oneWeekAgoDate)
      .order("week_start", { ascending: false })
      .limit(1),
    supabase.from("client_events")
      .select("created_at, kind")
      .eq("client_id", clientId)
      .in("kind", ["ask_coaches", "weekly_quiz_ask"])
      .gte("created_at", oneWeekAgoIso)
      .limit(1),
    supabase.from("client_cycles")
      .select("program_id, start_date, programs:program_id(sessions_per_week, weeks)")
      .eq("client_id", clientId)
      .order("cycle_number", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const recap = (weekly ?? [])[0] ?? null;
  const thisPlan = (plan ?? [])[0] ?? null;

  // Deload awareness: a planned submax / deload week reads as a plateau (and
  // can inflate RPE) for the WHOLE synchronized cohort at once, training the
  // coach to ignore the Monday queue. Two signals, either one suppresses:
  //  (1) the current program week's theme says deload/recover/taper/back-off
  //  (2) a real week-over-week load drop in the logged data (handled inside
  //      the plateau rule), which works even when the theme is left blank.
  let plannedDeloadWeek = false;
  const progWeeks = (cycleRow as any)?.programs?.weeks;
  const cycleStart = (cycleRow as any)?.start_date;
  if (Array.isArray(progWeeks) && progWeeks.length > 0 && cycleStart) {
    const started = new Date(String(cycleStart) + "T00:00:00Z").getTime();
    if (!Number.isNaN(started)) {
      const weekIdx = Math.max(0, Math.min(progWeeks.length - 1,
        Math.floor((Date.now() - started) / (7 * 86400_000))));
      const theme = String(progWeeks[weekIdx]?.theme ?? "").toLowerCase();
      if (/deload|recover|taper|back.?off|de-?load|unload/.test(theme)) plannedDeloadWeek = true;
    }
  }

  // 1. RPE drift: average logged RPE this week vs the week before, +1.5.
  const rpeThis = (logs ?? []).filter((s: any) => s.created_at >= oneWeekAgoIso && s.rpe != null);
  const rpeLast = (logs ?? []).filter((s: any) => s.created_at < oneWeekAgoIso && s.rpe != null);
  if (rpeThis.length >= 5 && rpeLast.length >= 5) {
    const avgThis = rpeThis.reduce((a: number, s: any) => a + Number(s.rpe), 0) / rpeThis.length;
    const avgLast = rpeLast.reduce((a: number, s: any) => a + Number(s.rpe), 0) / rpeLast.length;
    // Skip on a planned deload: prescribed RPE is intentionally different, so
    // a drift reading is noise, not a fatigue signal.
    if (!plannedDeloadWeek && avgThis - avgLast >= 1.5) {
      flags.push({
        kind: "rpe_drift",
        reason: `Same work feels harder: avg RPE ${avgLast.toFixed(1)} -> ${avgThis.toFixed(1)} week over week.`,
        severity: 2,
        metadata: { avg_this: avgThis, avg_last: avgLast },
      });
    }
  }

  // 2. Adherence: completed sessions last week vs the program's target.
  const targetPerWeek = Number((cycleRow as any)?.programs?.sessions_per_week) || 3;
  const doneLastWeek = (sessions ?? []).length;
  if (doneLastWeek === 0) {
    flags.push({ kind: "adherence", reason: `No workouts completed last week (program calls for ${targetPerWeek}).`, severity: 3 });
  } else if (targetPerWeek - doneLastWeek >= 2) {
    flags.push({ kind: "adherence", reason: `${doneLastWeek} of ${targetPerWeek} workouts completed last week.`, severity: 2 });
  }

  // 3. Injury: high soreness pattern or pain language in notes/recap.
  const PAIN_RE = /\b(pain|hurt|hurting|injur|tweak|pinch|strain|sharp)\b/i;
  const soreDays = (checkins ?? []).filter((c: any) => Number(c.soreness) >= 4).length;
  const painNote = (checkins ?? []).find((c: any) => PAIN_RE.test(c.notes ?? "")) ??
    (recap && PAIN_RE.test(recap.what_did_not ?? "") ? { notes: recap.what_did_not } : null);
  if (painNote) {
    flags.push({
      kind: "injury",
      reason: `Pain language in their own words: "${String(painNote.notes).slice(0, 120)}"`,
      severity: 3,
    });
  } else if (soreDays >= 3) {
    flags.push({ kind: "injury", reason: `Soreness rated 4+ on ${soreDays} days this week.`, severity: 2 });
  }

  // 4. Equipment / schedule change from the weekly plan quiz (weekly_plans).
  const planText = `${thisPlan?.week_notes ?? ""} ${thisPlan?.diet_notes ?? ""}`;
  const unavailable = Array.isArray(thisPlan?.days_unavailable_training) ? thisPlan.days_unavailable_training.length : 0;
  if (unavailable >= 3 || /\b(travel|traveling|hotel|no gym|vacation|out of town)\b/i.test(planText)) {
    flags.push({
      kind: "equipment_change",
      reason: unavailable >= 3
        ? `Only ${7 - unavailable} training days available this week per their plan.`
        : `Their week plan mentions travel or no gym access.`,
      severity: 2,
    });
  }

  // 5. Plateau: best e1RM across their 3 most-logged lifts shows no
  // improvement over 2 weeks despite enough sessions to expect some.
  const byExercise = new Map<string, any[]>();
  for (const l of (logs ?? [])) {
    if (!l.exercise_name || l.weight_lbs == null || !l.completed) continue;
    const arr = byExercise.get(l.exercise_name) ?? [];
    arr.push(l);
    byExercise.set(l.exercise_name, arr);
  }
  const top = Array.from(byExercise.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3)
    .filter(([, arr]) => arr.length >= 4);
  if (!plannedDeloadWeek && top.length >= 2 && (sessions ?? []).length >= 2) {
    const e1 = (w: number, r: number) => w * (1 + Math.min(r || 1, 12) / 30);
    let stalled = 0;
    let backedOff = 0;
    const stalledNames: string[] = [];
    for (const [name, arr] of top) {
      const first = arr.filter((l: any) => l.created_at < oneWeekAgoIso);
      const second = arr.filter((l: any) => l.created_at >= oneWeekAgoIso);
      if (first.length === 0 || second.length === 0) continue;
      const best = (xs: any[]) => Math.max(...xs.map((l: any) => e1(Number(l.weight_lbs), Number(l.reps))));
      const ratio = best(second) / best(first);
      // A meaningful load drop is a programmed back-off, not a plateau. Only
      // count a lift as stalled when it is roughly flat (in the plateau band).
      if (ratio < 0.94) { backedOff++; }
      else if (ratio <= 1.005) { stalled++; stalledNames.push(name); }
    }
    // If most tracked lifts dropped, this is a deload week even when the
    // program theme was left blank: suppress the plateau flag entirely.
    if (stalled >= 2 && backedOff < stalled) {
      flags.push({
        kind: "plateau",
        reason: `No e1RM progress in 2 weeks on ${stalledNames.join(" + ")}.`,
        severity: 2,
        metadata: { lifts: stalledNames },
      });
    }
  }

  // 6-8. Recap language signals (weekly_check_ins is the real quiz surface).
  const didNot = String(recap?.what_did_not ?? "");
  const focus = String(recap?.next_week_focus ?? "");
  if (/\b(boring|bored|tedious|stale|same thing|over it)\b/i.test(didNot)) {
    flags.push({ kind: "quiz_stale", reason: `Their recap: "${didNot.slice(0, 120)}"`, severity: 2 });
  }
  if (/\b(quit|quitting|pause|pausing|cancel|cancelling|canceling|not sure this is for me|waste of money)\b/i.test(didNot + " " + focus)) {
    flags.push({ kind: "quiz_quitting", reason: `Quitting language in their recap: "${(didNot + " " + focus).trim().slice(0, 120)}"`, severity: 3 });
  }
  if (/\b(more (feedback|help|check.?ins|attention)|hear from you|check in more)\b/i.test(focus)) {
    flags.push({ kind: "quiz_want_more", reason: `They asked for more contact: "${focus.slice(0, 120)}"`, severity: 2 });
  }

  // 9. Manual ask event.
  if ((askEvents ?? []).length > 0) {
    flags.push({ kind: "manual_ask", reason: "Client explicitly asked for coach input this week.", severity: 2 });
  }

  return flags;
}

// Returns the upcoming Monday's date as YYYY-MM-DD.
function nextMondayISO(): string {
  const now = new Date();
  const day = now.getUTCDay(); // 0=Sun, 1=Mon, ...
  const daysUntilMon = (8 - day) % 7 || 7;
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() + daysUntilMon);
  return monday.toISOString().slice(0, 10);
}
