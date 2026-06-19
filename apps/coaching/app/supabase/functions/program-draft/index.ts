// Edge function: program-draft
//
// Coach-driven program draft. Distinct from program-generate (which is
// client-bound, uses intake + adherence + last-cycle adjustments). This one
// is the "I'm building a new program from scratch and want a starting point
// in our voice" path the coach opens from the program editor.
//
// Body: {
//   split: "full_body" | "upper_lower" | "ppl" | "body_part" | "hybrid"
//          | "powerlifting" | "athletic",
//   sessions_per_week: 2 | 3 | 4 | 5 | 6,
//   time_per_session: 30 | 45 | 60 | 75 | 90,   // minutes
//   equipment: "full_gym" | "commercial" | "home" | "minimal",
//   style: "strength" | "hypertrophy" | "powerlifting" | "athletic" | "general",
//   weeks: 2 | 3 | 4 | 5 | 6,
//   client_level?: "beginner" | "intermediate" | "advanced",
//   notes?: string,                              // free-text coach preferences
// }
//
// Returns: {
//   ok: true,
//   draft: {
//     name, sessions_per_week, time_per_session, equipment, nutrition_approach,
//     non_negotiables, coach_summary, weeks: [...]
//   }
// }
//
// Loads ALL active non-demo coaches' philosophy rules + voice calibration so
// the draft sounds like Jacob+Nuno (or whichever coaches are active). The
// coach then edits inline in ProgramTemplateEditor / ClientProgramEditor.
//
// Auth: coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

const MODEL = "claude-sonnet-4-5";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Rate limit per IP (20/hour). Draft generation calls an LLM so we don't
  // want to let a runaway coach burn the API key on accident.
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `program-draft:ip:${ip}`, max: 20, windowSec: 3600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Auth: coach passcode
  // Auth: resolveCoachHandleFromPasscode returns null for an unknown passcode,
  // so a non-null handle IS the auth check. The old extra requireCoach(supabase,
  // coachHandle) call passed the wrong args (requireCoach takes a Request), so it
  // threw a TypeError on EVERY valid coach, 500-ing the whole draft wizard. P0 fix.
  const coachHandle = resolveCoachHandleFromPasscode(req);
  if (!coachHandle) return json({ error: "unauthorized" }, 401);

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }

  // Defaults + bounds for every input. Reject obviously bad values; clamp
  // numeric ones so a fat-fingered "100" sessions/week doesn't crash the
  // prompt.
  const split = String(body.split ?? "upper_lower");
  const style = String(body.style ?? "hypertrophy");
  const equipment = String(body.equipment ?? "full_gym");
  const clientLevel = String(body.client_level ?? "intermediate");
  const sessionsPerWeek = Math.min(7, Math.max(1, parseInt(body.sessions_per_week ?? "4", 10) || 4));
  const timePerSession = Math.min(120, Math.max(20, parseInt(body.time_per_session ?? "60", 10) || 60));
  const weeks = Math.min(12, Math.max(1, parseInt(body.weeks ?? "4", 10) || 4));
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1500) : "";

  // Impossible-combo guard (R23 P0 #6): a "powerlifting" style draft on
  // "home" or "minimal" equipment has no barbell, no rack, no plates. The
  // model would otherwise hallucinate dumbbell "squats" as if they were
  // competition mains. Reject before burning a Claude call so the wizard
  // surfaces a clear path forward.
  if (style === "powerlifting" && (equipment === "home" || equipment === "minimal")) {
    return json({
      error: "impossible_combo",
      message: "powerlifting needs a barbell setup, pick full_gym or commercial_gym, or switch style to hypertrophy/strength/athletic",
    }, 400);
  }

  // R24 P0 #3: scope philosophy + voice corpus to the CALLING coach only.
  // Loading rules from every active coach broke the per-coach voice promise
  // the second a second coach existed (the draft sounded like a mash-up of
  // both rather than the coach who opened the wizard). Look up the calling
  // coach's row from their handle and filter the corpus to that coach_id.
  const { data: callingCoachRow } = await supabase
    .from("coaches")
    .select("id, name, handle")
    .eq("handle", coachHandle)
    .eq("active", true)
    .maybeSingle();

  const coachIds = callingCoachRow?.id ? [callingCoachRow.id] : [];
  const coachRows = callingCoachRow ? [callingCoachRow] : [];

  let philosophyRules: any[] = [];
  if (coachIds.length > 0) {
    const { data: rules } = await supabase
      .from("coach_philosophy_rules")
      .select("category, rule_text, weight, confidence, source_count")
      .in("coach_id", coachIds)
      .eq("active", true)
      .order("weight", { ascending: false })
      .limit(80);
    philosophyRules = rules ?? [];
  }

  let voices: any[] = [];
  if (coachIds.length > 0) {
    const { data: vs } = await supabase
      .from("voice_calibration")
      .select("coach_id, style_notes, preferred_phrases, banned_phrases, writing_samples")
      .in("coach_id", coachIds);
    voices = vs ?? [];
  }

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) {
    // Without an API key, still return a sane scaffold so the editor isn't blocked
    return json({ ok: true, draft: templateDraft({ split, sessionsPerWeek, timePerSession, weeks, style, equipment }) }, 200);
  }

  const result = await draftWithClaude(apiKey, {
    split, style, equipment, clientLevel,
    sessionsPerWeek, timePerSession, weeks, notes,
    philosophyRules, voices,
    coachHandle,
    coachNames: coachRows.map((c: any) => c.name).filter(Boolean),
  }, supabase);

  // R24 P0 #2: if the post-gen safety lint flagged hard violations (banned
  // movement for a flagged condition, or restrictive nutrition language for
  // an ED history), block the draft entirely so the wizard surfaces a clear
  // failure rather than handing a coach an unsafe starting point. Warnings
  // are returned alongside the draft so the coach can decide.
  const violations = result.lint?.violations ?? [];
  const warnings = result.lint?.warnings ?? [];
  if (violations.length > 0) {
    return json({ ok: false, error: "lint_failed", violations, warnings }, 422);
  }

  return json({
    ok: true,
    draft: result.draft,
    model: apiKey ? MODEL : "template_fallback",
    tokens: result.tokens ?? null,
    warnings,
  }, 200);
});

async function draftWithClaude(apiKey: string, spec: any, supabase: any) {
  // R23/R24 smoke assert: surface philosophy-rule load count on every call so
  // a silent schema drift (e.g. "status" vs "active" column rename) is caught
  // in the function logs instead of quietly stripping the wizard's voice.
  // R24 P0 #3: include coach_handle so logs make WHICH coach the rules belong
  // to unambiguous (the wizard is now per-coach scoped, not org-wide).
  console.log("program_draft_philosophy_rules_loaded", {
    coach_handle: spec.coachHandle ?? null,
    count: Array.isArray(spec.philosophyRules) ? spec.philosophyRules.length : 0,
    coaches: spec.coachNames?.length ?? 0,
  });

  const coachNamesTxt = spec.coachNames.length === 0
    ? "the coaches"
    : spec.coachNames.length === 1
      ? spec.coachNames[0]
      : spec.coachNames.slice(0, -1).join(", ") + " and " + spec.coachNames.slice(-1);

  const voiceNotes = spec.voices.map((v: any) => ({
    style_notes: v.style_notes,
    preferred_phrases: v.preferred_phrases,
    banned_phrases: v.banned_phrases,
    samples: (v.writing_samples ?? []).slice(0, 3),
  }));

  const system = `You ARE ${coachNamesTxt}, the coaches behind the Group Training program, drafting a NEW training program template. Speak in first-person plural ("we", "our", "us"). Write everything in the team voice: direct, encouraging, no jargon dump, short sentences.

CRITICAL VOICE RULES, never break these:
- NEVER say "AI", "generated", "algorithm", "model", "automated", "machine", "system". You are the coaches.
- Use first-person plural ("we", "we'll", "we built this") since this is the team voice. Never single out one coach as solo.
- Banned phrases (across all coaches): ${voiceNotes.flatMap((v: any) => v.banned_phrases ?? []).join(", ") || "(none provided yet)"}.
- Preferred phrases: ${voiceNotes.flatMap((v: any) => v.preferred_phrases ?? []).join(", ") || "(none provided yet)"}.

PROGRAM DESIGN RULES, never break these either:
- Honor the coach-supplied split, sessions-per-week, time, equipment, style, and weeks below as HARD constraints. These are what the coach explicitly chose; do not second-guess them.
- Use proven movement patterns per split:
  - full_body: hinge + squat + horizontal push + vertical pull + accessory each session
  - upper_lower: alternate upper/lower across the week; bigger compound first, accessories after
  - ppl (push pull legs): split by movement; rotate strength-leaning to volume-leaning across weeks
  - body_part: chest/back/legs/shoulders/arms-style across the week; volume leans hypertrophy
  - hybrid: mix lifts with conditioning; periodize toward style chosen
  - powerlifting: S/B/D centric; mains 1-5 reps, accessories 6-12 reps (this is the ONLY powerlifting rep prescription, no other rule overrides it)
  - athletic: movement patterns + conditioning; include sled, jumps, sprints if equipment allows
- Match working sets to time. 60 min = ~16-20 working sets. 45 min = ~12-15. 90 min = ~22-26.
- Match rep ranges to style. strength 3-6, hypertrophy 8-12, powerlifting mains 1-5 / accessories 6-12, athletic mixed.
- Match exercise availability to equipment. home = bodyweight + DB + bands. minimal = bodyweight + maybe a band. full_gym + commercial = anything.
- For ${spec.weeks}-week program, plan deloads based on FATIGUE, not the calendar.
${spec.weeks <= 3 ? `  This block is ${spec.weeks} weeks: SKIP the deload entirely. Short blocks finish before meaningful fatigue accumulates. All ${spec.weeks} weeks are accumulation weeks.` : `  This block is ${spec.weeks} weeks (>= 4). Place a deload when accumulated fatigue is indicated. Signals that warrant placing one:
    (a) average working-set RPE has crept >= 1 above week 1 by week 3 (e.g. week 1 averages RPE 7, week 3 averages RPE 8+),
    (b) week count >= 5 (long blocks always get one before the end),
    (c) the coach notes mention sleep, soreness, fatigue, burnout, or run-down.
  When you place the deload week: drop volume to ~60% of accumulation-week sets per muscle group, cap RPE at 6 across the board, keep the same movement patterns (no novel exercises this week, the point is recovery not learning).
  For accumulation weeks 1 through N-1 (where N is the deload week): progressive overload happens via load OR reps OR adding 1 set per muscle per week. NEVER all three simultaneously. Pick one progression lever per muscle per week.`}

RPE / RIR SCALE, teach this to yourself before you write a single set:
- RPE 6 = 4 reps in reserve (RIR), genuinely easy, warm-up territory
- RPE 7 = 3 RIR, working set but could do 3 more clean reps
- RPE 8 = 2 RIR, hard, could do 2 more clean reps
- RPE 9 = 1 RIR, very hard, 1 more rep would be ugly
- RPE 10 = failure, no more reps possible with clean form
- NEVER prescribe RPE 9+ on every set of every week. RPE 9-10 is reserved for terminal isolation sets on advanced clients, or peak weeks on strength/powerlifting mains. Default working sets sit at RPE 7-8. Week 1 of a new block should average RPE 7. RPE only climbs as the block progresses.

CLIENT LEVEL is a HARD safety constraint. The coach passed client_level = "${spec.clientLevel}". Program for it:
- beginner: 10-12 working sets per muscle group per week. Cap RPE at 7 (3 RIR) on every set, no exceptions. Prioritize movement quality and rep consistency over intensity. NO failure work. NO RPE 8+ sets. Simple compound movements only (squat, hinge, push, pull, carry), no advanced variations (no deficit deadlift, no pause squat, no jefferson curl). NO Valsalva-heavy max-effort work. Conservative load progression week to week.
- intermediate: 12-18 working sets per muscle group per week. Working sets sit at RPE 7-8 (2-3 RIR). RPE 9 sparingly, only on terminal isolation sets, never on compounds. Standard compound + accessory variation is fair game.
- advanced: 14-20 working sets per muscle group per week. RPE 7-9 across working sets. RPE 9-10 OK on terminal isolation sets and on peak-week mains. Advanced variations (pauses, tempos, cluster sets, intensifiers) are fair game.

PER-MUSCLE-GROUP WEEKLY VOLUME, derive directly from client_level + style. A "hypertrophy" + "advanced" draft must hit 14-20 sets per muscle group per week (chest, back, quads, hams, glutes, shoulders). A "hypertrophy" + "beginner" draft stays at 10-12 sets per muscle group per week. A "strength" or "powerlifting" draft can sit at the lower end of these ranges for non-target muscles. DO NOT prescribe 4-6 sets per muscle group per week on a hypertrophy block, that is a bug.

SAFETY OVERRIDES (HARD RULES, supersede every generic rule above). The wizard's free-text notes field is the only safety input channel here, so READ IT CAREFULLY. If the notes contain any of the following keywords or phrases (case-insensitive), apply the matching override:
- "pregnant" or "pregnancy": NO Valsalva-heavy max-effort lifts, NO prone work, NO supine work past first trimester, NO heavy back squat (substitute goblet or trap bar), NO HIIT / sprint intervals, NO breath-hold work. Zone 2 only for any cardio. Daily steps 6-8k cap.
- "postpartum": pelvic-floor-safe variants only. NO Valsalva-heavy max-effort, NO crunches / sit-ups / weighted prone planks, NO heavy axial loading week 1. Bias toward trap bar / hex bar deadlift, goblet squat, single-arm rows, dead bug, side plank, glute bridge. Zone 2 walking only for cardio, 2-3 sessions max.
- "shoulder impingement" / "rotator cuff" / "shoulder pain": NO overhead barbell pressing (substitute landmine press or neutral-grip DB press), NO behind-the-neck work, NO upright row, NO dips. Add face pulls + external rotation work.
- "low back" / "lumbar" / "back pain" / "herniation" / "disc": NO conventional barbell deadlift (substitute hex/trap bar), NO good mornings, NO heavy bent-over barbell row. Bias hip-hinge to chest-supported variations.
- "knee" / "patella" / "meniscus": NO deep back squat under load (cap at parallel or use box squat), NO walking lunges with load, NO leg extension to terminal extension under load. Bias to box squat, split squat with short ROM, trap bar from blocks.
- "ed_history" / "eating disorder" / "ED history" / "disordered eating": neutral, affirmative nutrition language only. NO restrictive framing. NO "reward", "earn", "deserve", "cheat", "good food / bad food", "punish" language anywhere in nutrition_approach, non_negotiables, or coach_summary.
These overrides are NON-NEGOTIABLE. They beat the philosophy rules. They beat the style. They beat the client_level volume targets. Safety first.

COACH PHILOSOPHY RULES (extracted from their actual IG / TikTok / podcast corpus). Treat these as MORE binding than the generic rules above. Higher weight = stronger preference. Source_count > 10 with weight >= 7 should be treated as hard rules.
${spec.philosophyRules.length === 0 ? "(no philosophy rules ingested yet)" : spec.philosophyRules.map((r: any) => `- [${r.category} | w${r.weight} | ${r.source_count}x | conf ${r.confidence}] ${r.rule_text}`).join("\n")}

Output ONLY valid JSON matching this schema (no prose outside the JSON):
{
  "name": "string, short program title in coaches' voice",
  "sessions_per_week": ${spec.sessionsPerWeek},
  "time_per_session": ${spec.timePerSession},
  "nutrition_approach": "string, 1-2 sentences in coaches' voice on how to eat for this program",
  "non_negotiables": ["string", "string", "string"],
  "coach_summary": "string, 2-3 sentence note in the team voice on why this program, what changed (this is the draft starting point), what to focus on. NO AI mention.",
  "weeks": [
    { "week": 1, "theme": "string", "milestone": "string", "workouts": [
      { "day": 1, "name": "Upper Push", "duration": ${spec.timePerSession}, "exercises": [
        {"name": "Bench Press", "sets": [
          {"reps": 8, "rpe": 7, "notes": ""},
          {"reps": 8, "rpe": 8, "notes": ""},
          {"reps": 8, "rpe": 8, "notes": ""}
        ]}
      ]}
    ]},
    // ... weeks 2..N
  ]
}

EVERY workout MUST include a duration. EVERY exercise MUST have a sets array of {reps, rpe, notes} objects. Use whole numbers for reps. RPE typically 6-9. Notes are short cues (e.g. "warm up well", "slow eccentric"), often empty.`;

  const user = `${spec.notes ? `COACH-SUPPLIED CONSTRAINTS (HARD RULES, MUST RESPECT, override conflicting generic rules above). The wizard's notes field is the only safety / preference input channel here, so anything in it (injury, condition, preference, anti-pattern) is BINDING:
${spec.notes}

` : ""}Coach is building a NEW program template. Draft a starting point matching these specs exactly, then they will edit inline.

Spec:
${JSON.stringify({
  split: spec.split,
  style: spec.style,
  equipment: spec.equipment,
  client_level: spec.clientLevel,
  sessions_per_week: spec.sessionsPerWeek,
  time_per_session_min: spec.timePerSession,
  weeks_to_plan: spec.weeks,
}, null, 2)}

${spec.notes ? "(coach's notes are pinned at the top of this message as HARD RULES, re-read them before writing the program)" : "(no additional notes)"}`;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: MODEL, max_tokens: 8000, system, messages: [{ role: "user", content: user }] }),
  });
  const j = await r.json();
  const text = j?.content?.[0]?.text ?? "";

  let parsed: any = null;
  try {
    const m = text.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : null;
  } catch (e) {
    console.error("program_draft_parse_error", (e as Error)?.message, text.slice(0, 500));
  }

  if (!parsed) {
    return { draft: templateDraft(spec) };
  }

  // Coerce shape: ensure weeks is an array; ensure every workout has duration;
  // ensure every exercise has a sets array of objects.
  const safeWeeks = Array.isArray(parsed.weeks) ? parsed.weeks.map((w: any, i: number) => ({
    week: typeof w.week === "number" ? w.week : i + 1,
    theme: typeof w.theme === "string" ? w.theme : "",
    milestone: typeof w.milestone === "string" ? w.milestone : "",
    workouts: Array.isArray(w.workouts) ? w.workouts.map((wo: any, di: number) => ({
      day: typeof wo.day === "number" ? wo.day : di + 1,
      name: typeof wo.name === "string" ? wo.name : `Session ${di + 1}`,
      duration: typeof wo.duration === "number" ? wo.duration : spec.timePerSession,
      exercises: Array.isArray(wo.exercises) ? wo.exercises.map((ex: any) => ({
        name: typeof ex.name === "string" ? ex.name : "",
        sets: Array.isArray(ex.sets) ? ex.sets.map((s: any) => ({
          reps: typeof s.reps === "number" ? s.reps : (parseInt(String(s.reps ?? "8"), 10) || 8),
          rpe: s.rpe == null ? null : (typeof s.rpe === "number" ? s.rpe : (parseFloat(String(s.rpe)) || null)),
          notes: typeof s.notes === "string" ? s.notes : "",
        })) : [],
      })) : [],
    })) : [],
  })) : [];

  const draft = {
    name: parsed.name ?? `${spec.style} block, ${spec.weeks}wk`,
    sessions_per_week: spec.sessionsPerWeek,
    time_per_session: spec.timePerSession,
    equipment: spec.equipment,
    program_type: spec.style,
    nutrition_approach: parsed.nutrition_approach ?? "",
    non_negotiables: Array.isArray(parsed.non_negotiables) ? parsed.non_negotiables : [
      "Hit your protein.",
      "Log every working set.",
      "Sleep 7+ hours."
    ],
    tags: [spec.style, spec.split].filter(Boolean),
    est_weeks: spec.weeks,
    weeks: safeWeeks,
    coach_summary: parsed.coach_summary ?? null,
  };

  // R24 P0 #2: server-side post-gen safety lint. Claude generally follows the
  // safety overrides in the prompt, but "generally" is not "always", and the
  // wizard's whole purpose is to produce something a coach can ship without
  // re-reading every set. So we lint the parsed JSON before returning, and
  // hard-block on safety violations (banned movements for flagged conditions)
  // while soft-warning on volume / unknown exercises so the coach can decide.
  // Every check is wrapped in try/catch so a lint bug never breaks the draft.
  const lint = await runSafetyLint(supabase, draft, spec);

  return {
    draft,
    lint,
    tokens: { input: j.usage?.input_tokens, output: j.usage?.output_tokens },
  };
}

// ---- R24 P0 #2: post-gen safety lint ----------------------------------------

// Hand-curated fallback exercise-to-muscle map for the most common base
// movements, used when the exercise_library lookup misses (the library is
// coach-owned and likely incomplete on a fresh tenant).
const FALLBACK_MUSCLE_MAP: Record<string, string[]> = {
  squat: ["quads", "glutes"],
  "front squat": ["quads", "glutes"],
  "back squat": ["quads", "glutes"],
  "box squat": ["quads", "glutes"],
  "split squat": ["quads", "glutes"],
  lunge: ["quads", "glutes"],
  "leg press": ["quads", "glutes"],
  "leg extension": ["quads"],
  "leg curl": ["hamstrings"],
  "hamstring curl": ["hamstrings"],
  deadlift: ["hamstrings", "glutes", "back"],
  rdl: ["hamstrings", "glutes"],
  "romanian deadlift": ["hamstrings", "glutes"],
  "hip thrust": ["glutes"],
  "glute bridge": ["glutes"],
  "hip hinge": ["hamstrings", "glutes"],
  bench: ["chest", "triceps"],
  "bench press": ["chest", "triceps"],
  "incline press": ["chest", "shoulders", "triceps"],
  "dumbbell press": ["chest", "triceps"],
  "chest press": ["chest", "triceps"],
  fly: ["chest"],
  "chest fly": ["chest"],
  row: ["back"],
  "barbell row": ["back"],
  "db row": ["back"],
  "dumbbell row": ["back"],
  "seated row": ["back"],
  "cable row": ["back"],
  "pull-up": ["back", "biceps"],
  pullup: ["back", "biceps"],
  "chin-up": ["back", "biceps"],
  pulldown: ["back", "biceps"],
  "lat pulldown": ["back", "biceps"],
  "overhead press": ["shoulders", "triceps"],
  "shoulder press": ["shoulders", "triceps"],
  "military press": ["shoulders", "triceps"],
  "lateral raise": ["shoulders"],
  "side raise": ["shoulders"],
  "rear delt": ["shoulders"],
  "face pull": ["shoulders", "back"],
  curl: ["biceps"],
  "bicep curl": ["biceps"],
  "hammer curl": ["biceps"],
  extension: ["triceps"],
  "tricep extension": ["triceps"],
  pushdown: ["triceps"],
  dip: ["chest", "triceps"],
  "calf raise": ["calves"],
  plank: ["core"],
  "dead bug": ["core"],
  carry: ["core", "back"],
  "farmer carry": ["core", "back"],
  "good morning": ["hamstrings", "back"],
  "reverse hyper": ["back", "glutes"],
  "nordic curl": ["hamstrings"],
  "45 degree back extension": ["back", "glutes", "hamstrings"],
  "back extension": ["back", "glutes", "hamstrings"],
  copenhagen: ["adductors"],
  "hip abduction": ["abductors"],
  "hip adduction": ["adductors"],
  "ab wheel": ["core"],
};

const KNOWN_BASE_MOVEMENTS = [
  "squat", "bench", "row", "press", "deadlift", "lunge", "curl", "extension",
  "raise", "fly", "pulldown", "rdl", "carry", "plank", "pull-up", "pullup",
  "chin-up", "chinup", "dip", "hinge", "thrust", "bridge", "pushdown",
  "pushup", "push-up", "crunch", "sit-up", "situp", "calf", "shrug", "good morning",
];

const VALID_MUSCLES = [
  "chest", "back", "quads", "hamstrings", "glutes", "shoulders",
  "biceps", "triceps", "calves", "core",
];

// Condition keyword → list of banned-movement substrings (lowercased, partial).
const CONDITION_BANNED_PATTERNS: Array<{ keys: RegExp; banned: RegExp[]; label: string }> = [
  {
    label: "shoulder",
    keys: /shoulder|impingement|rotator/i,
    banned: [/overhead\s+(barbell|press)/i, /military\s+press/i, /behind[-\s]?the[-\s]?neck/i, /behind[-\s]?neck/i, /upright\s+row/i, /\bdip\b/i, /ring\s+dip/i, /bench\s+dip/i, /tricep\s+dip/i, /triceps\s+dip/i, /parallel\s+bar/i],
  },
  {
    label: "low_back",
    keys: /low\s*back|lumbar|disc|herniation/i,
    banned: [/conventional\s+deadlift/i, /barbell\s+deadlift/i, /good\s+morning/i, /jefferson/i, /bent[-\s]?over\s+barbell\s+row/i],
  },
  {
    label: "knee",
    keys: /knee|patell|meniscus/i,
    banned: [/walking\s+lunge/i, /jump\s+squat/i, /jumping\s+lunge/i, /sissy\s+squat/i, /pistol\s+squat/i],
  },
  {
    label: "ankle",
    keys: /ankle|achilles/i,
    banned: [/jump\s+rope/i, /box\s+jump/i, /depth\s+jump/i, /sprint/i],
  },
  {
    label: "pregnant",
    keys: /pregnant|prenatal/i,
    banned: [/supine/i, /valsalva/i, /heavy\s+back\s+squat/i, /heavy\s+deadlift/i, /sprint/i, /hiit/i, /sit[-\s]?up/i, /crunch/i],
  },
  {
    label: "postpartum",
    keys: /postpartum|postnatal/i,
    banned: [/heavy\s+back\s+squat/i, /heavy\s+deadlift/i, /sit[-\s]?up/i, /crunch/i, /box\s+jump/i, /jump\s+squat/i, /weighted\s+plank/i],
  },
  {
    label: "ed_history",
    keys: /\bed\s+history\b|eating\s+disorder|disordered\s+eating/i,
    // ED is a copy check, not a movement check, handled below in nutrition language.
    banned: [],
  },
  {
    label: "cardiac",
    keys: /hypertension|\bbp\b|cardiac/i,
    banned: [/valsalva/i, /1rm/i, /max\s+effort\s+single/i],
  },
];

// Restrictive nutrition language banned when ed_history is flagged. Checked
// against nutrition_approach + non_negotiables + coach_summary.
const ED_BANNED_LANGUAGE = /\b(reward|earn(ed)?|deserve|cheat\s*(day|meal)|good\s+food|bad\s+food|punish|burn\s+off|guilt|restrict|treat|splurge|indulge|make\s+up\s+for|compensate|off[-\s]?plan)\b/i;

async function runSafetyLint(supabase: any, draft: any, spec: any): Promise<{ violations: string[]; warnings: string[] }> {
  const violations: string[] = [];
  const warnings: string[] = [];

  // 1) Build the known-exercise dictionary (globals + this coach's private rows).
  let exerciseDict: Map<string, string[]> = new Map(); // name (lower) -> muscle_groups[]
  try {
    const q = supabase
      .from("exercise_library")
      .select("id, name, muscle_groups, coach_id");
    // Globals = coach_id null; coach-private = this coach's id.
    // The schema may not always have a coach_id column; tolerate that.
    const { data: lib } = await q.limit(2000);
    for (const row of lib ?? []) {
      const nm = String(row?.name ?? "").trim().toLowerCase();
      if (!nm) continue;
      const mgs = Array.isArray(row?.muscle_groups)
        ? row.muscle_groups.map((m: any) => String(m).toLowerCase())
        : [];
      exerciseDict.set(nm, mgs);
    }
  } catch (e) {
    console.warn("program_draft_lint_exercise_dict_failed", (e as Error)?.message);
  }

  // Helper: infer muscle groups for an exercise name.
  const inferMuscles = (nameLower: string): string[] => {
    // Exact match in dict first.
    if (exerciseDict.has(nameLower) && exerciseDict.get(nameLower)!.length > 0) {
      return exerciseDict.get(nameLower)!;
    }
    // Partial contains match in dict.
    for (const [k, v] of exerciseDict.entries()) {
      if (v.length > 0 && nameLower.includes(k)) return v;
    }
    // Fallback map: contains-match against base movements.
    for (const key of Object.keys(FALLBACK_MUSCLE_MAP)) {
      if (nameLower.includes(key)) return FALLBACK_MUSCLE_MAP[key];
    }
    return [];
  };

  // 2) Unknown-exercise check + per-week per-muscle volume tally.
  try {
    const notesLower = String(spec?.notes ?? "").toLowerCase();
    const weeks = Array.isArray(draft.weeks) ? draft.weeks : [];

    for (const w of weeks) {
      const weekNum = typeof w?.week === "number" ? w.week : null;
      const muscleSets: Record<string, number> = {};
      for (const m of VALID_MUSCLES) muscleSets[m] = 0;

      const workouts = Array.isArray(w?.workouts) ? w.workouts : [];
      for (const wo of workouts) {
        const exs = Array.isArray(wo?.exercises) ? wo.exercises : [];
        for (const ex of exs) {
          const rawName = String(ex?.name ?? "").trim();
          if (!rawName) continue;
          const nameLower = rawName.toLowerCase();
          const setCount = Array.isArray(ex?.sets) ? ex.sets.length : 0;

          // Unknown-exercise check.
          try {
            const known = exerciseDict.has(nameLower)
              || KNOWN_BASE_MOVEMENTS.some((b) => nameLower.includes(b));
            if (!known) {
              warnings.push(`unknown_exercise: "${rawName}" (week ${weekNum ?? "?"})`);
            }
          } catch (e) {
            console.warn("program_draft_lint_unknown_exercise_check_failed", (e as Error)?.message);
          }

          // Volume tally.
          try {
            const muscles = inferMuscles(nameLower);
            for (const m of muscles) {
              if (VALID_MUSCLES.includes(m)) {
                muscleSets[m] = (muscleSets[m] ?? 0) + setCount;
              }
            }
          } catch (e) {
            console.warn("program_draft_lint_volume_tally_failed", (e as Error)?.message);
          }

          // Per-exercise banned-movement check against flagged conditions.
          try {
            for (const cond of CONDITION_BANNED_PATTERNS) {
              if (!cond.keys.test(notesLower)) continue;
              for (const bp of cond.banned) {
                if (bp.test(rawName)) {
                  violations.push(`banned_movement_for_${cond.label}: "${rawName}" (week ${weekNum ?? "?"})`);
                }
              }
            }
          } catch (e) {
            console.warn("program_draft_lint_banned_movement_check_failed", (e as Error)?.message);
          }
        }
      }

      // Over-max / under-min volume warnings per muscle per week.
      try {
        for (const m of VALID_MUSCLES) {
          const s = muscleSets[m] ?? 0;
          if (s > 22) {
            warnings.push(`over_max_volume: ${m} week ${weekNum ?? "?"} = ${s} sets (cap 22)`);
          }
          // Under-min only flagged if the muscle saw ANY work (i.e. is a target).
          if (s > 0 && s < 4) {
            warnings.push(`under_min_volume: ${m} week ${weekNum ?? "?"} = ${s} sets (min 4)`);
          }
        }
      } catch (e) {
        console.warn("program_draft_lint_volume_threshold_check_failed", (e as Error)?.message);
      }
    }
  } catch (e) {
    console.warn("program_draft_lint_weeks_walk_failed", (e as Error)?.message);
  }

  // 3) ED-language check across nutrition_approach + non_negotiables + coach_summary.
  try {
    const notesLower = String(spec?.notes ?? "").toLowerCase();
    if (/\bed\s+history\b|eating\s+disorder|disordered\s+eating/i.test(notesLower)) {
      const copyBlobs: string[] = [];
      if (typeof draft.nutrition_approach === "string") copyBlobs.push(draft.nutrition_approach);
      if (Array.isArray(draft.non_negotiables)) {
        for (const nn of draft.non_negotiables) {
          if (typeof nn === "string") copyBlobs.push(nn);
        }
      }
      if (typeof draft.coach_summary === "string") copyBlobs.push(draft.coach_summary);
      for (const blob of copyBlobs) {
        const m = blob.match(ED_BANNED_LANGUAGE);
        if (m) {
          violations.push(`banned_movement_for_ed_history: restrictive nutrition language "${m[0]}"`);
        }
      }
    }
  } catch (e) {
    console.warn("program_draft_lint_ed_language_check_failed", (e as Error)?.message);
  }

  console.log("program_draft_lint_result", {
    coach_handle: spec?.coachHandle ?? null,
    violations: violations.length,
    warnings: warnings.length,
  });

  return { violations, warnings };
}

// Template fallback: returns a shape-correct empty draft so the editor opens
// with the right weeks count + duration even if Claude didn't run. Honest
// "scaffold only" non_negotiables so the coach knows the AI didn't draft.
function templateDraft(spec: any) {
  return {
    name: `${spec.style} block, ${spec.weeks}wk (scaffold)`,
    sessions_per_week: spec.sessionsPerWeek,
    time_per_session: spec.timePerSession,
    equipment: spec.equipment,
    program_type: spec.style,
    nutrition_approach: "",
    non_negotiables: ["scaffold only, edit before assigning"],
    tags: [spec.style, spec.split].filter(Boolean),
    est_weeks: spec.weeks,
    weeks: Array.from({ length: spec.weeks }, (_: any, i: number) => ({
      week: i + 1, theme: "", milestone: "",
      workouts: Array.from({ length: spec.sessionsPerWeek }, (__: any, d: number) => ({
        day: d + 1, name: "", duration: spec.timePerSession, exercises: [],
      })),
    })),
    coach_summary: null,
  };
}
