// Edge function: intake-quiz
//
// Public endpoint. Captures the deep intake quiz once a lead converts to a
// paid client (tier='group') OR from a freshly-paid client's onboarding.
//
// Body: { client_id?, lead_id?, email?, ...intake fields }
//   Thin fields kept for backwards compat:
//     goals, primary_goal, equipment, time_per_session, sessions_per_week,
//     experience_level, history, injuries, food_restrictions, food_dislikes,
//     age, sex, height_in, weight_lbs, body_fat_estimate, schedule_notes,
//     motivation, instagram_handle, tiktok_handle, extra
//   Deep fields (added 2026-06-03):
//     secondary_goals[], goal_weight_lbs, goal_target_date,
//     twelve_month_identity, past_attempts_at_goal,
//     waist_in/hip_in/chest_in/thigh_in/arm_in,
//     years_lifting, years_consistent,
//     one_rm_{squat,bench,deadlift,ohp}_lbs,
//     training_style_preference, current_split, cardio_minutes_per_week,
//     past_coaching_history,
//     pain_aggravators, mobility_flags{}, doctor_cleared, pregnancy_status,
//     menstrual_tracking_opt_in,
//     eating_pattern, food_allergies[], cooking_ability, eating_out_per_week,
//     alcohol_drinks_per_week, caffeine_mg_per_day, water_oz_per_day,
//     supplements[], estimated_daily_calories,
//     sleep_consistency, stress_level, stress_sources, job_activity,
//     daily_steps_estimate, recovery_practices[],
//     medications, chronic_conditions[],
//     coach_voice_preference, quit_triggers,
//     best_program_experience, worst_program_experience,
//     comms_best_time, voice_notes_welcome,
//     push_workout_reminders, push_daily_checkin_reminder,
//     check_in_cadence_pref, weighin_cadence_pref,
//     measurements_cadence_pref, photos_cadence_pref,
//     consent_18plus, consent_doctor_consulted,
//     consent_coaching_not_medical, consent_data_use
//
// Returns: { intake_id }
//
// If client_id is present and the client is paid (tier='group'),
// we (a) kick off nutrition-generate inline so macros drop in-app right
// away, and (b) stage program-generate for ~3 hours from now by setting
// clients.program_generation_scheduled_at + state='scheduled' (Fix A).
// The program-generate-tick cron picks it up, see
// supabase/functions/program-generate-tick/index.ts.
//
// Auth: public, rate-limited per IP + per-email/lead.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { normalizeInstagramHandle, normalizeTiktokHandle } from "../_shared/handles.js";
import { logEvent } from "../_shared/events.js";
import { requireClient } from "../_shared/auth.js";

// Tight helpers, keep nullable numeric coercion centralized.
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n);
};
const arr = (v: unknown): unknown[] | null => Array.isArray(v) ? v : null;
const bool = (v: unknown): boolean | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return null;
};
const str = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length === 0 ? null : s;
};

const ALLOWED_PREGNANCY = ["none", "pregnant", "postpartum", "breastfeeding"];
const ALLOWED_VOICE = ["cheerleader", "drill_sergeant", "professor", "friend"];
const ALLOWED_CADENCE = ["daily", "weekly", "biweekly", "monthly", "never"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch {}

  // Need at least one identifier
  if (!body.client_id && !body.lead_id && !body.email) {
    return json({ error: "client_id_or_lead_id_or_email_required" }, 400);
  }

  // P1-25: authenticate the client_id path. The SPA sends X-Client-Token. A
  // crafted POST must not be able to write a PAR-Q / health intake for an
  // arbitrary client_id, or flip another person's intake to completed and kick
  // their program/nutrition generation. Verify the token and make it the source
  // of truth over any body-supplied client_id.
  if (body.client_id) {
    const auth = await requireClient(req);
    if (!auth.ok) return auth.response;
    body.client_id = auth.clientId;
  } else {
    // Public pre-signup path (lead_id / email only, no client yet): gate on
    // Origin like free-signup so it can't be driven from an arbitrary origin.
    const ALLOWED_ORIGINS = new Set([
      "https://jncoaching.net",
      "https://www.jncoaching.net",
      "https://dist-phi-two-24.vercel.app",
      "https://multi-tier-demo.vercel.app",
      "http://localhost:5173",
      "http://localhost:3000",
      "http://localhost:8080",
    ]);
    const origin = req.headers.get("origin");
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "origin_not_allowed" }, 403);
    }
  }

  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `intake:ip:${ip}`, max: 20, windowSec: 600 },
    { key: `intake:lead:${body.lead_id ?? body.email ?? "anon"}`, max: 5, windowSec: 600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Weekday-anchored scheduling: the intake now asks which specific weekdays
  // the client can train. The day COUNT is derived from that list so the two
  // can never disagree. unavailable_training_days is the complement.
  const WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const trainingDays = (arr(body.training_days) ?? []).map((d: any) => String(d).toLowerCase()).filter((d: string) => WEEK_DAYS.includes(d));
  const trainingDaysSorted = WEEK_DAYS.filter((d) => trainingDays.includes(d));
  const unavailableDays = trainingDaysSorted.length
    ? WEEK_DAYS.filter((d) => !trainingDaysSorted.includes(d))
    : arr(body.unavailable_training_days);

  // Validate the basics. Day count is derived from the chosen weekdays when
  // present (so a 4-day picker can never store sessions_per_week=3), else the
  // explicit number for backward compatibility.
  const sessionsPerWeek = trainingDaysSorted.length || int(body.sessions_per_week);
  const timePerSession = int(body.time_per_session);
  if (sessionsPerWeek && (sessionsPerWeek < 1 || sessionsPerWeek > 7)) {
    return json({ error: "invalid_sessions_per_week" }, 400);
  }
  if (timePerSession && (timePerSession < 10 || timePerSession > 240)) {
    return json({ error: "invalid_time_per_session" }, 400);
  }

  // Validate constrained enums (soft, null on invalid rather than reject the
  // whole intake; the field is not surfaced to coach anyway).
  const pregnancyStatus = ALLOWED_PREGNANCY.includes(body.pregnancy_status)
    ? body.pregnancy_status : null;
  const coachVoicePref = ALLOWED_VOICE.includes(body.coach_voice_preference)
    ? body.coach_voice_preference : null;
  const checkInCadence = ALLOWED_CADENCE.includes(body.check_in_cadence_pref)
    ? body.check_in_cadence_pref : null;
  const weighinCadence = ALLOWED_CADENCE.includes(body.weighin_cadence_pref)
    ? body.weighin_cadence_pref : null;
  const measurementsCadence = ALLOWED_CADENCE.includes(body.measurements_cadence_pref)
    ? body.measurements_cadence_pref : null;
  const photosCadence = ALLOWED_CADENCE.includes(body.photos_cadence_pref)
    ? body.photos_cadence_pref : null;

  // SECURITY (panel P1-E): server-side consent gate. The SPA IntakeGate blocks
  // submission until these are accepted, but a crafted POST could otherwise
  // store a PAR-Q / health intake with no recorded consent. Enforce here so
  // health data is never persisted without consent on record.
  const consentsOk =
    bool(body.consent_18plus) === true &&
    bool(body.consent_coaching_not_medical) === true &&
    bool(body.consent_data_use) === true &&
    bool(body.legal_accepted) === true;
  if (!consentsOk) return json({ error: "consent_required" }, 403);

  // Persist intake
  const { data: intake, error } = await supabase
    .from("intake_responses")
    .insert({
      client_id: body.client_id ?? null,
      lead_id: body.lead_id ?? null,
      email: (body.email ?? null)?.toLowerCase?.() ?? null,

      // Thin (backwards-compat)
      goals: arr(body.goals),
      primary_goal: str(body.primary_goal),
      equipment: arr(body.equipment),
      time_per_session: timePerSession,
      sessions_per_week: sessionsPerWeek,
      experience_level: str(body.experience_level),
      history: str(body.history),
      injuries: str(body.injuries),
      food_restrictions: arr(body.food_restrictions),
      food_dislikes: str(body.food_dislikes),
      age: int(body.age),
      sex: str(body.sex),
      height_in: num(body.height_in),
      weight_lbs: num(body.weight_lbs),
      body_fat_estimate: num(body.body_fat_estimate),
      schedule_notes: str(body.schedule_notes),
      motivation: str(body.motivation),
      extra: body.extra ?? {},

      // Goal depth
      secondary_goals: arr(body.secondary_goals),
      goal_weight_lbs: num(body.goal_weight_lbs),
      goal_target_date: str(body.goal_target_date),
      twelve_month_identity: str(body.twelve_month_identity),
      past_attempts_at_goal: str(body.past_attempts_at_goal),

      // Body comp
      waist_in: num(body.waist_in),
      hip_in: num(body.hip_in),
      chest_in: num(body.chest_in),
      thigh_in: num(body.thigh_in),
      arm_in: num(body.arm_in),

      // Training history
      years_lifting: int(body.years_lifting),
      years_consistent: int(body.years_consistent),
      one_rm_squat_lbs: num(body.one_rm_squat_lbs),
      one_rm_bench_lbs: num(body.one_rm_bench_lbs),
      one_rm_deadlift_lbs: num(body.one_rm_deadlift_lbs),
      one_rm_ohp_lbs: num(body.one_rm_ohp_lbs),
      training_style_preference: str(body.training_style_preference),
      current_split: str(body.current_split),
      cardio_minutes_per_week: int(body.cardio_minutes_per_week),
      past_coaching_history: str(body.past_coaching_history),

      // Movement screen
      pain_aggravators: str(body.pain_aggravators),
      mobility_flags: body.mobility_flags ?? null,
      doctor_cleared: bool(body.doctor_cleared),
      pregnancy_status: pregnancyStatus,
      menstrual_tracking_opt_in: bool(body.menstrual_tracking_opt_in) ?? false,

      // Nutrition deep
      snacks_per_day: int(body.snacks_per_day),
      food_allergies: arr(body.food_allergies),
      cooking_ability: str(body.cooking_ability),
      eating_out_per_week: int(body.eating_out_per_week),
      alcohol_drinks_per_week: int(body.alcohol_drinks_per_week),
      caffeine_mg_per_day: int(body.caffeine_mg_per_day),
      water_oz_per_day: int(body.water_oz_per_day),
      supplements: arr(body.supplements),
      estimated_daily_calories: int(body.estimated_daily_calories),
      // What that intake has been doing to their weight + rate (anchors the
      // starting calorie target off real maintenance, not a generic estimate).
      daily_intake_weight_effect: ["gain", "lose", "maintain"].includes(body.daily_intake_weight_effect) ? body.daily_intake_weight_effect : null,
      weight_change_rate_lbs_per_week: (body.daily_intake_weight_effect === "gain" || body.daily_intake_weight_effect === "lose") ? num(body.weight_change_rate_lbs_per_week) : null,

      // Nutrition + meal timing (drives the per-meal split and peri-workout carbs)
      meals_per_day_pref: int(body.meals_per_day_pref),
      workout_time_of_day: str(body.workout_time_of_day),
      earliest_meal_time: str(body.earliest_meal_time),
      latest_meal_time: str(body.latest_meal_time),
      eating_constraints: str(body.eating_constraints),

      // Sleep + lifestyle
      sleep_consistency: str(body.sleep_consistency),
      stress_level: int(body.stress_level),
      stress_sources: str(body.stress_sources),
      job_activity: str(body.job_activity),
      daily_steps_estimate: int(body.daily_steps_estimate),
      recovery_practices: arr(body.recovery_practices),

      // Health flags
      medications: str(body.medications),
      chronic_conditions: arr(body.chronic_conditions),

      // Psychology
      coach_voice_preference: coachVoicePref,
      quit_triggers: str(body.quit_triggers),
      best_program_experience: str(body.best_program_experience),
      worst_program_experience: str(body.worst_program_experience),

      // Comms
      comms_best_time: str(body.comms_best_time),
      voice_notes_welcome: bool(body.voice_notes_welcome) ?? true,
      push_workout_reminders: bool(body.push_workout_reminders) ?? true,
      push_daily_checkin_reminder: bool(body.push_daily_checkin_reminder) ?? true,
      check_in_cadence_pref: checkInCadence,
      weighin_cadence_pref: weighinCadence,
      measurements_cadence_pref: measurementsCadence,
      photos_cadence_pref: photosCadence,

      // Consents
      consent_18plus: bool(body.consent_18plus) ?? false,
      consent_doctor_consulted: bool(body.consent_doctor_consulted) ?? false,
      consent_coaching_not_medical: bool(body.consent_coaching_not_medical) ?? false,
      consent_data_use: bool(body.consent_data_use) ?? false,

      // Fix B: requested_start_date (calendar day the client wants their
      // program to kick off). Applied by program-generate-tick when the
      // 3-hour delay elapses and the client_cycle is created.
      requested_start_date: str(body.requested_start_date),
      unavailable_training_days: unavailableDays,
      training_days: trainingDaysSorted,
    })
    .select("id")
    .single();
  if (error) { console.error("intake_insert_failed", error.message); return json({ error: "save_failed" }, 500); }

  // If we have a client and they're paid, mark intake_completed + kick program
  if (body.client_id) {
    const { data: client } = await supabase
      .from("clients")
      .select("id, tier, intake_completed_at, baseline, schedule")
      .eq("id", body.client_id)
      .maybeSingle();
    if (client) {
      // Update baseline/schedule snapshots on the client for fast read paths.
      // Deep fields go in too so program-generate and Today have richer
      // context without having to join intake_responses every render.
      const baseline = {
        ...(client.baseline ?? {}),
        equipment: body.equipment,
        time_per_session: timePerSession,
        sessions_per_week: sessionsPerWeek,
        experience_level: body.experience_level,
        injuries: body.injuries,
        weight_lbs: num(body.weight_lbs),
        height_in: num(body.height_in),
        age: int(body.age),
        sex: body.sex,
        // Deep
        goal_weight_lbs: num(body.goal_weight_lbs),
        years_lifting: int(body.years_lifting),
        one_rm: {
          squat: num(body.one_rm_squat_lbs),
          bench: num(body.one_rm_bench_lbs),
          deadlift: num(body.one_rm_deadlift_lbs),
          ohp: num(body.one_rm_ohp_lbs),
        },
        training_style_preference: body.training_style_preference,
        pain_aggravators: body.pain_aggravators,
        mobility_flags: body.mobility_flags ?? null,
        pregnancy_status: pregnancyStatus,
        coach_voice_preference: coachVoicePref,
      };
      const schedule = {
        ...(client.schedule ?? {}),
        sessions_per_week: sessionsPerWeek,
        training_days: trainingDaysSorted,
        time_per_session: timePerSession,
        notes: body.schedule_notes,
        cardio_minutes_per_week: int(body.cardio_minutes_per_week),
        comms_best_time: body.comms_best_time,
      };
      // Normalize and store social handles if provided
      const igHandle = normalizeInstagramHandle(body.instagram_handle ?? null);
      const tikHandle = normalizeTiktokHandle(body.tiktok_handle ?? null);
      const clientUpdate: any = {
        intake_completed_at: client.intake_completed_at ?? new Date().toISOString(),
        baseline,
        schedule,
        goal_statement: str(body.primary_goal) ?? client.goal_statement ?? null,
        goal_trigger: str(body.motivation) ?? str(body.twelve_month_identity) ?? null,
        goal_target_date: str(body.goal_target_date) ?? null,
      };
      // Active weekday schedule the calendar + Today anchor the program onto.
      if (trainingDaysSorted.length) clientUpdate.training_days = trainingDaysSorted;
      if (igHandle) clientUpdate.instagram_handle = igHandle;
      if (tikHandle) clientUpdate.tiktok_handle = tikHandle;

      // Program now comes from the best-fit template, staged as a DRAFT for the
      // coach to approve (see the intake-suggest-program call below), instead of
      // an auto-applied AI program. So we no longer schedule program-generate at
      // intake. The weekly AI adaptation path (program-update-weekly) is
      // unchanged and takes over once a program is live.

      await supabase.from("clients").update(clientUpdate).eq("id", client.id);

      // Record versioned consent in the client_consents ledger (the audit
      // trail proving what each client agreed to and when). The intake consent
      // step collects acceptance of the current required legal documents plus a
      // PAR-Q. Each gets a timestamped row stamped with the document version.
      try {
        const nowIso = new Date().toISOString();
        const consentRows: any[] = [];
        if (bool(body.legal_accepted)) {
          const { data: reqDocs } = await supabase
            .from("legal_documents")
            .select("slug, version")
            .eq("is_current", true).eq("required_at_intake", true);
          for (const d of reqDocs ?? []) {
            consentRows.push({ client_id: client.id, consent_type: d.slug, rule_version: d.version, value: "accepted", consented_at: nowIso });
          }
        }
        const parq = body.par_q && typeof body.par_q === "object" ? body.par_q : null;
        if (parq) {
          const anyYes = Object.values(parq).some((v) => v === true || v === "yes");
          consentRows.push({ client_id: client.id, consent_type: "par-q", rule_version: "1.0",
            value: JSON.stringify({ answers: parq, flagged: anyYes }), consented_at: nowIso });
          if (anyYes) {
            const { data: cc } = await supabase.from("clients").select("coach_id, assigned_coach_id").eq("id", client.id).maybeSingle();
            const coachId = cc?.assigned_coach_id ?? cc?.coach_id ?? null;
            await supabase.from("notifications").insert({
              coach_id: coachId, client_id: client.id, kind: "par_q_flag",
              title: "PAR-Q flag: confirm physician clearance",
              body: "This client answered yes to a readiness question. Confirm they have clearance from a physician before progressing training intensity.",
              link_path: "/",
            }).then(() => {}, () => {});
          }
        }
        if (bool(body.photo_media_consent)) {
          consentRows.push({ client_id: client.id, consent_type: "photo-media-consent", rule_version: "1.0", value: "accepted", consented_at: nowIso });
        }
        if (consentRows.length) {
          const { error: cErr } = await supabase.from("client_consents").insert(consentRows);
          if (cErr) console.error("intake_consent_ledger_failed", cErr.message);
        }
      } catch (e) {
        console.error("intake_consent_ledger_threw", e);
      }

      // Nutrition kicks inline, macros are not a 4-week program and should
      // show up in-app right away. AWAITED (was fire-and-forget) because the
      // Deno edge runtime terminates the callback's promise after the response
      // returns; the post-intake nutrition_targets row was landing zero times
      // in prod because of this. Costs ~5-10s on the intake submit response
      // but reliability beats speed for the launch loop.
      // Coached tiers (Solo, Solo+Calls, Group) get a best-fit program draft
      // staged for coach approval. Nutrition macros are a Group-only benefit:
      // the tier ladder is Solo sells adaptive programs, Group adds nutrition
      // plus weekly personal review plus calls.
      if (["group", "solo", "solo_calls"].includes(client.tier)) {
        const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        const base = Deno.env.get("SUPABASE_URL");
        const headers = {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${sr}`,
        };
        const payload = JSON.stringify({ client_id: client.id, trigger: "intake" });
        if (client.tier === "group") {
          try {
            const res = await fetch(`${base}/functions/v1/nutrition-generate`, { method: "POST", headers, body: payload });
            if (!res.ok) console.error("intake_nutrition_failed", await res.text().catch(() => res.status));
          } catch (e) {
            console.error("intake_nutrition_kickoff_failed", e);
          }
        }

        // Stage the best-fit program template as a DRAFT for coach approval.
        // Authorize the internal call with the shared cron secret (both
        // functions read the same CRON_SECRET env), which requireCronAuth accepts.
        try {
          const res = await fetch(`${base}/functions/v1/intake-suggest-program`, {
            method: "POST",
            headers: { ...headers, "x-cron-secret": Deno.env.get("CRON_SECRET") ?? "" },
            body: JSON.stringify({ client_id: client.id }),
          });
          if (!res.ok) console.error("intake_program_suggest_failed", await res.text().catch(() => res.status));
        } catch (e) {
          console.error("intake_program_suggest_kickoff_failed", e);
        }

        // Habits are NOT auto-seeded. The tracker starts empty; the client (or
        // coach) adds habits themselves, so we never ship placeholder habits
        // with broken emoji labels. (Was seedHabitsForClient; removed per review.)
      }
    }
  }

  // For leads: log event + advance status if 'new'
  if (body.lead_id) {
    await supabase.from("lead_events").insert({
      lead_id: body.lead_id, kind: "intake_completed",
      meta: { intake_id: intake.id, primary_goal: body.primary_goal },
    });
  }

  await logEvent(supabase, "intake.completed", {
    lead_id: body.lead_id ?? null,
    client_id: body.client_id ?? null,
    props: {
      intake_id: intake.id,
      primary_goal: body.primary_goal ?? null,
      sessions_per_week: sessionsPerWeek,
      time_per_session: timePerSession,
      experience_level: body.experience_level ?? null,
      has_injuries: !!(body.injuries && String(body.injuries).trim()),
      has_one_rm: !!(body.one_rm_squat_lbs || body.one_rm_bench_lbs || body.one_rm_deadlift_lbs),
      depth_score: countNonNull(body),
    },
  });

  return json({ intake_id: intake.id }, 200);
});

// Map a free-text primary_goal to one of four goal_kind buckets so we can
// pick the right default habit seed. Substring sniff (lowercased) so the
// intake quiz's softer wording ("I want to lean out", "feel less tired")
// still routes sanely. Order matters, most specific wins.
function goalKindFor(primaryGoal: string | null): "lose_fat" | "build_muscle" | "perform_better" | "feel_better" {
  const g = (primaryGoal ?? "").toLowerCase();
  if (!g) return "feel_better";
  if (g.includes("lose") || g.includes("fat") || g.includes("lean") || g.includes("cut") || g.includes("weight loss")) return "lose_fat";
  if (g.includes("muscle") || g.includes("build") || g.includes("bulk") || g.includes("gain") || g.includes("size") || g.includes("hypertrophy")) return "build_muscle";
  if (g.includes("perform") || g.includes("athlet") || g.includes("strong") || g.includes("strength") || g.includes("sport") || g.includes("competition")) return "perform_better";
  return "feel_better";
}

// Default habit seeds per goal_kind. Lowercase, casual, matches the joint
// jacob + nuno voice the rest of the app uses. Cadence is daily for the
// dailies, weekly for the weekly ones (so habit_streaks math still works).
function defaultHabitsFor(kind: "lose_fat" | "build_muscle" | "perform_better" | "feel_better"): Array<{ name: string; cadence: "daily" | "weekly"; icon?: string }> {
  switch (kind) {
    case "lose_fat":
      return [
        { name: "weigh in", cadence: "daily", icon: "scale" },
        { name: "10k steps", cadence: "daily", icon: "shoe" },
        { name: "hit protein target", cadence: "daily", icon: "drumstick" },
        { name: "hit water target", cadence: "daily", icon: "droplet" },
      ];
    case "build_muscle":
      return [
        { name: "hit protein target", cadence: "daily", icon: "drumstick" },
        { name: "8h sleep", cadence: "daily", icon: "moon" },
        { name: "no skipped workouts", cadence: "daily", icon: "dumbbell" },
        { name: "progressive overload PR", cadence: "weekly", icon: "trophy" },
      ];
    case "perform_better":
      return [
        { name: "hit protein target", cadence: "daily", icon: "drumstick" },
        { name: "8h sleep", cadence: "daily", icon: "moon" },
        { name: "warm-up + mobility before lifts", cadence: "daily", icon: "stretch" },
        { name: "active recovery day", cadence: "weekly", icon: "walk" },
      ];
    case "feel_better":
    default:
      return [
        { name: "hit protein target", cadence: "daily", icon: "drumstick" },
        { name: "8h sleep", cadence: "daily", icon: "moon" },
        { name: "10k steps", cadence: "daily", icon: "shoe" },
        { name: "weekly check-in", cadence: "weekly", icon: "clipboard" },
      ];
  }
}

// Auto-seed the habits table for a freshly-onboarded client. Hard-skip if
// the client already has any habits (active or not), so we never stomp on
// coach-added or client-added rows on a re-submitted intake.
async function seedHabitsForClient(supabase: any, clientId: string, primaryGoal: string | null): Promise<void> {
  // Existence check first, single round-trip, head:true so no payload.
  const { count, error: countErr } = await supabase
    .from("habits")
    .select("id", { count: "exact", head: true })
    .eq("client_id", clientId);
  if (countErr) {
    console.error("seed_habits_count_failed", countErr.message);
    return;
  }
  if ((count ?? 0) > 0) return;

  const kind = goalKindFor(primaryGoal);
  const seeds = defaultHabitsFor(kind);
  const rows = seeds.map((h) => ({
    client_id: clientId,
    name: h.name,
    cadence: h.cadence,
    icon: h.icon ?? null,
    target_per_week: h.cadence === "weekly" ? 1 : null,
    is_active: true,
  }));

  const { error: insErr } = await supabase.from("habits").insert(rows);
  if (insErr) {
    console.error("seed_habits_insert_failed", insErr.message);
    return;
  }
  // Tag the event so we can audit/measure adoption later. The `auto_seeded`
  // marker lives in the event stream, since the habits schema doesn't have
  // a source column (and we want to avoid a migration just for provenance).
  await logEvent(supabase, "habits.auto_seeded", {
    client_id: clientId,
    props: { goal_kind: kind, count: rows.length, source: "auto_seeded" },
  });
}

// Rough completeness signal, how many of the deep fields the user filled.
// Goes into the lead/client event log so we can see whether the deep intake
// is actually getting filled vs people speed-skipping.
function countNonNull(body: any): number {
  const fields = [
    "primary_goal", "goal_weight_lbs", "goal_target_date", "twelve_month_identity",
    "past_attempts_at_goal", "waist_in", "hip_in", "chest_in", "thigh_in", "arm_in",
    "years_lifting", "one_rm_squat_lbs", "one_rm_bench_lbs", "one_rm_deadlift_lbs",
    "one_rm_ohp_lbs", "training_style_preference", "current_split",
    "cardio_minutes_per_week", "past_coaching_history", "pain_aggravators",
    "doctor_cleared", "pregnancy_status", "snacks_per_day", "cooking_ability",
    "alcohol_drinks_per_week", "caffeine_mg_per_day", "water_oz_per_day",
    "estimated_daily_calories", "daily_intake_weight_effect", "sleep_consistency", "stress_level",
    "stress_sources", "job_activity", "daily_steps_estimate", "medications",
    "coach_voice_preference", "quit_triggers", "best_program_experience",
    "worst_program_experience", "comms_best_time", "check_in_cadence_pref",
  ];
  let n = 0;
  for (const f of fields) {
    const v = body[f];
    if (v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)) n++;
  }
  return n;
}
