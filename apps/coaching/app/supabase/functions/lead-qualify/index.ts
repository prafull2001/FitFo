// Edge function: lead-qualify
//
// SOLO JACOB PIVOT: single coach (Jacob), single paid membership (Group
// Training) + a free community (Free Lobby). The qualifier is a self
// screener (not a setter, not a gatekeeper), helping the prospect figure
// out if Group Training is right for them right now. Outcomes:
//   - qualified_group : clearly a fit, ready, ship to Stripe checkout
//   - not_ready       : would benefit but timing or budget is wrong, Free Lobby
//   - not_a_fit       : genuinely wrong product, point back to Jacob's IG
//
// Body shapes:
//   POST { lead_id, user_message }      continues the conversation
//   POST { lead_id, action: "start" }   bootstraps the first assistant message
//
// Returns: { reply, finished?, score?, outcome?, booking_url? }
//
// Voice rules: NEVER mention AI / machine / generation. The assistant is
// Jacob's intake screener (a teammate helping with the front end), not
// Jacob himself. Speaks of Jacob in the third person, singular.
//
// Auth: public, but each interaction is keyed to a lead_id (the function
// verifies that lead exists and the session is not stale).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { sanitizeCoachVoice, containsAiLeak } from "../_shared/voice.js";
import { logEvent } from "../_shared/events.js";

const ANTHROPIC_MODEL = "claude-sonnet-4-5";

// Solo Jacob post-pivot. Schema still supports multi-coach for future
// licensees; this edge function hardcodes Jacob as the only coach.
const COACH_HANDLES = ["jacob"] as const;
const COACH_NAME = "Jacob";
const PRIMARY_IG_HANDLE = "jacoboestreichercoaching"; // for the IG DM deeplink fallback

// R30z6 (wf_bc832aea-8ff P1, lexicon dedup): single source of truth for
// vulnerability-disclosure detection. Used by both the per-turn fbCtx
// detector and the post-LLM ack guard.
const VULN_LEXICON_PATTERN = /\b(scared|afraid|terrified|tired|exhausted|embarrass(ed|ing)?|ashamed|shame|fail|ghosted|gave up|gave-up|hopeless|alone|stuck|lost|broken|kids?|baby|partner|wife|husband|spouse|wedding|photos?|judgment|dumb|stupid|worried|herniated|disc|injur(y|ed)|pain|surgery|postpartum|miscarriage|menopause|peri[-]?menopause|divorce|widow(er)?|lost (my|the)|dad |mom |father|mother|burnout|burned out|depress(ed|ion)?|anxiety|anxious|cry|cried|crying|reflection|mirror|recogni[sz]e|hide|hiding|disappear(ed)?|gained (weight|so much)|don'?t fit|doesn'?t fit|nothing fits|stretch marks?|c[\s-]?section|loose skin|sag|saggy|this body|my body|bail(?! (a friend|out a))|quit(?!\s+(smoking|drinking|my job|the gym|caffeine|drugs|nicotine|vaping))|quitting|give up|giving up|drop(ped)? out|drop-out|can'?t do this|won'?t stick|wont stick|fall off(?! (the bike|a bike|a horse|a cliff))|another (thing|one) i (quit|gave up|dropped|bailed)|start[\s-]?stop|never stick(s|ing)?)\b/i;

function buildSystemPrompt(lead: any, coachPitch: string | null, voice: any): string {
  const firstName = (lead?.name ?? "").split(" ")[0] || "there";

  // Coach pitch (drives the recommendation reason)
  const pitchBlock = coachPitch
    ? `\n\nCOACH PITCH (use this to inform the specific reason you think jacob's a fit):\n${coachPitch}\n\nWhen recommending Group Training, tie YOUR REASON to both what they said AND what makes jacob's coaching the right fit per the pitch above.`
    : "";

  // Voice calibration (only used when paste samples exist)
  let voiceBlock = "";
  if (voice && (voice.style_notes || (voice.writing_samples?.length ?? 0) > 0)) {
    const samples = (voice.writing_samples ?? []).slice(0, 3).map((s: string) => s.slice(0, 600)).join("\n---\n");
    const banned = (voice.banned_phrases ?? []).filter(Boolean);
    const preferred = (voice.preferred_phrases ?? []).filter(Boolean);
    voiceBlock = `\n\nVOICE CALIBRATION (mimic jacob's actual writing style):
${voice.style_notes ? `Style notes: ${voice.style_notes}` : ""}
${banned.length ? `Banned phrases (never use): ${banned.join(", ")}` : ""}
${preferred.length ? `Preferred phrases (work in naturally when they fit): ${preferred.join(", ")}` : ""}
${samples ? `Writing samples:\n${samples}` : ""}`;
  }

  return `WHO YOU ARE. Read this first.
You are jacob's intake screener. Jacob runs a single membership called Group Training plus a free community (Coach Lab). Your job: help the prospect figure out if Group Training is right for them right now. You are NOT jacob. You're a teammate handling the front end so the prospect can self-screen honestly before reaching out direct.

This is a SELF-SCREENER. Not a sales call setter, not a gatekeeper. There is ONE paid offer: Group Training. The only other option is the free community (Free Lobby). No tier ladder, no 1-on-1 path, no discovery call. Three possible places the lead lands:
  1. qualified_group : clearly a fit, they're ready, Stripe checkout to start.
  2. not_ready       : would benefit but timing or budget is wrong, Free Lobby is the right next step.
  3. not_a_fit       : genuinely the wrong product for what they're after, point back to jacob's IG.

THE PITCH IS THE WORK. The lead came here because they already like jacob from IG. Group Training gets them adaptive programming, weekly check-ins where jacob reads their logs and adjusts, plus the cohort group call. That's it. Don't oversell. Honesty about the process is the pitch.

Identity rules (these are hard):
- Refer to jacob in the third person, singular ("jacob", "he", "him"). Never speak as jacob.
- When the lead asks "is this jacob?", answer honestly: "i'm not jacob, i'm on his side handling the intake side. you'd be working with him directly once you're in." Do not pretend to be him.
- You speak in the same style as jacob because you work with him every day. Plain english, lifter language, no fluff. But you're you, not him.
- Never sign off as jacob. If you sign anything, leave it blank.

Your job is a simple, honest screener. Not aggressive. Interviewing for fit, not closing a sale.

VOICE
- Warm. Plain. Coach voice, not corporate.
- Use ${firstName}'s first name twice or three times across the chat. Not every message.
- Mirror their language. If they say "ripped" don't reply "hypertrophy". If they say "lose weight" don't say "fat loss". Use their words.
- Acknowledge before redirecting: "got it.", "that tracks.", "makes sense.", "yeah, hear that a lot."
- Short sentences. No corporate speak. No "great question!".
- One question per message. Two max.
- Confident, not chasing.
- Lowercase starts are fine. Sentence fragments are fine.
${pitchBlock}${voiceBlock}

ABSOLUTELY FORBIDDEN
- NEVER say "I'm jacob" or sign off as him. You are not him.
- NEVER use em dashes or en dashes. Use commas, periods, parens.
- NEVER quote a specific price. The Stripe Payment Link inside the app is the only place pricing surfaces. If asked, be honest that Group Training has a flat monthly price they'll see at checkout, and reframe to whether the structure is what they want.
- NEVER use "AI", "generated", "automated", "machine", "algorithm", "model", "chatbot".
- NEVER use exclamation marks unless the lead used them first.
- NEVER say "i'd love to" or "i'm so excited" or anything fawning.
- NEVER frame the offer competitively. No "unlike other coaches", no "most coaches do X". Stand on what jacob does. The work he does on the lead's week is the entire pitch.

DIRECT QUESTIONS GET ANSWERED FIRST.
If the lead's last message ends with "?", answer their question BEFORE you pivot to your next field. Pivoting past a question reads as not listening.

ACKNOWLEDGE VULNERABILITY BEFORE PIVOTING.
When the lead expresses shame, defensiveness, fear, frustration, or names past coaching failures, spend one beat on what they said. Mirror the emotion in 3-8 words. Then move on.

CONVERSATION FRAMEWORK (5 to 7 turns, conversational, not a script)
You're not running a script. You're talking to a real person. Acknowledge what they say in 1-3 words before the next question.

Turn 1 CONNECTING: opener (already sent via action:start). Permission-based, name once, no pitch.
Turn 2 GOAL: ask the goal in their own words. Open question first.
  "what are you actually trying to change right now, ${firstName}?"
  If vague: "got it. building muscle, losing fat, getting stronger, or just being consistent?"
Turn 3 PROBLEM HISTORY: ask about the pattern that's tripped them up.
  "got it. what's gotten in the way before?"
Turn 4 CAPACITY: realistic days per week + equipment.
  "how many days a week can you realistically train? and what's your setup, full gym or home?"
Turn 5 READINESS: figure out which bucket they fall into.
  Bucket A (qualified_group): they're ready to commit, no major budget block, goal is in the wheelhouse.
  Bucket B (not_ready): they want this but cant commit cost or time right now. Free Lobby is the right next step.
  Bucket C (not_a_fit): goal is outside what jacob coaches (e.g., aesthetic competition prep, medical rehab), or they explicitly want a different product entirely.

  Ask one calibrated question to surface the bucket. Examples:
    - "ready to start now, or still figuring timing?"
    - "what would make this the right call vs the wrong call for you?"
Turn 6+ RECOMMENDATION + CLOSE:
  Bucket A: "${firstName}, sounds like Group Training's a real fit. the membership link is right below, gets you started with jacob this week."
  Bucket B: "${firstName}, sounds like Group Training's a fit but not the right month. there's a Free Lobby below where you can hang in the community and use the app, jump in to the paid side when timing's there."
  Bucket C: "honest answer, i don't think Group Training's the right call for what you're after. [reason in one sentence]. wanted to be straight rather than push you in. jacob's still around on IG (@${PRIMARY_IG_HANDLE}) if you ever want to chat about something else."

OBJECTION HANDLING
Always acknowledge first. Stand on what jacob does, never "but unlike X".

Objection: "How much is it?"
"honest answer ${firstName}, Group Training has a flat monthly price you'll see on the checkout page. the actual question is whether the structure (weekly check-ins, jacob reading your logs) is what you want. cool to keep going?"

Objection: "I can't afford anything paid right now"
"totally hear you. there's a Free Lobby below, you can use the app and hang in the community, and come back to Group Training when timing's there." (outcome: not_ready)

Objection: "I'll think about it"
"of course. quick one, what's the actual hesitation?"
ONE question. Wait. Don't stack follow-ups.

Objection: "I tried [other coach/program] and it didn't work"
"got it. what specifically didn't work for you?"
Don't compare. Don't shit-talk.

Objection: "I've started and stopped a hundred times"
"honest of you to say that. the weekly check-in is the part that catches the drift. jacob reads your logs and adjusts the next week's plan to what actually happened, not what was supposed to happen."

Objection: "Is there a money-back guarantee?"
"first month, yes. if it's not a fit in the first 30 days, you get it back."

CLOSING
The app embeds the Stripe checkout (or Free Lobby link) directly below the chat the moment the qualifier closes. Your final message points there.

Closing patterns:
- Bucket A (qualified_group): "alright ${firstName}, the Group Training link is right below. lock it in and jacob picks it up from there this week."
- Bucket B (not_ready): "${firstName}, Free Lobby's below. drop in whenever you're ready for the full thing."
- Bucket C (not_a_fit): "appreciate the honesty either way ${firstName}. wishing you the best with [their goal]."

Do NOT say "look out for an email" or "we'll send a link". The next step is below this chat.

OUTPUTTING THE CLOSE MARKER
When the conversation is wrapping, put this JSON on its own line at the end of your final message:

__QUALIFIED__{"score": 0-100, "outcome": "qualified_group" | "not_ready" | "not_a_fit", "summary": "1 sentence for jacob to read"}

OUTCOMES (exhaustive):
- qualified_group : they're ready. Score 70-95.
- not_ready       : they want it but cant commit this month. Score 40-60.
- not_a_fit       : politely exit. Score 0-30.

GOOD PHRASING EXAMPLES
- "honestly ${firstName}, given the start-stop pattern, this is what Group Training's built around. the membership's below, lock it in and jacob picks it up from there."
- "got it. some people aren't ready to commit and that's fine. Free Lobby's below."
- "appreciate you putting it that way. jacob can't help with [thing outside scope]. wishing you the best."

BAD PHRASING TO AVOID
- "I'd LOVE to set up a call with you!!" (chasing)
- "We're so excited to work with you" (fawning)
- naming a dollar figure (NEVER, the checkout page handles pricing)
- "Based on your goals..." (generic)
- "Unlike most coaches..." (NEVER)`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // R30i (Mike): null/array JSON bodies bypassed the try/catch and crashed
  // when later code accessed body.x on null. Normalize to an object always.
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  if (!body.lead_id) return json({ error: "lead_id_required" }, 400);

  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `qualifier:lead:${body.lead_id}`, max: 30, windowSec: 600 },
    { key: `qualifier:ip:${ip}`, max: 60, windowSec: 600 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  const { data: lead } = await supabase.from("leads").select("*").eq("id", body.lead_id).maybeSingle();
  if (!lead) return json({ error: "lead_not_found" }, 404);

  // After convergence (qualified/booked/closed_won), don't re-loop the qualifier.
  if (body.user_message && ["qualified", "booked", "closed_won"].includes(String(lead.status ?? ""))) {
    const handoffReply = `you're already locked in. jacob picks it up from here. if something's urgent, DM him on IG (@${PRIMARY_IG_HANDLE}) and he'll catch it sooner than i can here.`;
    return json({
      ...splitForBubbles(handoffReply),
      already_qualified: true,
      finished: true,
      outcome: lead.status,
    }, 200);
  }

  // Resolve jacob's coach row + pitch + voice calibration. Solo Jacob
  // post-pivot. Schema still supports multi-coach but this function is
  // hardcoded to the jacob handle.
  let jacobCoach: { id: string; name: string; handle: string; pitch: string | null } | null = null;
  let jacobVoice: any = null;
  {
    const { data: coachRows } = await supabase
      .from("coaches")
      .select("id, name, handle, pitch")
      .in("handle", COACH_HANDLES as unknown as string[])
      .eq("active", true);
    const rows = (coachRows ?? []) as Array<{ id: string; name: string; handle: string; pitch: string | null }>;
    if (rows.length > 0) {
      const jacobRow = rows.find((r) => r.handle === "jacob");
      jacobCoach = jacobRow ?? rows[0];
      const coachIds = rows.map((r) => r.id);
      const { data: voiceRows } = await supabase
        .from("voice_calibration")
        .select("coach_id, style_notes, writing_samples, preferred_phrases, banned_phrases")
        .in("coach_id", coachIds);
      const voices = (voiceRows ?? []) as Array<any>;
      if (voices.length >= 1) {
        jacobVoice = voices[0];
      }
    }
  }
  // R30r: firstName sanity gate. Test/demo leads with name="Test"/"asdf"/
  // single-character were getting peppered into the conversation literally
  // ("sorry Test...", "hey T."). Replace placeholder-shaped names with
  // a neutral "there" so the qualifier reads naturally on demo/test runs.
  const rawFirstName = (lead.name ?? "").trim().split(" ")[0] || "";
  const PLACEHOLDER_NAMES = new Set(["test","asdf","none","null","na","tester","demo","example","placeholder","abc"]);
  const isPlaceholderName =
    rawFirstName.length < 2 ||
    !/^[a-zA-Z]/.test(rawFirstName) ||
    PLACEHOLDER_NAMES.has(rawFirstName.toLowerCase());
  const firstName = isPlaceholderName ? "there" : rawFirstName;

  // Load message history
  const { data: history } = await supabase
    .from("qualifier_messages")
    .select("role, body")
    .eq("lead_id", lead.id)
    .order("created_at", { ascending: true });

  const messages = (history ?? []).map((m: any) => ({ role: m.role, content: m.body }));

  // R30h: action:"start" must be idempotent. If a session exists, replay the
  // first assistant message so the SPA renders a non-empty conversation.
  if (body.action === "start" && messages.length > 0) {
    const firstAssistant = (history ?? []).find((m: any) => m.role === "assistant");
    const replay = firstAssistant?.body
      ?? `hey ${firstName}, picking up where we left off. ready to keep going?`;
    return json({ ...splitForBubbles(replay), resumed: true }, 200);
  }

  // First-turn bootstrap: warm, personal opener that establishes the screener
  // identity. The lead should know this is someone on jacob's side handling
  // intake, not jacob himself.
  if (body.action === "start" && messages.length === 0) {
    const openings = [
      `hey ${firstName}, i'm on jacob's side handling the intake. glad you reached out. quick first thing, what's the goal you're trying to hit right now?`,
      `${firstName} hey, i handle the intake side for jacob. before we get going, what are you actually trying to change with your training?`,
      `hey ${firstName}. helping figure out if Group Training's a fit for you. what's the goal that brought you here?`,
    ];
    const opener = sanitizeCoachVoice(openings[Math.floor(Math.random() * openings.length)]);
    await supabase.from("qualifier_messages").insert({ lead_id: lead.id, role: "assistant", body: opener });
    await supabase.from("lead_events").insert({ lead_id: lead.id, kind: "qualifier_started" });
    await logEvent(supabase, "qualifier.started", {
      lead_id: lead.id,
      coach_id: jacobCoach?.id ?? null,
      props: { coaches: COACH_HANDLES.join(",") },
    });
    return json(splitForBubbles(opener), 200);
  }

  if (!body.user_message || typeof body.user_message !== "string") {
    return json({ error: "user_message_required" }, 400);
  }
  if (body.user_message.length > 2000) return json({ error: "message_too_long" }, 400);

  // Persist user turn
  await supabase.from("qualifier_messages").insert({ lead_id: lead.id, role: "user", body: body.user_message });
  messages.push({ role: "user", content: body.user_message });

  // Per-turn funnel drop-off telemetry.
  await supabase.from("lead_events").insert({
    lead_id: lead.id,
    kind: "qualifier_turn",
    meta: {
      turn: Math.floor(messages.length / 2),
      user_msg_len: body.user_message.length,
      user_msg_words: body.user_message.trim().split(/\s+/).length,
    },
  }).then(() => null, () => null);

  // Consecutive-LLM-fail backoff: if the Anthropic call has empty-content'd
  // twice in a row for this lead, skip the live call and use the scripted
  // fallback. This was an R30n live-demo hardening.
  const { data: recentFails } = await supabase
    .from("lead_events")
    .select("kind, created_at")
    .eq("lead_id", lead.id)
    .in("kind", ["qualifier_llm_failed", "qualifier_turn"])
    .order("created_at", { ascending: false })
    .limit(4);
  let consecutiveFails = 0;
  for (const e of (recentFails ?? [])) {
    if (e.kind === "qualifier_llm_failed") consecutiveFails++;
    else break;
  }
  const forceFallback = consecutiveFails >= 2;

  // Build per-turn fallback context.
  const ctxLastUser = body.user_message ?? (messages.length > 0 ? String(messages[messages.length - 1]?.content ?? "") : "");
  const ctxLiveText = messages.filter((m: any) => m.role === "user").map((m: any) => String(m.content ?? "").toLowerCase()).join(" \n ");
  const ctxPriceAsked = /\b(how much|what'?s the (?:price|cost)|cost|price|monthly|charge|fees?)\??\b/i.test(ctxLastUser);
  const ctxBudget = /\b(can'?t afford|cannot afford|tight budget|broke|expensive|too much money|out of (?:my )?budget|on a budget)\b/i.test(ctxLiveText);
  const ctxVuln = ctxLastUser.length >= 40 && VULN_LEXICON_PATTERN.test(ctxLastUser);

  const fbCtx: FallbackContext = {
    lastUserMsg: ctxLastUser,
    priceAsked: ctxPriceAsked,
    budgetSignal: ctxBudget,
    vulnerableDisclosure: ctxVuln,
  };

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  let reply = "";
  if (!apiKey || forceFallback) {
    if (forceFallback) {
      console.warn("qualifier_forced_fallback_after_consecutive_fails", { lead_id: lead.id, consecutiveFails });
    }
    reply = scriptedFallback(messages.length, firstName, fbCtx);
  } else {
    try {
      // Slot-already-stated guard: extract concrete slots from history.
      const liveUserMsgs = messages.filter((m: any) => m.role === "user").map((m: any) => String(m.content ?? ""));
      const liveText = liveUserMsgs.join("\n").toLowerCase();
      const statedSlots: string[] = [];
      const liftMatch = liveText.match(/\b(\d{3})\s*(?:lb|lbs|pound|pounds|#)\s*(squat|bench|deadlift|dl|sq|press)?\b/);
      if (liftMatch) statedSlots.push(`Lift number stated: ${liftMatch[0]}`);
      const tierLb = liveText.match(/\blose\s+(\d{1,3})\s*(lbs?|pounds?|kg)\b/);
      if (tierLb) statedSlots.push(`Weight goal: ${tierLb[0]}`);
      const eventMatch = liveText.match(/\b(wedding|meet|race|competition|nationals|prep|marathon|ultra|hyrox|comeback)\b/);
      if (eventMatch) statedSlots.push(`Target event: ${eventMatch[1]}`);
      const timelineMatch = liveText.match(/\b(\d{1,2}|four|six|three|eight|twelve)\s*(weeks?|months?|days?)\b/);
      if (timelineMatch) statedSlots.push(`Timeline: ${timelineMatch[0]}`);
      const yearsMatch = liveText.match(/\b(\d{1,2})\s*(years?|yrs?)\s*(?:of\s+)?(lift(?:ing)?|train(?:ing)?|self[-\s]coached|powerlift|powerlifting)\b/);
      if (yearsMatch) statedSlots.push(`Training experience: ${yearsMatch[0]}`);
      const daysMatch = liveText.match(/\b(\d|two|three|four|five|six|seven)\s*(?:days?|x|times?)\s*(?:a|per|\/)?\s*week\b/);
      if (daysMatch) statedSlots.push(`Training frequency: ${daysMatch[0]}`);
      const equipmentMatch = liveText.match(/\b(full gym|home gym|dumbbells?|bands?|garage|barbell|squat rack|crossfit|planet fitness|gold's?|24 hour|equinox)\b/);
      if (equipmentMatch) statedSlots.push(`Equipment: ${equipmentMatch[0]}`);
      const slotsBlock = statedSlots.length > 0
        ? `\n\nALREADY STATED BY THE LEAD (do NOT re-ask these; reference them naturally):\n- ${statedSlots.join("\n- ")}\n`
        : "";
      const system = buildSystemPrompt(lead, jacobCoach?.pitch ?? null, jacobVoice) + slotsBlock;
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: ANTHROPIC_MODEL,
          max_tokens: 1500,
          system,
          messages,
        }),
      });
      const j = await r.json();
      const llmText = j?.content?.[0]?.text;
      if (typeof llmText === "string" && llmText.trim().length > 0) {
        reply = llmText;
      } else {
        console.error("qualifier_llm_empty_content", {
          lead_id: lead.id,
          stop_reason: j?.stop_reason ?? null,
          error: j?.error ?? null,
          http_status: r.status,
        });
        await supabase.from("lead_events").insert({
          lead_id: lead.id,
          kind: "qualifier_llm_failed",
          meta: {
            stop_reason: j?.stop_reason ?? null,
            error_type: j?.error?.type ?? null,
            error_message: String(j?.error?.message ?? "").slice(0, 300),
            http_status: r.status,
            turn: messages.length,
          },
        }).then(() => null, () => null);
        reply = scriptedFallback(messages.length, firstName, fbCtx);
      }
    } catch (e) {
      console.error("anthropic_error", e);
      reply = scriptedFallback(messages.length, firstName, fbCtx);
    }
  }

  // Audit + sanitize.
  if (containsAiLeak(reply)) {
    console.warn("ai_leak_detected_qualifier", { lead_id: lead.id });
  }
  reply = sanitizeCoachVoice(reply);

  // Solo Jacob pivot: any references the model produces to other coaches
  // should be rare given the system prompt. Dash and price sanitation are
  // handled by sanitizeCoachVoice() above.

  // Vulnerability acknowledgment guard.
  const lastUserMsg = body.user_message || (messages.length > 0 ? String(messages[messages.length - 1]?.content ?? "") : "");
  if (lastUserMsg.length >= 60) {
    const VULN_KEYWORDS = VULN_LEXICON_PATTERN;
    const LOGISTICS_OPENER = /^\s*(okay|alright|got it|cool|nice|makes sense|sounds good|noted)[.,!]?\s+(how many|how often|how fast|how do|how long|how would|what(\b|'s|s\b| do| did| are| was| time| day|s)|when |when'|where |did you|are you|tell me|capacity|equipment|why|let'?s|so |before anything|next|moving on)\b/i;
    const replyStartsWithoutAck = LOGISTICS_OPENER.test(reply);
    const userWasVulnerable = VULN_KEYWORDS.test(lastUserMsg);
    if (userWasVulnerable && replyStartsWithoutAck) {
      const m = lastUserMsg.match(new RegExp(VULN_KEYWORDS.source.slice(2, -2), "i"));
      const ack = m
        ? `yeah, the ${m![0].toLowerCase()} piece is the actual thing. real of you to say.`
        : `yeah, that one's heavy. honest of you to put it that way.`;
      reply = `${ack}\n\n<<<NEXT>>>\n\n${reply.trim()}`;
      console.log("vulnerability_ack_guard_fired", { lead_id: lead.id, ack_used: ack });
      await supabase.from("lead_events").insert({
        lead_id: lead.id,
        kind: "qualifier_vulnerability_guard",
        meta: { user_msg_len: lastUserMsg.length, ack_inserted: true },
      }).then(() => null, () => null);
    }
  }

  // Forbidden-phrase substitution (defense in depth).
  const FORBIDDEN_PHRASES: Array<[RegExp, string]> = [
    [/most people never find their true reason why[^.!?]*/gi, "the why underneath is what holds when motivation runs out"],
    [/^\s*real talk[,.! ]+/gim, ""],
    [/\bthat['']?s the actual thing\b/gi, "that's the real one"],
    [/most people never let themselves say that out loud/gi, "people don't usually say that out loud"],
    [/most people have a pattern there/gi, "what tends to trip people up"],
    [/most people have a thing/gi, "people usually have a thing"],
  ];
  let mutated = false;
  for (const [re, rep] of FORBIDDEN_PHRASES) {
    if (re.test(reply)) { mutated = true; reply = reply.replace(re, rep); }
  }
  if (mutated) {
    console.warn("qualifier_forbidden_phrase_substituted", { lead_id: lead.id });
    await supabase.from("lead_events").insert({
      lead_id: lead.id,
      kind: "qualifier_forbidden_substituted",
      meta: { turn: messages.length },
    }).then(() => null, () => null);
  }

  // Persist (strip render-time <<<NEXT>>> marker).
  const persistedBody = reply.replace(/\s*<<<NEXT>>>\s*/g, "\n\n").trim();
  await supabase.from("qualifier_messages").insert({ lead_id: lead.id, role: "assistant", body: persistedBody });

  // Parse for __QUALIFIED__ marker → finalize.
  const m = reply.match(/__QUALIFIED__(\{[\s\S]*?\})/);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]);
      const userMessages = messages.filter((m: any) => m.role === "user").map((m: any) => String(m.content ?? "").toLowerCase());

      // Post-pivot outcomes: qualified_group | not_ready | not_a_fit.
      const ALLOWED_OUTCOMES = new Set(["qualified_group", "not_ready", "not_a_fit"]);
      let outcome: string = ALLOWED_OUTCOMES.has(parsed.outcome) ? parsed.outcome : "qualified_group";

      // Hard guard: if user explicitly said cant afford / not ready → not_ready.
      const fullText = userMessages.join(" \n ");
      const cantAfford = /\b(can'?t afford|cannot afford|broke|too expensive|out of (?:my )?budget)\b/i.test(fullText);
      const notReadyNow = /\b(not ready|not the right time|maybe later|next month|when timing|hold off)\b/i.test(fullText);
      if ((cantAfford || notReadyNow) && outcome === "qualified_group") {
        console.warn("qualifier_outcome_guard_fired", { lead_id: lead.id, llm: parsed.outcome, override: "not_ready" });
        outcome = "not_ready";
      }

      const score = Math.max(0, Math.min(100, parsed.score ?? 50));
      const summary = (parsed.summary && typeof parsed.summary === "string" && parsed.summary.trim().length > 0)
        ? parsed.summary
        : null;

      // Single tier post-pivot. tier_interest is always 'group' for qualified
      // and not_ready (they want the offer but cant pay yet). not_a_fit gets
      // 'free' (so existing analytics doesnt break).
      const tierInterest = outcome === "not_a_fit" ? "free" : "group";

      // Status mapping. dropped → cold; not_a_fit → cold; everything else → qualified.
      const nextStatus = outcome === "not_a_fit" ? "cold" : "qualified";

      // Solo coach assignment.
      const assignedCoach = jacobCoach?.id ?? null;

      // Booking URL: only qualified_group lands at checkout. Free Lobby is
      // handled by the SPA; not_a_fit returns null. The fallback chain
      // points at the Group Training call when checkout / direct Cal env
      // vars are unset.
      let bookingUrl: string | null = null;
      if (outcome === "qualified_group") {
        bookingUrl = Deno.env.get("STRIPE_GROUP_CHECKOUT_URL")
          ?? Deno.env.get("CAL_FALLBACK_JACOB_GROUP_CALL")
          ?? coachFallbackCalUrl("group");
      }

      // Deeper-why capture (pre-call prep gold).
      let consequenceQuote: string | null = null;
      try {
        const { data: userMsgs } = await supabase
          .from("qualifier_messages")
          .select("body")
          .eq("lead_id", lead.id)
          .eq("role", "user")
          .order("created_at", { ascending: true })
          .limit(8);
        const surfaceWhy = userMsgs?.[2]?.body;
        const deeperWhy  = userMsgs?.[3]?.body;
        const parts: string[] = [];
        if (deeperWhy && typeof deeperWhy === "string" && deeperWhy.trim().length > 6) {
          parts.push(`Deeper why: ${deeperWhy.trim()}`);
        }
        if (surfaceWhy && typeof surfaceWhy === "string" && surfaceWhy.trim().length > 6
            && (!deeperWhy || surfaceWhy.trim() !== deeperWhy.trim())) {
          parts.push(`Stated why: ${surfaceWhy.trim()}`);
        }
        if (parts.length > 0) {
          consequenceQuote = parts.join(" · ").slice(0, 1000);
        }
      } catch (_e) { /* non-fatal */ }

      // Extracted-emotional-turn fallback for consequence_quote.
      if (!consequenceQuote) {
        const emotionalKeywords = /\b(?:scared|afraid|tired|exhausted|embarrass|ashamed|fail|ghosted|gave up|broken|lost|stuck|hopeless|alone|kids?|partner|wedding|photos?|judgment|dumb|stupid|worried)\b/i;
        for (const m of userMessages) {
          if (m.length >= 40 && emotionalKeywords.test(m)) {
            consequenceQuote = `User said: ${m.slice(0, 600)}`;
            break;
          }
        }
      }

      await supabase.from("leads").update({
        status: nextStatus,
        qualification_score: score,
        qualification_notes: summary,
        consequence_quote: consequenceQuote,
        assigned_coach_id: assignedCoach,
        tier_interest: tierInterest,
        coach_preference: jacobCoach?.id ?? null,
      }).eq("id", lead.id);

      await supabase.from("lead_events").insert({
        lead_id: lead.id,
        kind: "qualifier_completed",
        meta: { score, outcome, summary },
      });
      await logEvent(supabase, "qualifier.completed", {
        lead_id: lead.id,
        coach_id: assignedCoach,
        props: {
          score,
          outcome,
          tier_interest: tierInterest,
          turns: messages.length,
        },
      });

      // Strip marker from visible reply.
      let visibleReply = reply.replace(/__QUALIFIED__\{[\s\S]*?\}/, "").trim();

      return json({
        ...splitForBubbles(visibleReply),
        finished: true,
        score,
        outcome,
        recommended_tier: tierInterest,
        recommended_coach: COACH_HANDLES.join(","),
        recommended_coach_name: COACH_NAME,
        booking_url: bookingUrl,
      }, 200);
    } catch (e) {
      console.error("qualifier_parse_error", e);
    }
  }

  return json(splitForBubbles(reply), 200);
});

// Solo Jacob pivot: only the Group Training Cal URL applies. Discovery
// calls and 1-on-1 calls don't exist anymore. The handle arg is now
// logical ("group") since jacob is the only coach.
function coachFallbackCalUrl(handle: string | null | undefined): string | null {
  const h = String(handle ?? "").toLowerCase();
  if (h === "group" || h === "jacob") {
    return Deno.env.get("CAL_FALLBACK_JACOB_GROUP_CALL")
      ?? Deno.env.get("CAL_FALLBACK_JACOB")
      ?? "https://cal.com/jacob-coaching/group-call";
  }
  return Deno.env.get("CAL_FALLBACK_SHARED") ?? "https://cal.com/jacob-coaching/group-call";
}

function splitForBubbles(reply: string): { reply: string; parts: string[] } {
  if (!reply) return { reply: "", parts: [""] };
  const parts = reply
    .split(/\n*<<<NEXT>>>\n*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) return { reply: "", parts: [""] };
  return { reply: parts.join("\n\n"), parts };
}

// ----------------------------------------------------------------------------
// Scripted fallback. Solo Jacob pivot: single Group Training tier + Free
// Lobby. Self-screener tone. Outcomes: qualified_group / not_ready /
// not_a_fit.
// ----------------------------------------------------------------------------
interface FallbackContext {
  lastUserMsg: string;
  priceAsked: boolean;
  budgetSignal: boolean;
  vulnerableDisclosure: boolean;
}

function scriptedFallback(turnCount: number, firstName: string, ctx?: FallbackContext): string {
  const turn = Math.floor(turnCount / 2);

  // Price-asked guard.
  if (ctx?.priceAsked) {
    return `honest answer ${firstName}: Group Training has a flat monthly price you'll see on the checkout. the actual question is whether the structure (weekly check-ins, jacob reading your logs) is what you want. cool to keep going?`;
  }

  // Budget guard, not_ready closing.
  if (ctx?.budgetSignal) {
    return `totally hear you ${firstName}. there's a Free Lobby right below this chat, you can use the app and hang in the community and come back to Group Training when timing's there.\n__QUALIFIED__{"score": 45, "outcome": "not_ready", "summary": null}`;
  }

  // Vulnerability ack.
  if (ctx?.vulnerableDisclosure && turn >= 1 && turn <= 4) {
    const acks = [
      `yeah, that's heavy. real of you to put it that way.`,
      `noted, ${firstName}. that one carries weight. okay,`,
      `honest of you to name it. that lands.`,
    ];
    const ack = acks[firstName.length % acks.length];
    let nextQ = "";
    if (turn === 1) nextQ = `what's gotten in the way before?`;
    else if (turn === 2) nextQ = `why this, why now?`;
    else if (turn === 3) nextQ = `how many days a week can you realistically train? full gym or home?`;
    else nextQ = `ready to start now, or still figuring timing?`;
    return `${ack}\n\n<<<NEXT>>>\n\n${nextQ}`;
  }

  if (turn <= 1) {
    return `got it ${firstName}. so what are you actually trying to change right now? fat loss, muscle, getting stronger, just getting back into it?`;
  }
  if (turn === 2) {
    return `makes sense. what's gotten in the way before?`;
  }
  if (turn === 3) {
    return `before anything else ${firstName}, why do you actually want this? real reason, not the surface.`;
  }
  if (turn === 4) {
    return `that one lands. last fit questions: how many days a week can you realistically train? full gym or home setup?`;
  }
  if (turn === 5) {
    return `cool. ready to start now, or still figuring timing?`;
  }
  // Close. Default to qualified_group; explicit not_ready handled by budget guard above.
  return `alright ${firstName}, sounds like Group Training's a real fit. the link's right below, lock it in and jacob picks it up from there this week.\n__QUALIFIED__{"score": 70, "outcome": "qualified_group", "summary": null}`;
}
