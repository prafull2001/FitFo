// Edge function: nutrition-generate
//
// Generates macro/water/step targets for a client. Output frames everything
// as the coach's work, NO AI/model/algorithm mention anywhere user-facing.
//
// Triggers:
//   - intake          → first targets after the intake quiz
//   - weekly_review   → adapt based on weight trend + adherence
//   - manual          → coach hits a "regenerate" button
//
// Body: { client_id, trigger }
// Returns: { nutrition_generation_id, status, targets }
//
// Auth: service-role bearer OR coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";
import { sanitizeCoachVoice, containsAiLeak } from "../_shared/voice.js";

const MODEL = "claude-sonnet-4-5";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const authHeader = req.headers.get("authorization") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = authHeader === `Bearer ${serviceRoleKey}`;
  const isCoach = !requireCoach(req);
  if (!isService && !isCoach) return json({ error: "unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}
  if (!body.client_id) return json({ error: "client_id_required" }, 400);
  const trigger = ["intake", "weekly_review", "manual", "retry"].includes(body.trigger) ? body.trigger : "manual";

  const [{ data: client }, { data: intake }, { data: weight }, { data: existing }, { data: weekPlan }] = await Promise.all([
    supabase.from("clients").select("*").eq("id", body.client_id).maybeSingle(),
    supabase.from("intake_responses").select("*").eq("client_id", body.client_id).order("completed_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("weight_trend").select("date, weight_lbs, rolling_7day_lbs").eq("client_id", body.client_id).order("date", { ascending: false }).limit(30),
    supabase.from("nutrition_targets").select("*").eq("client_id", body.client_id).maybeSingle(),
    // The client's "plan your week" diet constraints (travel, eating out, events).
    supabase.from("weekly_plans").select("week_start, days_diet_constraint, diet_notes, week_notes").eq("client_id", body.client_id).order("week_start", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!client) return json({ error: "client_not_found" }, 404);

  // Weight trend signal for weekly adaptation
  let weightSignal: any = null;
  if (trigger === "weekly_review" && weight && weight.length >= 14) {
    const lastWk  = weight.slice(0, 7).map((w: any) => w.weight_lbs).filter(Boolean);
    const prevWk  = weight.slice(7, 14).map((w: any) => w.weight_lbs).filter(Boolean);
    if (lastWk.length && prevWk.length) {
      const avgLast = lastWk.reduce((a: number, b: number) => a + b, 0) / lastWk.length;
      const avgPrev = prevWk.reduce((a: number, b: number) => a + b, 0) / prevWk.length;
      weightSignal = { delta_lbs: +(avgLast - avgPrev).toFixed(2), avg_last: avgLast, avg_prev: avgPrev };
    }
  }

  const inputSnapshot = { client, intake, weight_signal: weightSignal, existing, trigger, weekly_plan: (trigger === "weekly_review" ? (weekPlan ?? null) : null) };

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  let result;
  if (apiKey) {
    try {
      result = await generateWithClaude(apiKey, inputSnapshot);
    } catch (e) {
      // Transient AI failure (e.g. 429 at scale): do NOT write a generation row
      // so the client stays queued for the next cron pass instead of getting a
      // silent generic template. Caller (cron mapPool / SPA) handles non-ok.
      console.error("nutrition_generate_ai_unavailable", (e as any)?.message ?? e);
      return json({ error: "ai_unavailable" }, 503);
    }
  } else {
    result = generateTemplate(inputSnapshot);
  }

  if (containsAiLeak(result.coachSummary)) {
    console.warn("ai_leak_detected_nutrition", { client_id: body.client_id, trigger });
  }
  result.coachSummary = sanitizeCoachVoice(result.coachSummary);

  const status = trigger === "intake" ? "applied" : "pending_review";
  const { data: gen, error } = await supabase
    .from("nutrition_generations")
    .insert({
      client_id: body.client_id,
      trigger,
      input_snapshot: inputSnapshot,
      output_targets: result.targets,
      rationale_internal: result.rationale,
      coach_summary: result.coachSummary,
      model: apiKey ? MODEL : "template_fallback",
      status,
      applied_at: status === "applied" ? new Date().toISOString() : null,
    })
    .select("id, status")
    .single();
  if (error) { console.error("nutrition_generation_insert_failed", error.message); return json({ error: "save_failed" }, 500); }

  // If applied, write targets to nutrition_targets (the live source for the SPA).
  // 2026-06-04: column is named `steps`, not `steps_target`. Previously this
  // upsert was 42703-ing silently in prod: every nutrition_generations row
  // marked 'applied' while the actual targets table stayed empty, so clients
  // never saw their macros. Surface any future upsert error to the caller
  // instead of swallowing it.
  if (status === "applied") {
    const { error: ntError } = await supabase.from("nutrition_targets").upsert({
      client_id: body.client_id,
      protein_g: result.targets.protein_g,
      carbs_g: result.targets.carbs_g,
      fat_g: result.targets.fat_g,
      calories: result.targets.calories,
      water_oz: result.targets.water_oz,
      steps: result.targets.steps_target,
      approach: result.coachSummary ?? null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    if (ntError) {
      console.error("nutrition_targets_upsert_failed", ntError);
      return json({ error: "nutrition_targets_upsert_failed" }, 500);
    }

    // P1-38: bootstrap a client_macros baseline so the weekly macro engine has
    // a row to adjust. Nothing else reliably creates the first client_macros
    // row (admin set-nutrition and demo-advance only), so a brand-new group
    // client who never has nutrition set by hand would never enter the engine.
    // Only create when no current row exists, so we never clobber a coach
    // override or an auto-adjusted target. adjustment_source must be one of the
    // CHECK-allowed values (coach_initial/coach_override/auto_adjust/client_request).
    const { data: existingMacros } = await supabase
      .from("client_macros")
      .select("id")
      .eq("client_id", body.client_id)
      .eq("is_current", true)
      .maybeSingle();
    if (!existingMacros) {
      const { error: cmError } = await supabase.from("client_macros").insert({
        client_id: body.client_id,
        target_kcal: result.targets.calories,
        target_protein_g: result.targets.protein_g,
        target_carbs_g: result.targets.carbs_g,
        target_fat_g: result.targets.fat_g,
        weekly_weight_target_lbs: typeof result.targets.weekly_weight_target_lbs === "number"
          ? result.targets.weekly_weight_target_lbs : 0,
        is_current: true,
        adjustment_source: "coach_initial",
      });
      if (cmError) console.error("client_macros_bootstrap_failed", cmError.message);
    }
  }

  return json({
    nutrition_generation_id: gen.id,
    status: gen.status,
    targets: result.targets,
    coach_summary: result.coachSummary,
  }, 200);
});

// ----------------------------------------------------------------------------
async function generateWithClaude(apiKey: string, snapshot: any) {
  const system = `You are Jacob and Nuno setting macro/water/step targets for a client. Write coach-voice notes: short, direct, lowercase casual, first-person plural "we"/"us"/"our", second-person "you". No em or en dashes.

CRITICAL: NEVER use the words "AI", "generated", "algorithm", "model", "automated", "machine".

WEEKLY DIET PLAN: if snapshot.weekly_plan is present, the client told us which days are hard for eating (days_diet_constraint) and why (diet_notes / week_notes: travel, eating out, events). Do NOT cut their macro targets because of it. Instead, in coach_summary add ONE short, specific, practical line for those days (flexible swaps, hit protein first, keep steps up, pick the smart option). Keep the actual targets driven by goal + weight trend.

Output ONLY valid JSON:
{
  "targets": {
    "protein_g": number,
    "carbs_g": number,
    "fat_g": number,
    "calories": number,
    "water_oz": number,
    "steps_target": number
  },
  "coach_summary": "2-3 sentence note in our joint coach voice (we/us/our) on what changed + what to focus on. NO AI mention.",
  "rationale": "internal reasoning, the coaches won't see this"
}`;

  const user = `Client snapshot:\n${JSON.stringify({
    goal: snapshot.client?.goal_statement,
    intake: snapshot.intake,
    weight_signal: snapshot.weight_signal,
    existing_targets: snapshot.existing,
    trigger: snapshot.trigger,
    weekly_plan: snapshot.weekly_plan,
  }, null, 2)}`;

  // Retry-with-backoff. At 500 clients the Sunday cron bursts past Anthropic's
  // rate limit; a raw 429 used to fall through to a silent generic template.
  // Now: retry transient 429/5xx, and if still failing THROW so the caller does
  // NOT write a generation row (the client stays queued for the next pass).
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const backoff = (a: number) => Math.min(8000, 2000 * Math.pow(2, a));
  let lastErr: any = null;
  for (let attempt = 0; attempt <= 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    let r: Response;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, max_tokens: 1000, system, messages: [{ role: "user", content: user }] }),
        signal: ctrl.signal,
      });
    } catch (e) {
      lastErr = e; clearTimeout(timer);
      if (attempt === 3) break;
      await sleep(backoff(attempt)); continue;
    }
    clearTimeout(timer);
    if (r.status === 429 || r.status === 529 || r.status >= 500) {
      lastErr = new Error(`anthropic_${r.status}`);
      if (attempt === 3) break;
      const ra = parseInt(r.headers.get("retry-after") || "", 10);
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 30000) : backoff(attempt));
      continue;
    }
    if (!r.ok) throw new Error(`anthropic_${r.status}`); // non-retryable 4xx
    const j = await r.json();
    const text = j?.content?.[0]?.text ?? "";
    let parsed: any = null;
    try {
      const m = text.match(/\{[\s\S]*\}/);
      parsed = m ? JSON.parse(m[0]) : null;
    } catch (e) { console.error("nutrition_parse_error", e); }
    // True parse failure of a 200 body: fall back to the formula, flagged.
    if (!parsed?.targets) return { ...generateTemplate(snapshot), _source: "template_fallback" };
    return {
      targets: parsed.targets,
      rationale: parsed.rationale ?? null,
      coachSummary: parsed.coach_summary ?? null,
    };
  }
  // Retries exhausted on a transient error: throw, do not silently template.
  throw lastErr || new Error("anthropic_unavailable");
}

function generateTemplate(snapshot: any) {
  const intake = snapshot.intake ?? {};
  const weightLbs = intake.weight_lbs ?? snapshot.client?.baseline?.weight_lbs ?? 175;
  const sex = (intake.sex ?? "male").toLowerCase();
  const age = intake.age ?? 30;
  const heightIn = intake.height_in ?? (sex === "female" ? 64 : 70);
  const sessionsPerWeek = intake.sessions_per_week ?? 4;
  const goal = (intake.primary_goal ?? snapshot.client?.goal_statement ?? "").toLowerCase();

  // Mifflin-St Jeor BMR
  const weightKg = weightLbs * 0.4536;
  const heightCm = heightIn * 2.54;
  const bmr = sex === "female"
    ? (10 * weightKg + 6.25 * heightCm - 5 * age - 161)
    : (10 * weightKg + 6.25 * heightCm - 5 * age + 5);

  // Activity multiplier from sessions/week
  const activity = sessionsPerWeek >= 5 ? 1.55 : sessionsPerWeek >= 3 ? 1.45 : 1.35;
  let maintenance = Math.round(bmr * activity);

  // Anchor maintenance to the client's SELF-REPORTED real-world intake when they
  // gave a believable number plus what it did to their weight. ~3500 kcal/lb, so
  // a rate of R lb/week ≈ R*500 kcal/day above (gain) or below (lose) maintenance.
  // Empirical beats the formula, but blend 70/30 toward self-report so one bad
  // estimate can't produce a wild target.
  const reportedIntake = Number(intake.estimated_daily_calories) || 0;
  const intakeEffect = intake.daily_intake_weight_effect;
  const intakeRate = Number(intake.weight_change_rate_lbs_per_week) || 0;
  if (reportedIntake >= 1000 && reportedIntake <= 6000 && intakeEffect) {
    let est = reportedIntake;
    if (intakeEffect === "gain") est = reportedIntake - Math.round(intakeRate * 500);
    else if (intakeEffect === "lose") est = reportedIntake + Math.round(intakeRate * 500);
    if (est >= 1200 && est <= 5000) maintenance = Math.round(est * 0.7 + maintenance * 0.3);
  }
  let calories = maintenance;

  // Goal adjustment
  const isFatLoss = goal.includes("fat") || goal.includes("lose") || goal.includes("cut");
  const isMuscle  = goal.includes("muscle") || goal.includes("gain") || goal.includes("bulk");
  if (isFatLoss) calories -= 400;
  else if (isMuscle) calories += 250;

  // Weekly weight-trend adjustment
  if (snapshot.weight_signal) {
    const d = snapshot.weight_signal.delta_lbs;
    if (isFatLoss) {
      // Aim for ~0.5 to 1 lb/wk loss
      if (d > -0.2) calories -= 150;   // too slow / gaining → cut more
      if (d < -1.5) calories += 150;   // losing too fast → add back
    } else if (isMuscle) {
      if (d < 0.2)  calories += 150;
      if (d > 0.75) calories -= 100;
    }
  }

  // Macros: protein 1g/lb, fat ~0.35g/lb, rest from carbs
  const proteinG = Math.round(weightLbs * 1.0);
  const fatG     = Math.round(weightLbs * 0.35);
  const carbsG   = Math.max(80, Math.round((calories - proteinG * 4 - fatG * 9) / 4));
  const waterOz  = Math.round(weightLbs * 0.6);
  const stepsTarget = isFatLoss ? 10000 : 8000;

  let coachSummary;
  if (snapshot.trigger === "intake") {
    coachSummary = `Hey, Jacob and Nuno here. Your starting targets are dialed to ${isFatLoss ? "a slow, sustainable deficit" : isMuscle ? "a controlled surplus" : "maintenance for now"}. Hit your protein (${proteinG}g) every day. We'll tune from here once we see two weeks of data.`;
  } else if (snapshot.weight_signal) {
    const d = snapshot.weight_signal.delta_lbs;
    coachSummary = `Week over week you moved ${d > 0 ? "+" : ""}${d} lbs. ${isFatLoss && d > -0.2 ? "We're tightening calories a touch." : isFatLoss && d < -1.5 ? "We're easing the deficit, that was a bit too fast." : isMuscle && d < 0.2 ? "Bumping calories up to push growth." : "Holding the line."} Protein stays ${proteinG}g.`;
  } else {
    coachSummary = `Targets refreshed. Protein ${proteinG}g, water ${waterOz}oz, steps ${stepsTarget}. Stay locked in.`;
  }

  return {
    targets: {
      protein_g: proteinG,
      carbs_g: carbsG,
      fat_g: fatG,
      calories,
      water_oz: waterOz,
      steps_target: stepsTarget,
    },
    rationale: `Template fallback. BMR ${Math.round(bmr)}, activity ${activity}, goal adj applied. Weight signal: ${JSON.stringify(snapshot.weight_signal)}.`,
    coachSummary,
  };
}
