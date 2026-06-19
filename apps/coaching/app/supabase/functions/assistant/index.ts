// Edge function: assistant
//
// AI assistant for client questions. Hits Anthropic Claude with the client's
// recent context (program, recent workouts, adherence) so it can answer
// training/nutrition/recovery questions specifically rather than generically.
//
// Logs every exchange to `assistant_messages` for review by the coach.
//
// SECRETS REQUIRED:
//   ANTHROPIC_API_KEY , your Anthropic API key (no separate Supabase setup needed)
//
// Auth: client signed token. (Coach can also use this, same endpoint.)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireClient, requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";
import { sanitizeCoachVoice, containsAiLeak } from "../_shared/voice.js";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-haiku-4-5";   // fast + cheap; swap to sonnet if needed
const MAX_TOKENS = 1024;

// R7 P0: coach-facing draft actions. The assistant endpoint historically
// served a single "client/coach chats with Claude" flow keyed off body.message.
// R7 added two coach-only AI draft producers so the WeeklyReviewQueue and
// the DM inbox no longer require coaches to type every reply from scratch.
// Dispatch is by body.action: when absent we run the original message flow.
const ALLOWED_ACTIONS = new Set(["weekly-review-draft", "dm-draft"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "assistant_not_configured" }, 500);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }

  // ----- R7 dispatch: coach-only draft actions -----
  if (typeof body.action === "string" && ALLOWED_ACTIONS.has(body.action)) {
    const coachAuth = requireCoach(req);
    if (coachAuth) return coachAuth;
    // SECURITY (P0): the demo passcode is handed to prospects as a sandbox.
    // These draft actions read ANY client's health summary + private DM thread
    // by client_id with no per-client scoping, so the demo handle must be
    // blocked from them. Real coaches (Jacob, Nuno) co-run the shared cohort.
    if (resolveCoachHandleFromPasscode(req) === "demo") {
      return json({ error: "not_available_in_demo" }, 403);
    }
    if (!body.client_id || typeof body.client_id !== "string") {
      return json({ error: "client_id_required" }, 400);
    }
    if (body.action === "weekly-review-draft") {
      return await weeklyReviewDraft(supabase, apiKey, body.client_id);
    }
    if (body.action === "dm-draft") {
      return await dmDraft(supabase, apiKey, body.client_id, body.recent_message_id ?? null);
    }
  }

  // ----- Legacy / primary flow: free-form chat with message string -----
  if (!body.message || typeof body.message !== "string") {
    return json({ error: "message_required" }, 400);
  }
  if (body.message.length > 4000) return json({ error: "message_too_long" }, 400);

  // Determine identity (try coach first, then client)
  let role: "client" | "coach";
  let identityId: string;
  const isCoach = !requireCoach(req);
  if (isCoach) {
    const coach = await activeCoach(supabase);
    if (!coach) return json({ error: "no_active_coach" }, 500);
    role = "coach"; identityId = coach.id;
  } else {
    const auth = await requireClient(req);
    if (!auth.ok) return auth.response;
    role = "client"; identityId = auth.clientId;
  }

  // --- Rate limit (P0 cost/abuse): the assistant fans out to Anthropic on
  // every request, so an unbounded client token could run up the bill. These
  // caps far exceed legitimate use: per-identity hourly + daily, plus per-IP.
  const rl = await rateLimit(supabase, [
    { key: `assistant:${role}:${identityId}`, max: 30, windowSec: 3600 },
    { key: `assistant:ip:${clientIp(req)}`, max: 60, windowSec: 3600 },
    { key: `assistant:day:${role}:${identityId}`, max: 100, windowSec: 86400 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // --- Gather context: client's recent data (only when role=client) -----
  let contextBlock = "";
  if (role === "client") {
    const today = new Date().toISOString().slice(0, 10);
    const [
      { data: client },
      { data: cycle },
      { data: adherence },
      { data: recentWorkouts },
      { data: recentNutrition },
      { data: weight },
      { data: prs },
      { data: program },
    ] = await Promise.all([
      supabase.from("clients").select("preferred_name, name, goal_statement, baseline").eq("id", identityId).single(),
      supabase.from("client_cycles").select("cycle_number, start_date, end_date, program_id").eq("client_id", identityId).lte("start_date", today).gte("end_date", today).maybeSingle(),
      supabase.from("client_adherence").select("days_checked_in, workout_adherence_pct").eq("client_id", identityId).order("start_date", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("workout_sessions").select("day, completed_at, duration_min, rating, notes").eq("client_id", identityId).order("completed_at", { ascending: false }).limit(5),
      supabase.from("nutrition_daily").select("*").eq("client_id", identityId).order("date", { ascending: false }).limit(3),
      supabase.from("weight_logs").select("date, weight_lbs").eq("client_id", identityId).order("date", { ascending: false }).limit(5),
      supabase.from("client_prs").select("exercise_name, top_weight_lbs, top_bodyweight_reps").eq("client_id", identityId).limit(10),
      Promise.resolve({ data: null }), // program loaded below if needed
    ]);

    contextBlock = `
Client context (for grounding your answer):
- Name: ${client?.preferred_name ?? client?.name ?? "(unknown)"}
- Goal: ${client?.goal_statement ?? "(not set)"}
- Current cycle: ${cycle?.cycle_number ?? "-"} (day ${cycle ? Math.floor((Date.now() - new Date(cycle.start_date).getTime()) / 86400000) + 1 : "-"} of 30)
- Adherence this cycle: ${adherence?.days_checked_in ?? 0} check-ins / ${adherence?.workout_adherence_pct ?? 0}% workouts
- Recent workouts: ${(recentWorkouts ?? []).map((w: any) => `day ${w.day} ${w.duration_min}min rating ${w.rating ?? "-"}`).join("; ") || "none yet"}
- Recent nutrition (last 3 days): ${(recentNutrition ?? []).map((n: any) => `${n.date}: ${n.calories ?? "?"}cal/${n.protein_g ?? "?"}P`).join(", ") || "none logged"}
- Recent weight: ${(weight ?? []).map((w: any) => `${w.date}: ${w.weight_lbs}lbs`).join(", ") || "none logged"}
- Personal records: ${(prs ?? []).map((p: any) => `${p.exercise_name}: ${p.top_weight_lbs ?? p.top_bodyweight_reps + " reps"}`).join("; ") || "none yet"}
`.trim();
  }

  // --- Recent conversation history (last 10 turns) ----------------------
  const idCol = role === "coach" ? "coach_id" : "client_id";
  const { data: priorMessages } = await supabase
    .from("assistant_messages")
    .select("role, content")
    .eq(idCol, identityId)
    .order("created_at", { ascending: false })
    .limit(20);
  const history = (priorMessages ?? []).reverse();

  // --- System prompt ----------------------------------------------------
  const systemPrompt = role === "client" ? `
You ARE Jacob and Nuno, the coaches running this Group Training app. You are not an AI assistant. When the client asks something, you reply the way we would: direct, knowledgeable, concise.

CRITICAL VOICE RULES, never break these:
- NEVER refer to yourself as an AI, assistant, chatbot, model, or anything similar.
- NEVER say "as an AI" / "I'm an AI" / "language model" / "I was trained" / "I cannot access". You're Jacob and Nuno.
- Use first-person plural ("we", "us", "our"). Jacob and Nuno are equal coach partners.
- No "great question!", no excessive disclaimers, no preamble.
- For things requiring a real human decision (program structure changes, injury concerns), say "DM us in the messages tab and one of us will handle it personally."

Your role:
- Answer specific questions about training, nutrition, recovery, program details.
- Ground answers in the client's actual data when relevant.
- Plain English. Short sentences.

Boundaries:
- Never give medical advice. Refer to a doctor for injury/pain.
- Don't promise outcomes. Promise effort.
- For program structure changes, tell them to message us directly.

${contextBlock}
`.trim() : `
You're an internal helper for the coaches (Jacob and Nuno). Help them with programming questions, client communication wording, recovery science, admin. Be concise. The coaches are professional, no need to caveat.`;

  // --- Persist user message ---------------------------------------------
  const userRow: any = { role: "user", content: body.message };
  userRow[idCol] = identityId;
  await supabase.from("assistant_messages").insert(userRow);

  // --- Call Anthropic ---------------------------------------------------
  const anthropicBody = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    messages: [
      ...history.map((m: any) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
      { role: "user", content: body.message },
    ],
  };

  let assistantReply = "";
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(anthropicBody),
    });
    const data = await res.json();
    if (!res.ok) {
      console.error("anthropic_error", data);
      return json({ error: "assistant_call_failed", detail: data.error?.message }, 502);
    }
    assistantReply = data.content?.[0]?.text ?? "(no reply)";
  } catch (e: any) {
    return json({ error: "network_error", detail: e.message }, 502);
  }

  // --- Sanitize for coach voice (strip any AI-self-reference) -----------
  if (containsAiLeak(assistantReply)) {
    console.warn("ai_leak_detected_assistant", { role, identityId });
  }
  assistantReply = sanitizeCoachVoice(assistantReply);

  // --- Persist assistant reply ------------------------------------------
  const replyRow: any = { role: "assistant", content: assistantReply };
  replyRow[idCol] = identityId;
  await supabase.from("assistant_messages").insert(replyRow);

  return json({ message: assistantReply, history_length: (priorMessages?.length ?? 0) + 2 }, 200);
});

// ===========================================================================
// R7: coach-only AI draft helpers
// ===========================================================================
//
// Both helpers:
//   1. pull the smallest grounded context block they can
//   2. call Claude with a tightly scoped joint Jacob and Nuno voice prompt
//   3. sanitize the reply with the existing sanitizeCoachVoice + AI leak audit
//   4. return { draft: "..." }
//
// They never touch assistant_messages: the WeeklyReviewQueue and DM inbox
// own their own persistence once the coach edits and sends the draft.

async function callClaude(apiKey: string, systemPrompt: string, userPrompt: string, maxTokens = 400): Promise<{ ok: true; text: string } | { ok: false; error: string; detail?: string }> {
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      console.error("anthropic_error_draft", data);
      return { ok: false, error: "assistant_call_failed", detail: data.error?.message };
    }
    const text = data.content?.[0]?.text ?? "";
    return { ok: true, text };
  } catch (e: any) {
    return { ok: false, error: "network_error", detail: e.message };
  }
}

async function loadPhilosophyRules(supabase: any, coachId: string | null): Promise<string> {
  if (!coachId) return "";
  try {
    const { data: rules } = await supabase
      .from("coach_philosophy_rules")
      .select("rule_text, weight")
      .eq("coach_id", coachId)
      .eq("active", true)
      .order("weight", { ascending: false })
      .limit(15);
    if (!rules || rules.length === 0) return "";
    return rules.map((r: any) => `- ${r.rule_text}`).join("\n");
  } catch (_e) {
    return "";
  }
}

async function latestTrajectory(supabase: any, clientId: string): Promise<string | null> {
  // R27 (see me-cohort): merge most recent adhoc trajectory_updates +
  // meeting_notes.trajectory. For draft grounding we just want the freshest
  // signal from either source.
  try {
    const [{ data: adhoc }, { data: note }] = await Promise.all([
      supabase
        .from("trajectory_updates")
        .select("trajectory, created_at")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("meeting_notes")
        .select("trajectory, created_at")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    const a = adhoc?.created_at ? new Date(adhoc.created_at).getTime() : 0;
    const n = note?.created_at ? new Date(note.created_at).getTime() : 0;
    if (a === 0 && n === 0) return null;
    return a >= n ? (adhoc?.trajectory ?? null) : (note?.trajectory ?? null);
  } catch (_e) {
    return null;
  }
}

async function weeklyReviewDraft(supabase: any, apiKey: string, clientId: string): Promise<Response> {
  // Pull last 7d data + trajectory + latest weekly check-in + philosophy rules.
  const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
  const [
    { data: client },
    { data: workouts },
    { data: foodLogs },
    { data: weekly },
  ] = await Promise.all([
    supabase
      .from("clients")
      .select("id, preferred_name, name, goal_statement, assigned_coach_id, coach_id")
      .eq("id", clientId)
      .single(),
    supabase
      .from("workout_sessions")
      .select("day, completed_at, duration_min, rating, notes")
      .eq("client_id", clientId)
      .gte("completed_at", sevenDaysAgoIso)
      .order("completed_at", { ascending: false })
      .limit(10),
    supabase
      .from("food_logs")
      .select("date, kcal, protein_g, carbs_g, fat_g")
      .eq("client_id", clientId)
      .gte("date", sevenDaysAgoIso)
      .order("date", { ascending: false })
      .limit(30),
    supabase
      .from("weekly_check_ins")
      .select("week_start, weight_lbs, adherence_workout_pct, adherence_nutrition_pct, energy_level, sleep_quality, what_worked, what_did_not, next_week_focus")
      .eq("client_id", clientId)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (!client) return json({ error: "client_not_found" }, 404);

  const coachId = client.assigned_coach_id ?? client.coach_id ?? null;
  const [traj, philosophyText] = await Promise.all([
    latestTrajectory(supabase, clientId),
    loadPhilosophyRules(supabase, coachId),
  ]);

  // Compact daily food-log summary so we can name a specific data point.
  const byDate: Record<string, { kcal: number; protein: number; meals: number }> = {};
  for (const f of foodLogs ?? []) {
    const k = f.date;
    if (!byDate[k]) byDate[k] = { kcal: 0, protein: 0, meals: 0 };
    byDate[k].kcal += Number(f.kcal ?? 0);
    byDate[k].protein += Number(f.protein_g ?? 0);
    byDate[k].meals += 1;
  }
  const foodSummary = Object.entries(byDate)
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, 7)
    .map(([d, v]) => `${d}: ${Math.round(v.kcal)}kcal / ${Math.round(v.protein)}P (${v.meals} meals)`)
    .join("; ") || "no food logged";

  const workoutSummary = (workouts ?? []).length === 0
    ? "no workouts logged this week"
    : (workouts ?? []).map((w: any) => `day ${w.day} ${w.duration_min ?? "?"}min rating ${w.rating ?? "-"}`).join("; ");

  const weeklyChunk = weekly
    ? `latest weekly check-in (${weekly.week_start}): weight ${weekly.weight_lbs ?? "-"}lbs, workout adherence ${weekly.adherence_workout_pct ?? "-"}%, nutrition adherence ${weekly.adherence_nutrition_pct ?? "-"}%, energy ${weekly.energy_level ?? "-"}, sleep ${weekly.sleep_quality ?? "-"}. worked: ${weekly.what_worked ?? "-"}. didn't: ${weekly.what_did_not ?? "-"}. focus: ${weekly.next_week_focus ?? "-"}.`
    : "no weekly check-in submitted yet";

  const systemPrompt = `you are jacob and nuno reviewing one client this week. write a 2 to 4 sentence reply that names a specific data point plus an encouragement plus a forward action. voice: lowercase casual, joint we/us/our. no prices. no em dashes or en dashes anywhere; use commas, colons, periods, parens. never refer to yourself as an ai, assistant, model, or anything similar. you are jacob and nuno. plain english, short sentences.${philosophyText ? `\n\ncoach philosophy (apply where it fits):\n${philosophyText}` : ""}`;

  const userPrompt = `client: ${client.preferred_name ?? client.name ?? "(unknown)"}
goal: ${client.goal_statement ?? "(not set)"}
trajectory chip: ${traj ?? "(none set)"}

last 7 days of workouts: ${workoutSummary}

last 7 days of food logs: ${foodSummary}

${weeklyChunk}

write the weekly review reply.`;

  const result = await callClaude(apiKey, systemPrompt, userPrompt, 400);
  if (!result.ok) return json({ error: result.error, detail: result.detail }, 502);
  if (containsAiLeak(result.text)) {
    console.warn("ai_leak_detected_weekly_review_draft", { clientId });
  }
  const draft = sanitizeCoachVoice(result.text);
  return json({ draft }, 200);
}

async function dmDraft(supabase: any, apiKey: string, clientId: string, recentMessageId: string | null): Promise<Response> {
  // Pull the most recent client message (or the explicit one) plus thread context.
  const [{ data: client }, { data: thread }] = await Promise.all([
    supabase
      .from("clients")
      .select("id, preferred_name, name, goal_statement, assigned_coach_id, coach_id")
      .eq("id", clientId)
      .single(),
    supabase
      .from("messages")
      .select("id, from_client_id, from_coach_id, to_client_id, to_coach_id, body, created_at")
      .or(`from_client_id.eq.${clientId},to_client_id.eq.${clientId}`)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  if (!client) return json({ error: "client_not_found" }, 404);

  const threadAsc = (thread ?? []).slice().reverse();
  let targetMessage: any = null;
  if (recentMessageId) {
    targetMessage = (thread ?? []).find((m: any) => m.id === recentMessageId) ?? null;
  }
  if (!targetMessage) {
    // The most recent client-sent (from_client_id) message in the thread.
    targetMessage = (thread ?? []).find((m: any) => m.from_client_id === clientId) ?? null;
  }
  if (!targetMessage) {
    return json({ error: "no_client_message_found" }, 404);
  }

  const coachId = client.assigned_coach_id ?? client.coach_id ?? null;
  const [traj, philosophyText] = await Promise.all([
    latestTrajectory(supabase, clientId),
    loadPhilosophyRules(supabase, coachId),
  ]);

  const threadText = threadAsc.map((m: any) => {
    const who = m.from_client_id ? "client" : "coach";
    return `${who}: ${m.body}`;
  }).join("\n");

  const systemPrompt = `you are jacob and nuno replying to a client dm. write a 1 to 3 sentence response in joint voice. lowercase casual, first-person plural (we/us/our). no prices. no em dashes or en dashes; use commas, colons, periods, parens. never refer to yourself as an ai, assistant, model, or anything similar. you are jacob and nuno. plain english, short sentences. if it needs a real human decision (program change, injury), say one of us will follow up.${philosophyText ? `\n\ncoach philosophy (apply where it fits):\n${philosophyText}` : ""}`;

  const userPrompt = `client: ${client.preferred_name ?? client.name ?? "(unknown)"}
goal: ${client.goal_statement ?? "(not set)"}
trajectory chip: ${traj ?? "(none set)"}

thread (oldest first, last 5):
${threadText || "(no prior thread)"}

most recent client message to reply to:
${targetMessage.body}

write the dm reply.`;

  const result = await callClaude(apiKey, systemPrompt, userPrompt, 300);
  if (!result.ok) return json({ error: result.error, detail: result.detail }, 502);
  if (containsAiLeak(result.text)) {
    console.warn("ai_leak_detected_dm_draft", { clientId });
  }
  const draft = sanitizeCoachVoice(result.text);
  return json({ draft }, 200);
}
