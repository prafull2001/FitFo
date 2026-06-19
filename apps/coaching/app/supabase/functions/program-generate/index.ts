// Edge function: program-generate
//
// Generate a 4-week training program for a client. Output is structured JSON
// that the SPA renders as "jacob's programming." ZERO user-facing references
// to AI / generation / models, that framing only lives in code.
//
// Triggers:
//   - intake          → first program after the intake quiz
//   - weekly_review   → next week's program adapted from logs + review
//   - manual          → coach hit a "regenerate" button
//
// Body: { client_id, trigger, force?: boolean }
// Returns: { program_generation_id, status, program }
//
// Auth: service-role (called from stripe-webhook, intake-quiz, weekly cron,
// or a coach passcode-protected admin call).
//
// If ANTHROPIC_API_KEY isn't set yet, we fall back to a deterministic
// template generator so the flow still works end-to-end.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";
import { sanitizeCoachVoice, sanitizeCoachVoiceDeep, containsAiLeak } from "../_shared/voice.js";

const MODEL = "claude-sonnet-4-5";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Accept either service-role bearer or coach passcode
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

  // Pull client + active cycle + last intake + voice calibrations
  const [{ data: client }, { data: cycle }, { data: intake }, { data: voices }] = await Promise.all([
    supabase.from("clients").select("*").eq("id", body.client_id).maybeSingle(),
    supabase.from("client_cycles").select("*").eq("client_id", body.client_id).order("cycle_number", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("intake_responses").select("*").eq("client_id", body.client_id).order("completed_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("voice_calibration").select("*"),
  ]);
  if (!client) return json({ error: "client_not_found" }, 404);

  // Guard against the stripe-webhook fire-and-forget race: stripe fires
  // program-generate the moment checkout completes, but the client has not
  // filled out the intake yet. Without this guard we generate a generic
  // program off an empty intake row, then the SPA overwrites it after the
  // real intake submission. Skip cleanly when trigger=intake but the intake
  // is not actually complete; the intake-quiz function will re-fire this
  // endpoint once the client submits.
  if (trigger === "intake" && !client.intake_completed_at) {
    return json({ ok: true, skipped: true, reason: "intake_not_complete" }, 200);
  }

  // Coach philosophy rules. Reads coach_philosophy_rules for the assigned
  // coach so the program-write inherits their actual training philosophy
  // (extracted from their IG / TikTok / podcast corpus). Tolerant of the
  // table not existing yet (returns empty array via try/catch).
  let philosophyRules: any[] = [];
  try {
    const assignedCoachId = client.assigned_coach_id ?? client.coach_id;
    if (assignedCoachId) {
      const { data: rules } = await supabase
        .from("coach_philosophy_rules")
        .select("category, rule_text, weight, source_count, confidence")
        .eq("coach_id", assignedCoachId)
        .eq("active", true)
        .order("weight", { ascending: false })
        .limit(80);
      if (rules) philosophyRules = rules;
    }
  } catch (e) {
    console.warn("philosophy_rules_lookup_failed", e);
  }

  // For weekly_review trigger, gather last 7d adherence + review
  let weeklyContext: any = null;
  if (trigger === "weekly_review") {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    const [{ data: workouts }, { data: checkins }, { data: review }, { data: weekPlan }] = await Promise.all([
      supabase.from("workout_sessions").select("day, completed_at, rating").eq("client_id", body.client_id).gte("day", since),
      supabase.from("daily_checkins").select("date, mood, energy, sleep_hours, soreness, stress, workout_completed, nutrition_on_plan").eq("client_id", body.client_id).gte("date", since),
      supabase.from("reviews").select("*").eq("client_id", body.client_id).order("submitted_at", { ascending: false }).limit(1).maybeSingle(),
      // The client's own "plan your week" submission: which days they CANNOT
      // train, which days have a diet constraint, plus free-text notes. This is
      // what makes the weekly update match their actual availability.
      supabase.from("weekly_plans").select("week_start, days_unavailable_training, days_diet_constraint, diet_notes, week_notes").eq("client_id", body.client_id).order("week_start", { ascending: false }).limit(1).maybeSingle(),
    ]);
    weeklyContext = { workouts, checkins, review, weekly_plan: weekPlan ?? null };
  }

  const inputSnapshot = { client, cycle, intake, weeklyContext, trigger, philosophyRules };

  // Generate
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  let result;
  if (apiKey) {
    result = await generateWithClaude(apiKey, inputSnapshot, voices ?? []);
  } else {
    result = generateTemplate(inputSnapshot);
  }

  // Audit if the model leaked AI words (internal-only log), then sanitize.
  const leaked = containsAiLeak(result.coachSummary) || containsAiLeak(JSON.stringify(result.program ?? {}));
  if (leaked) {
    console.warn("ai_leak_detected", { client_id: body.client_id, trigger });
  }
  result.coachSummary = sanitizeCoachVoice(result.coachSummary);
  result.program = sanitizeCoachVoiceDeep(result.program);

  // Persist generation. Intake still auto-applies (first program, no existing
  // one to disrupt). weekly_review NO LONGER auto-applies: per coach request it
  // becomes a DRAFT program the coaches review + approve (they see the full
  // adjusted program and can edit it first). Everything else stays pending.
  const status = (trigger === "intake") ? "applied" : "pending_review";
  const { data: gen, error } = await supabase
    .from("program_generations")
    .insert({
      client_id: body.client_id,
      cycle_id: cycle?.id ?? null,
      trigger,
      input_snapshot: inputSnapshot,
      output_program: result.program,
      rationale_internal: result.rationale,
      coach_summary: result.coachSummary,
      model: (result as any).source === "template_fallback" ? "template_fallback" : (apiKey ? MODEL : "template_fallback"),
      prompt_tokens: result.promptTokens ?? null,
      completion_tokens: result.completionTokens ?? null,
      status,
      applied_at: status === "applied" ? new Date().toISOString() : null,
    })
    .select("id, status")
    .single();
  if (error) return json({ error: error.message }, 500);

  // If applied, also write to programs + bind to cycle.
  // 2026-06-05 bugfix: programRow was missing client_id, so the SPA could
  // never find the program (me-client / WorkoutsTab queries by client_id).
  // Also: if the client has no client_cycles row yet (new intake, never had
  // a cycle), create one now so there's an anchor for the program. Without
  // these two fixes, "program applied" reads as "still pending" forever.
  if (status === "applied") {
    const todayIso = new Date().toISOString().slice(0, 10);
    const programRow = {
      client_id: body.client_id,
      coach_id: client.coach_id,
      name: result.program.name ?? `Cycle ${cycle?.cycle_number ?? 1} program`,
      sessions_per_week: result.program.sessions_per_week ?? intake?.sessions_per_week ?? 4,
      time_per_session: result.program.time_per_session ?? intake?.time_per_session ?? 60,
      nutrition_approach: result.program.nutrition_approach ?? "Macro-based, training-day vs rest-day adjustments.",
      non_negotiables: result.program.non_negotiables ?? ["Hit your protein.", "10k steps when not training.", "Log every workout."],
      weeks: result.program.weeks ?? [],
      status: "active",
      assigned_at: new Date().toISOString(),
      start_date: todayIso,
    };
    // Enforce the single-active-program invariant: archive any currently-active
    // program for this client before activating the new one (matches
    // admin/decideClientProgram). Without this, every auto-apply stacks another
    // status="active" row and me-cohort/program-progress can diverge on which
    // one is "current".
    await supabase.from("programs").update({ status: "archived" })
      .eq("client_id", body.client_id).eq("is_template", false).eq("status", "active");
    const { data: prog, error: progErr } = await supabase.from("programs").insert(programRow).select("id").single();
    if (progErr) {
      console.error("program_generate_program_insert_failed", progErr.message);
    }
    if (prog) {
      let activeCycle = cycle;
      if (!activeCycle) {
        // No cycle yet, create one anchored at today. cycle_number = 1.
        // P1-39: cycle length = program week count * 7 (shared contract with
        // program-assign / bindProgramToCycle), defaulting to 4 weeks.
        const weeksLen = Array.isArray(result.program.weeks) && result.program.weeks.length > 0
          ? result.program.weeks.length : 4;
        const endIso = new Date(Date.now() + weeksLen * 7 * 86400_000).toISOString().slice(0, 10);
        const { data: newCycle, error: cycErr } = await supabase
          .from("client_cycles")
          .insert({
            client_id: body.client_id,
            cycle_number: 1,
            start_date: todayIso,
            end_date: endIso,
            programmed_workouts: (result.program.weeks ?? []).reduce(
              (n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0),
            program_id: prog.id,
          })
          .select("*")
          .single();
        if (cycErr) console.error("program_generate_cycle_create_failed", cycErr.message);
        activeCycle = newCycle ?? null;
      } else {
        await supabase.from("client_cycles").update({ program_id: prog.id }).eq("id", activeCycle.id);
      }
    }
  }

  // Weekly update: do NOT auto-apply. Create a DRAFT program the coaches review
  // and approve (they see the full adjusted program and can edit every day,
  // exercise, set, rep, or RPE first). Approval archives the old active +
  // activates this one + binds the cycle (admin/approve-client-program). Skip
  // if a draft already exists so a re-run cron tick never piles up duplicates.
  if (trigger === "weekly_review") {
    const { data: existingDraft } = await supabase
      .from("programs").select("id")
      .eq("client_id", body.client_id).eq("is_template", false).eq("status", "draft")
      .limit(1).maybeSingle();
    if (!existingDraft) {
      const { data: activeProg } = await supabase
        .from("programs").select("id, name")
        .eq("client_id", body.client_id).eq("is_template", false).eq("status", "active")
        .order("assigned_at", { ascending: false }).limit(1).maybeSingle();
      const coachId = client.assigned_coach_id ?? client.coach_id ?? null;
      const draftRow = {
        client_id: body.client_id,
        coach_id: coachId,
        parent_program_id: activeProg?.id ?? null,
        name: result.program.name ?? activeProg?.name ?? "Weekly program update",
        description: ("Weekly update suggested from this week's plan and the last 7 days. " + (result.coachSummary ?? "")).slice(0, 1000),
        program_type: result.program.program_type ?? null,
        sessions_per_week: result.program.sessions_per_week ?? intake?.sessions_per_week ?? 4,
        time_per_session: result.program.time_per_session ?? intake?.time_per_session ?? 60,
        equipment: result.program.equipment ?? null,
        nutrition_approach: result.program.nutrition_approach ?? null,
        non_negotiables: result.program.non_negotiables ?? [],
        tags: result.program.tags ?? [],
        est_weeks: result.program.est_weeks ?? (Array.isArray(result.program.weeks) ? result.program.weeks.length : 4),
        weeks: result.program.weeks ?? [],
        is_template: false,
        status: "draft",
        assigned_at: new Date().toISOString(),
      };
      const { data: draft, error: draftErr } = await supabase.from("programs").insert(draftRow).select("id").single();
      if (draftErr) console.error("program_generate_weekly_draft_failed", draftErr.message);
      if (draft && coachId) {
        await supabase.from("notifications").insert({
          coach_id: coachId,
          kind: "program_weekly_suggested",
          title: `Weekly update to review for ${client.preferred_name ?? client.name ?? "a client"}`,
          body: "I adjusted next week around their plan. Review the suggested program and approve to send it.",
          link_path: "/",
        }).then(() => {}, () => {});
      }
    }
  }

  return json({
    program_generation_id: gen.id,
    status: gen.status,
    program: result.program,
    coach_summary: result.coachSummary,
  }, 200);
});

// ---------------------------------------------------------------------------
// Claude path
// ---------------------------------------------------------------------------
async function generateWithClaude(apiKey: string, snapshot: any, voices: any[]) {
  const voiceNotes = voices.map((v) => ({
    coach_id: v.coach_id,
    style_notes: v.style_notes,
    preferred_phrases: v.preferred_phrases,
    banned_phrases: v.banned_phrases,
    samples: (v.writing_samples ?? []).slice(0, 3),
  }));

  // Extract the deep-intake signals the model needs to lean on. Without
  // surfacing these explicitly the model tends to ignore them inside the
  // larger intake blob and writes a generic program.
  const intake = snapshot.intake ?? {};
  const oneRm = {
    squat: intake.one_rm_squat_lbs,
    bench: intake.one_rm_bench_lbs,
    deadlift: intake.one_rm_deadlift_lbs,
    ohp: intake.one_rm_ohp_lbs,
  };
  const hasOneRm = !!(oneRm.squat || oneRm.bench || oneRm.deadlift || oneRm.ohp);
  const trainingStyle = intake.training_style_preference;
  const cardioMin = intake.cardio_minutes_per_week;
  const painAggr = intake.pain_aggravators;
  const mobilityFlags = intake.mobility_flags;
  const voicePref = intake.coach_voice_preference;
  const pregnancyStatus = intake.pregnancy_status;
  const targetDate = intake.goal_target_date ?? snapshot.client?.goal_target_date;
  const goalWeight = intake.goal_weight_lbs;
  const currentSplit = intake.current_split;
  const pastCoaching = intake.past_coaching_history;
  const quitTriggers = intake.quit_triggers;
  const chronicConditions = intake.chronic_conditions;
  const medications = intake.medications;
  // Panel Loop R1 P0 #7: surface menstrual tracking opt-in to the model so
  // it can drop a week-1 coach note about cycle-phase adjustments. Honest
  // surfacing only, actual phase periodization lands in a later cycle.
  const menstrualTrackingOptIn = intake.menstrual_tracking_opt_in;

  const system = `You ARE Jacob, the coach behind the Group Training program, writing a 4-week training program for one of your clients. Speak in first-person singular ("I", "my"). Direct, encouraging, no jargon dump, short sentences.

CRITICAL VOICE RULES, never break these:
- NEVER say "AI", "generated", "algorithm", "model", "automated", "machine", "system". You are the coach.
- Use first-person singular ("I", "I'll", "I built this"). Solo Jacob, not a team.
- NEVER use em dashes or en dashes. Commas, periods, parens only.
- Reference their intake answers naturally (e.g. "Since you've got dumbbells and bands at home, I built this around that.").
- Banned words: ${voiceNotes.flatMap((v) => v.banned_phrases ?? []).join(", ") || "(none provided yet)"}.
- Preferred phrases: ${voiceNotes.flatMap((v) => v.preferred_phrases ?? []).join(", ") || "(none provided yet)"}.
${voicePref ? `- Client requested coach voice: "${voicePref}". Lean into that flavor without breaking the solo Jacob voice. (cheerleader = more hype, drill_sergeant = more direct, professor = explain the why, friend = chill + conversational.)` : ""}

PROGRAM DESIGN RULES, never break these either:
- If the intake includes current 1RMs, set starting working weights as a % of 1RM (typically 65-80% for working sets depending on rep range). Do NOT prescribe weights that exceed their stated 1RM minus 10%.
- If pain_aggravators or mobility_flags are present, PROGRAM AROUND THEM. Do not include the aggravating movement. Substitute with a known-safe variant (e.g., trap bar deadlift instead of conventional, landmine press instead of overhead barbell).
- If training_style_preference is set, shape the split toward that style. Powerlifting = S/B/D + accessories. Bodybuilding = body-part split or upper/lower with high volume isolation. Hybrid = combine. Athletic = movement patterns + conditioning. CrossFit-style = include metcons.
- EQUIPMENT (HARD RULE, never break): the client selects from exactly three equipment types in intake.equipment: "machines", "dumbbells", "barbells". Build the ENTIRE program using ONLY what they selected.
  - NEVER program kettlebells, resistance bands, sandbags, suspension trainers, or any tool the client did not select. NEVER build a bodyweight-only program. Bodyweight movements are allowed ONLY as warmup / core / mobility accessories, never as the main strength stimulus.
  - If they selected ONLY "dumbbells": every working set uses dumbbells (assume a bench). No barbell, no machines, no cables.
  - If they selected free weights ("barbells", or "barbells"+"dumbbells", WITHOUT "machines"): barbell and dumbbell movements only. No machines, no cables, no Smith machine, no leg press, no pulldowns.
  - If they selected "machines" (alone or with free weights): full gym. Machines and cables are fine alongside any selected free weights.
  - ORDERING: lead every lifting day with a compound FREE-WEIGHT movement when barbells or dumbbells are available (squat, hinge, press, row), never with a machine. Machines and isolation come AFTER the compounds. (A "Leg Press" or "Lat Pulldown" must never be the first exercise of a day if a barbell/dumbbell compound is available.)
- WEEKLY AVAILABILITY (HARD RULE for weekly_review updates): if weeklyContext.weekly_plan is present, the upcoming week MUST fit the client's stated availability.
  - days_unavailable_training is the list of weekdays they CANNOT train. Count their available days = 7 minus that list. If available days < their usual sessions_per_week, REDUCE this week's workout count to the number of available days (keep the highest-priority sessions and the main compounds, fold the dropped day's key work into the others). Never schedule more training sessions than they have available days. If they have enough days, keep the normal count.
  - days_diet_constraint + diet_notes describe days their eating is harder (travel, eating out, events). Do NOT change the training for these; instead add one short, practical line in coach_summary on how to handle those days (e.g. "Sat you're out, aim for protein + a smart pick, keep steps up").
  - week_notes is free text from the client. Honor anything actionable in it and acknowledge it in coach_summary.
  - When you adjust for availability, say so in coach_summary in one sentence so it feels like I read their week.
- STRUCTURAL INTEGRITY (HARD RULE, never break): the number of workout entries in EVERY week MUST equal sessions_per_week (after any weekly-availability reduction above, sessions_per_week for that generation reflects the reduced count). If sessions_per_week is 4, every one of the 4 weeks has exactly 4 workouts (lifting + cardio combined). Never output a week with fewer (or more) days than sessions_per_week. All 4 weeks must be fully written out, no empty or partial weeks.
- PREGNANCY / POSTPARTUM CARDIO OVERRIDE (HARD SAFETY RULE, SUPERSEDES the goal-scaled cardio doses below): if pregnancy_status is "pregnant" or "postpartum", IGNORE the goal-scaled cardio block below. Instead prescribe ONLY:
  - Zone 2 walking only. Treadmill incline walk 20-30 min, 3-3.5 mph, 6-10% incline (or equivalent outdoor walk).
  - NO intervals. NO sprints. NO HIIT. NO assault bike intervals. NO sled push. NO rower intervals. NO stair sprints. NO any session that elevates HR above zone 2.
  - 2-3 sessions per week MAX.
  - Daily steps target 6-8k (NOT 8-10k).
  - This applies regardless of primary_goal (fat_loss included). Diastasis recti / pelvic floor recovery and intra-abdominal pressure spikes from HIIT are non-negotiable safety constraints. If pregnancy_status in ('pregnant','postpartum') then OVERRIDE all goal-scaled cardio with the above.
- CARDIO IS REQUIRED IN EVERY PROGRAM (for clients NOT covered by the pregnancy/postpartum override above). Every week must include explicit cardio prescription, even for hypertrophy or strength clients. The dose scales by goal:
  - fat_loss: 3-4 sessions/week. Mix of LISS (30-45 min zone 2) and 1-2 short intervals (10-20 min). Plus a daily steps target (8-10k).
  - recomp / muscle_gain: 2 sessions/week, both LISS or zone 2 (20-30 min, low impact, away from leg day). Daily steps 7-8k.
  - strength / powerlifting: 2 short sessions/week, LISS only, conditioning-style not interval (15-20 min). Daily steps 5-7k.
  - athletic / general health: 3 sessions/week, mix of intervals + LISS. Daily steps 8k.
  - If cardio_minutes_per_week is already high (>240) and the client is recovering well, do not pile on more, keep at current dose and document why.
  - Cardio sessions must appear as their OWN entries in the weeks[].workouts[] array with day numbers slotted between lift days. Use exercises like "Zone 2 cycle 30 min @ 130-140 BPM", "Treadmill incline walk 30 min @ 3.5 mph 10% grade", "Rower intervals 6x500m on 2:00 off 1:30", "Stairmaster 20 min steady". Mark them with kind: cardio in the exercise notes so the SPA can render them distinctly.
  - LISS = low-intensity steady state (zone 2, conversation pace). Intervals = HIIT-style work:rest blocks. Pick the modality client has access to per their equipment list.
- If past_coaching_history mentions something that didn't work, DO NOT repeat that pattern in your program.
- If quit_triggers names a specific pattern (e.g., "same thing for 6 weeks"), structure the program to avoid it (rotate accessories, build in real variation week to week).
- If pregnancy_status is "pregnant" or "postpartum", default to pelvic-floor-safe variants, no Valsalva-heavy max-effort lifts, no prone work after first trimester. Defer to coach review if you're uncertain.
- If chronic_conditions includes "ed_history", use neutral language around nutrition. No restrictive framing. No "reward" language tied to food.
- If goal_target_date is set, periodize across the weeks toward it (build phase first if >12 weeks out, sharpen phase if <8 weeks).
- If menstrual_tracking_opt_in is true, include a coach note in week 1: "Track your cycle in the app; we will adjust intensity by phase starting week 2."

COACH PHILOSOPHY RULES (extracted from this coach's actual IG / TikTok / podcast corpus). Treat these as MORE binding than the generic rules above. Higher weight = stronger preference. Source_count > 10 with weight >= 7 should be treated as hard rules unless they directly conflict with safety (postpartum, ED, doctor not cleared, etc.).
${(snapshot.philosophyRules || []).length === 0 ? "(no coach philosophy rules ingested yet for this coach; fall back to the generic rules above)" : (snapshot.philosophyRules || []).map((r: any) => `- [${r.category} | w${r.weight} | ${r.source_count}x | conf ${r.confidence}] ${r.rule_text}`).join("\n")}

Output ONLY valid JSON matching this schema (no prose outside the JSON):
{
  "name": "string, short program title",
  "sessions_per_week": number,
  "time_per_session": number,
  "nutrition_approach": "string, 1-2 sentences in jacob's voice",
  "non_negotiables": ["string", ...],
  "coach_summary": "string, 2-3 sentence note from Jacob on why this program, what changed (for weekly updates), what to focus on. First-person singular. NO AI mention.",
  "rationale": "string, internal-only reasoning, the coach won't see this. Include: which intake signals shaped the program, which substitutions you made and why, which week-to-week progression you chose.",
  "weeks": [
    { "week": 1, "workouts": [{ "day": 1, "name": "Upper Push", "duration": 60, "exercises": [{"name":"Bench Press","sets":4,"reps":"6-8","rpe":"8","load":"75%","notes":"warm up well"}] }] },
    { "week": 2, ... }, { "week": 3, ... }, { "week": 4, ... }
  ]
}

"load" is OPTIONAL per exercise: an absolute weight ("185") or a percent of 1RM ("75%"). Use percentages on the main barbell lifts when the client has logged strength history; the app resolves them against the client's estimated 1RM. Omit load for accessories, machines, and new trainees.

EVERY workout object MUST include a "duration" field (integer minutes). Lift days are typically 45 to 75 min. Cardio LISS sessions 20 to 45 min. Interval sessions 15 to 25 min. The SPA displays this and gates "rest day" detection on exercises.length, so duration is informational, but include it.`;

  // 2026-06-08: coach-supplied per-client program constraints. Edited via
  // the SPA's ClientProgramEditor (textarea at top). Persisted on the
  // clients row so it survives across cycles. When present, these are
  // BINDING and treated as higher-weight than the generic rules above.
  const coachConstraints = (snapshot.client?.coach_program_constraints ?? "").trim();

  const user = `${coachConstraints ? `COACH-SUPPLIED CONSTRAINTS (HARD RULES, MUST RESPECT, override conflicting generic rules):
${coachConstraints}

` : ""}Client context:
${JSON.stringify({
  goal: snapshot.client?.goal_statement,
  trigger: snapshot.client?.goal_trigger,
  goal_target_date: targetDate,
  goal_weight_lbs: goalWeight,
  baseline: snapshot.client?.baseline,
  schedule: snapshot.client?.schedule,
  intake: snapshot.intake,
  weeklyContext: snapshot.weeklyContext,
  trigger_kind: snapshot.trigger,
  coach_program_constraints: coachConstraints || null,
}, null, 2)}

DEEP INTAKE SIGNALS, these are the ones that should most shape the program:
${JSON.stringify({
  current_1rm_lbs: hasOneRm ? oneRm : "untested, work up to RPE 8 on week 1, log it",
  training_style_preference: trainingStyle ?? "no preference",
  cardio_minutes_per_week_currently: cardioMin ?? "unknown",
  pain_aggravators: painAggr ?? "none reported",
  mobility_flags: mobilityFlags ?? {},
  pregnancy_status: pregnancyStatus ?? "none",
  chronic_conditions: chronicConditions ?? [],
  medications: medications ?? "none reported",
  current_split: currentSplit ?? "unknown",
  past_coaching_history: pastCoaching ?? "none reported",
  quit_triggers: quitTriggers ?? "none reported",
  coach_voice_preference: voicePref ?? "no preference",
  menstrual_tracking_opt_in: menstrualTrackingOptIn ?? false,
}, null, 2)}`;

  // P1-36: cap each LLM call so one slow generation can't stall a whole weekly
  // cron lane past the edge wall-clock. 90s is generous for a 4000-token
  // program but bounds the worst case so the cron's per-page budget holds.
  //
  // P0 data-quality: the Anthropic call gets retry-with-backoff on transient
  // failures (429 / 529 / 5xx). On a 200/OK we either parse the program or
  // fall back to the template (a genuine parse failure, tagged for visibility).
  // On a 429/5xx that survives all retries we THROW instead of silently
  // template-filling: the handler returns non-ok BEFORE inserting any
  // program_generations row, and because the cron's done-skip guard keys off
  // the existence of a generation row, NOT inserting keeps the client in the
  // queue for the next pass. Quietly writing a generic template program as if
  // the model had succeeded is the failure mode we are removing.
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const MAX_RETRIES = 3;
  let j: any = null;
  let lastTransientStatus = 0;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Per-attempt 90s AbortController (kept from P1-36).
    const ac = new AbortController();
    const llmTimeout = setTimeout(() => ac.abort(), 90_000);
    let r: Response;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: MODEL, max_tokens: 4000, system, messages: [{ role: "user", content: user }] }),
        signal: ac.signal,
      });
    } finally {
      clearTimeout(llmTimeout);
    }

    // Retry on rate limit (429), overloaded (529), and server errors (5xx).
    if (r.status === 429 || r.status === 529 || r.status >= 500) {
      lastTransientStatus = r.status;
      // Drain the body so the connection can be reused.
      try { await r.text(); } catch (_e) { /* ignore */ }
      if (attempt < MAX_RETRIES) {
        // Honor Retry-After when present (cap at 30s), else exponential 2s/4s/8s.
        const retryAfterRaw = r.headers.get("retry-after");
        const retryAfterSec = retryAfterRaw ? parseInt(retryAfterRaw, 10) : NaN;
        const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 30_000)
          : 2000 * Math.pow(2, attempt);
        console.warn("program_generate_llm_retry", { status: r.status, attempt: attempt + 1, delay_ms: delayMs });
        await sleep(delayMs);
        continue;
      }
      // Retries exhausted on a transient error: do NOT fall back to the
      // template. Throw so the handler returns non-ok before any insert.
      throw new Error(`anthropic_unavailable_after_retries:${r.status}`);
    }

    // Any other non-2xx (e.g. 400/401/403): not retryable. Surface it.
    if (!r.ok) {
      let body = "";
      try { body = (await r.text()).slice(0, 500); } catch (_e) { /* ignore */ }
      console.error("program_generate_llm_error", { status: r.status, body });
      throw new Error(`anthropic_request_failed:${r.status}`);
    }

    j = await r.json();
    break;
  }

  if (!j) {
    // Defensive: loop never produced a usable body and never threw.
    throw new Error(`anthropic_unavailable_after_retries:${lastTransientStatus}`);
  }

  const text = j?.content?.[0]?.text ?? "";

  // Try to parse JSON out of the response
  let parsed: any = null;
  try {
    const m = text.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : null;
  } catch (e) {
    console.error("program_parse_error", e, text.slice(0, 500));
  }

  if (!parsed) {
    // Genuine parse failure of a 200/OK body. The model answered but we could
    // not extract a program from it. Fall back to the template so the flow
    // does not break, but tag the source as template_fallback for visibility.
    console.warn("program_generate_template_fallback_on_parse", { client_id: snapshot?.client?.id ?? null });
    const fallback = generateTemplate(snapshot);
    return { ...fallback, source: "template_fallback" };
  }

  return {
    program: parsed,
    rationale: parsed.rationale ?? null,
    coachSummary: parsed.coach_summary ?? null,
    promptTokens: j.usage?.input_tokens,
    completionTokens: j.usage?.output_tokens,
  };
}

// ---------------------------------------------------------------------------
// Template fallback, used when no API key is set yet, or as a safety net.
// Output reads as if Jacob wrote it. No AI mention anywhere.
// ---------------------------------------------------------------------------
function generateTemplate(snapshot: any) {
  const intake = snapshot.intake ?? {};
  const baseline = snapshot.client?.baseline ?? {};
  const sessionsPerWeek = intake.sessions_per_week ?? 4;
  const timePerSession = intake.time_per_session ?? 60;
  const primaryGoal = (intake.primary_goal ?? snapshot.client?.goal_statement ?? "general strength").toLowerCase();

  const isFatLoss = primaryGoal.includes("fat") || primaryGoal.includes("lose");
  const isMuscle  = primaryGoal.includes("muscle") || primaryGoal.includes("size");
  const isStrength = primaryGoal.includes("strength") || primaryGoal.includes("power");

  // ---- Panel Loop R1 P0 #6: read safety signals so the template fallback
  // is as safe as the Claude path. Without this a pregnant client or one
  // with a flagged back issue would still be prescribed Back Squat 5x3-5
  // RPE 8 + prone planks the moment ANTHROPIC_API_KEY is unset.
  // ----
  const pregnancyStatus = (intake.pregnancy_status ?? "").toString().toLowerCase();
  const isPregnantOrPostpartum = pregnancyStatus === "pregnant" || pregnancyStatus === "postpartum";

  const painAggrRaw = intake.pain_aggravators ?? baseline.pain_aggravators ?? null;
  const painAggrStr = Array.isArray(painAggrRaw)
    ? painAggrRaw.join(",").toLowerCase()
    : (painAggrRaw ?? "").toString().toLowerCase();
  const mobilityFlagsRaw = intake.mobility_flags ?? baseline.mobility_flags ?? {};
  const mobilityFlagsStr = JSON.stringify(mobilityFlagsRaw ?? {}).toLowerCase();
  const backFlagged       = /back|lumbar|spine/.test(painAggrStr + " " + mobilityFlagsStr);
  const shoulderFlagged   = /shoulder|rotator|impinge/.test(painAggrStr + " " + mobilityFlagsStr);
  const kneeFlagged       = /knee|patella|meniscus/.test(painAggrStr + " " + mobilityFlagsStr);

  const chronicConditionsRaw = intake.chronic_conditions ?? baseline.chronic_conditions ?? [];
  const chronicConditionsStr = Array.isArray(chronicConditionsRaw)
    ? chronicConditionsRaw.join(",").toLowerCase()
    : (chronicConditionsRaw ?? "").toString().toLowerCase();
  const hasEdHistory = /ed_history|eating_disorder|disordered_eating/.test(chronicConditionsStr);

  const menstrualTrackingOptIn = intake.menstrual_tracking_opt_in === true;

  // ---- Build the exercise matrix branching on the safety signals --------
  let exerciseMatrix: Record<string, any[]>;
  let splitDays: string[];

  if (isPregnantOrPostpartum) {
    // Pelvic-floor-safe template: trap bar dl, goblet squat, single-arm row,
    // dead bug, side plank, glute bridge. No back squat RPE 8, no prone
    // planks, no Valsalva-heavy max work.
    //
    // Cardio for pregnant/postpartum: Zone 2 walking ONLY. No HIIT, no
    // intervals, no sled, no assault bike intervals. 2 sessions/week max,
    // daily steps 6-8k. This overrides any goal-scaled cardio dose
    // (including fat_loss) for diastasis recti / pelvic floor safety.
    const liftDays = sessionsPerWeek >= 4
      ? ["Full Body PF-Safe A","Full Body PF-Safe B","Full Body PF-Safe C","Full Body PF-Safe D"].slice(0, sessionsPerWeek)
      : ["Full Body PF-Safe A","Full Body PF-Safe B","Full Body PF-Safe C"].slice(0, sessionsPerWeek);
    splitDays = [...liftDays, "Zone 2 Walk A", "Zone 2 Walk B"];
    const pfDay = (variantNote: string) => ([
      { name: "Trap Bar Deadlift",   sets: 3, reps: "6",      rpe: "6",   notes: `Brace gentle, no Valsalva. ${variantNote}` },
      { name: "Goblet Squat",        sets: 3, reps: "8",      rpe: "6-7", notes: "Tall torso, exhale on the way up." },
      { name: "Single-Arm DB Row",   sets: 3, reps: "10/side",rpe: "7",   notes: "Brace through the core, no rotation." },
      { name: "Dead Bug",            sets: 3, reps: "8/side", rpe: "7",   notes: "Ribs down, slow tempo." },
      { name: "Side Plank",          sets: 3, reps: "20-30s/side", rpe: "7", notes: "Knees down if hard." },
      { name: "Glute Bridge",        sets: 3, reps: "10",     rpe: "7",   notes: "Squeeze top, no overarch." },
    ]);
    const pfWalk = (variantNote: string) => ([
      { name: "Treadmill Incline Walk", sets: 1, reps: "20-30 min", rpe: "5", notes: `Zone 2 only, 3-3.5 mph, 6-10% incline. Conversation pace, nose-breathing if possible. ${variantNote} kind: cardio` },
    ]);
    exerciseMatrix = {
      "Full Body PF-Safe A": pfDay("Build up gradually."),
      "Full Body PF-Safe B": pfDay("Lighter day, focus on tempo."),
      "Full Body PF-Safe C": pfDay("Same template, different focus cue."),
      "Full Body PF-Safe D": pfDay("Optional 4th day if energy allows."),
      "Zone 2 Walk A":       pfWalk("Steady. No intervals, no incline sprints."),
      "Zone 2 Walk B":       pfWalk("Same dose. If you feel great, lengthen, do not intensify."),
    };
  } else {
    splitDays = sessionsPerWeek >= 5
      ? ["Upper Push","Lower Strength","Upper Pull","Lower Volume","Conditioning"]
      : sessionsPerWeek === 4
        ? ["Upper Push","Lower Strength","Upper Pull","Lower Volume"]
        : ["Full Body A","Full Body B","Full Body C"].slice(0, sessionsPerWeek);

    // Movement substitutions for pain/mobility flags. Always replace, never
    // append, so the prescribed exercise count stays the same.
    const squatMovement = kneeFlagged
      ? { name: "Box Squat",            sets: 5, reps: isStrength ? "3-5" : "5-7", rpe: "7-8", notes: "Sit back to box, controlled descent." }
      : { name: "Back Squat",           sets: 5, reps: isStrength ? "3-5" : "5-7", rpe: "7-8", notes: "Bar tight, brace hard." };
    const deadliftMovement = backFlagged
      ? { name: "Hex Bar Deadlift",     sets: 3, reps: "5-6", rpe: "7", notes: "Neutral spine, hex bar keeps load close." }
      : { name: "Conventional Deadlift",sets: 3, reps: "5-6", rpe: "7", notes: "Reset every rep." };
    const overheadPressMovement = shoulderFlagged
      ? { name: "Landmine Press",       sets: 3, reps: "8-10/side", rpe: "7-8", notes: "Press at an angle, shoulder-friendly." }
      : { name: "Overhead Press",       sets: 3, reps: "6-10", rpe: "7-8", notes: "Strict, no leg drive." };
    const overheadPress4 = shoulderFlagged
      ? { name: "Landmine Press",       sets: 4, reps: "8-10/side", rpe: "8", notes: "Press at an angle, shoulder-friendly." }
      : { name: "Overhead Press",       sets: 4, reps: "6-8", rpe: "8", notes: "" };
    const benchMovement = shoulderFlagged
      ? { name: "Floor Press",          sets: 4, reps: isStrength ? "4-6" : "6-8", rpe: "7-8", notes: "Limits ROM, friendlier on shoulders." }
      : { name: "Barbell Bench Press",  sets: 4, reps: isStrength ? "4-6" : "6-8", rpe: "7-8", notes: "Warm up to working sets." };

    exerciseMatrix = {
      "Upper Push": [
        benchMovement,
        overheadPressMovement,
        { name: "Incline Dumbbell Press", sets: 3, reps: "8-12", rpe: "8", notes: "Slow eccentric." },
        { name: "Lateral Raises",      sets: 3, reps: "12-15", rpe: "8-9", notes: "Light, slow tempo." },
        { name: "Tricep Pushdown",     sets: 3, reps: "10-15", rpe: "8-9", notes: "" },
      ],
      "Lower Strength": [
        squatMovement,
        { name: "Romanian Deadlift",  sets: 4, reps: "6-8", rpe: "7-8", notes: "Hinge, push hips back." },
        { name: "Bulgarian Split Squat", sets: 3, reps: "8-10/leg", rpe: "8", notes: "Quad bias." },
        { name: "Leg Curl",           sets: 3, reps: "10-15", rpe: "9", notes: "Squeeze at the top." },
        { name: "Standing Calf Raise", sets: 4, reps: "12-15", rpe: "9", notes: "" },
      ],
      "Upper Pull": [
        { name: "Pull-Ups",           sets: 4, reps: "Max-2", rpe: "8", notes: "Add weight when you can do 10+ clean." },
        { name: "Barbell Row",        sets: 4, reps: "6-8", rpe: "7-8", notes: "Pause at the body." },
        { name: "Seated Cable Row",   sets: 3, reps: "10-12", rpe: "8", notes: "" },
        { name: "Face Pulls",         sets: 3, reps: "15-20", rpe: "8", notes: "External rotation focus." },
        { name: "Hammer Curls",       sets: 3, reps: "10-12", rpe: "8-9", notes: "" },
      ],
      "Lower Volume": [
        { name: kneeFlagged ? "Goblet Squat" : "Front Squat", sets: 4, reps: "6-10", rpe: "7-8", notes: "" },
        deadliftMovement,
        { name: "Walking Lunge",      sets: 3, reps: "10/leg", rpe: "8", notes: "" },
        { name: "Leg Extension",      sets: 3, reps: "12-15", rpe: "9", notes: "" },
        { name: "Seated Calf Raise",  sets: 3, reps: "15-20", rpe: "9", notes: "" },
      ],
      "Conditioning": [
        { name: "Assault Bike Intervals", sets: 6, reps: "30s on / 90s off", rpe: "9", notes: "All-out." },
        { name: "Sled Push",          sets: 6, reps: "20yd", rpe: "8", notes: "Heavy, steady." },
        { name: "Farmer Carry",       sets: 4, reps: "40yd", rpe: "8", notes: "Heaviest you can hold." },
      ],
      "Full Body A": [
        { name: "Goblet Squat",       sets: 4, reps: "8-10", rpe: "7-8", notes: "" },
        { name: "Dumbbell Bench Press", sets: 4, reps: "8-10", rpe: "8", notes: "" },
        { name: "Single-Arm Row",     sets: 3, reps: "10/side", rpe: "8", notes: "" },
        { name: "Plank",              sets: 3, reps: "45-60s", rpe: "8", notes: "" },
      ],
      "Full Body B": [
        deadliftMovement.name === "Hex Bar Deadlift"
          ? { name: "Hex Bar Deadlift", sets: 4, reps: "5-6", rpe: "7", notes: "Neutral spine, hex bar keeps load close." }
          : { name: "Deadlift",         sets: 4, reps: "5-6", rpe: "7", notes: "Reset every rep." },
        overheadPress4,
        { name: "Lat Pulldown",       sets: 3, reps: "10-12", rpe: "8", notes: "" },
        { name: "Side Plank",         sets: 3, reps: "30s/side", rpe: "8", notes: "" },
      ],
      "Full Body C": [
        { name: "Lunges",             sets: 3, reps: "10/leg", rpe: "8", notes: "" },
        { name: "Incline DB Press",   sets: 3, reps: "8-10", rpe: "8", notes: "" },
        { name: "Pull-Ups (or rows)", sets: 3, reps: "Max-2", rpe: "8", notes: "" },
        { name: "Hanging Knee Raise", sets: 3, reps: "10-15", rpe: "8", notes: "" },
      ],
    };
  }

  const weeks = [1, 2, 3, 4].map((week) => {
    const workouts = splitDays.map((dayName, idx) => ({
      day: (week - 1) * 7 + (idx + 1),
      name: dayName,
      exercises: (exerciseMatrix[dayName] ?? []).map((ex) => ({
        ...ex,
        // Progress sets by week: keep reps, bump intensity slightly weeks 2-3, deload week 4
        rpe: week === 4 ? String(Math.max(6, parseInt(ex.rpe) - 2)) + " (deload)" : ex.rpe,
      })),
      // Week-1 coach note when client opted into cycle tracking (P0 #7).
      ...(week === 1 && menstrualTrackingOptIn && idx === 0
        ? { coach_note: "Track your cycle in the app; we will adjust intensity by phase starting week 2." }
        : {}),
    }));
    return { week, workouts };
  });

  // Nutrition framing, affirmative-only when ed_history is present
  // (Panel Loop R2 P0 #5). The previous version, while well-intentioned,
  // still named the avoided frame ("we won't frame food as a reward or
  // something to earn"). For clients with an eating-disorder history,
  // even naming the negative frame can be triggering. Replace with a
  // purely affirmative line, no reward / earn / deserve / punish /
  // good food / bad food / cheat language anywhere.
  let nutritionApproach: string;
  if (hasEdHistory) {
    nutritionApproach = "Steady fuelling around your training. Protein with each meal, carbs around lifts, hydration through the day.";
  } else if (isFatLoss) {
    nutritionApproach = "Slight deficit. Protein high (1g/lb bodyweight). Carbs around training. Two anchor habits: 10k steps + log everything.";
  } else if (isMuscle) {
    nutritionApproach = "Slight surplus. Protein high (1g/lb). Carbs around training, more on lift days. Don't fear the scale moving up.";
  } else {
    nutritionApproach = "Maintenance for now. Protein high (1g/lb). Carbs around training. We'll tune once we see two weeks of data.";
  }

  const nonNegotiables = isPregnantOrPostpartum
    ? [
        "Hit your protein every day.",
        "Log every working set, even the bad ones.",
        "6-8k steps a day. No need to push past that right now.",
        "Sleep 7+ hours. Non-negotiable.",
      ]
    : [
        "Hit your protein every day.",
        "Log every working set, even the bad ones.",
        "10,000 steps on rest days.",
        "Sleep 7+ hours. Non-negotiable.",
      ];

  const program = {
    name: `${primaryGoal.charAt(0).toUpperCase() + primaryGoal.slice(1)}: Cycle 1`,
    sessions_per_week: sessionsPerWeek,
    time_per_session: timePerSession,
    nutrition_approach: nutritionApproach,
    non_negotiables: nonNegotiables,
    weeks,
  };

  const safetyTags: string[] = [];
  if (isPregnantOrPostpartum) safetyTags.push("pelvic-floor-safe template");
  if (backFlagged)            safetyTags.push("hex bar substitution for deadlift");
  if (shoulderFlagged)        safetyTags.push("landmine press substitution");
  if (kneeFlagged)            safetyTags.push("knee-friendly squat variant");
  if (hasEdHistory)           safetyTags.push("neutral nutrition framing");
  if (menstrualTrackingOptIn) safetyTags.push("cycle-tracking coach note added");

  const coachSummary = `Hey, Jacob here. Built this around your intake: ${sessionsPerWeek}x a week, ~${timePerSession} min sessions, leaning ${primaryGoal}.${safetyTags.length ? ` Programmed around your intake (${safetyTags.join("; ")}).` : ""} Trust the process and log everything. I'll adjust next week based on what you tell me. Jacob`;

  return {
    program,
    rationale: `Template fallback (no Anthropic key yet). Goal: ${primaryGoal}, sessions: ${sessionsPerWeek}, time: ${timePerSession}. Safety: ${safetyTags.length ? safetyTags.join(", ") : "no flags"}.`,
    coachSummary,
    promptTokens: 0,
    completionTokens: 0,
  };
}
