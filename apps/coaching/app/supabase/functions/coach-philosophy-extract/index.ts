// Edge function: coach-philosophy-extract
//
// Reads all transcribed coach_content_items for a coach, asks Claude to
// extract weighted philosophy rules, upserts them into coach_philosophy_rules.
//
// Designed to be re-runnable: replaces the previous extracted rules (sets
// active=false on rows not re-extracted) so the rule set always reflects
// the current corpus. Idempotent over the same inputs.
//
// Body: { coach_handle: "jacob" | "demo" }
//
// Auth: coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoachDb } from "../_shared/auth.js";

const MODEL = "claude-sonnet-4-5";

const SYSTEM = `You are reading the complete IG / TikTok / podcast transcript corpus for one strength + hypertrophy coach. Your job is to extract their training + nutrition philosophy as a list of weighted rules that a downstream LLM will use as system-prompt context when writing programs for their clients.

Rules:
1. Only extract rules that appear at least twice in the corpus, or once with very strong conviction (the coach says "I always" or "I never" or "the only way").
2. Weight 1-10 by recurrence and conviction. A rule mentioned 50+ times with conviction = 10. A rule mentioned twice with mild preference = 2.
3. Confidence 0.0-1.0 on how sure you are this is actually their belief vs sponsored content or a one-off opinion.
4. Categorize each rule: frequency, split, volume, intensity, exercise_pref, exercise_avoid, tempo, progression, rest, warmup, cardio, nutrition, recovery, psychology, voice, other.
5. Phrase the rule as a concrete instruction a programmer can follow. Bad: "values consistency". Good: "Prefer 4-day upper/lower split for intermediate lifters."
6. Note which content item ids back the rule (evidence_ids).
7. NO em dashes anywhere in the rule_text.
8. If the coach contradicts themselves over time, keep the most recent stance.

Output ONLY valid JSON matching this schema:
{
  "rules": [
    {
      "category": "frequency",
      "rule_text": "...",
      "weight": 7,
      "source_count": 12,
      "confidence": 0.85,
      "evidence_ids": ["<content_item_id>", "..."]
    }
  ]
}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const coachErr = await requireCoachDb(supabase, req);
  if (coachErr) return coachErr;

  let body: any = {};
  try { body = await req.json(); } catch {}
  // Any active coach (by handle) can extract their own voice. New coaches are a
  // data row now (coaches.passcode_hash), so the [jacob,nuno,demo] allowlist is gone.
  const handle = String(body.coach_handle ?? "").toLowerCase();
  if (!handle) return json({ error: "coach_handle_required" }, 400);

  const { data: coach } = await supabase
    .from("coaches")
    .select("id, name")
    .eq("handle", handle)
    .eq("active", true)
    .maybeSingle();
  if (!coach) return json({ error: "coach_not_found", handle }, 404);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "anthropic_key_missing" }, 500);

  // Pull recent transcribed items (most-recent first; coaches' current
  // philosophy is what we want, not 2-year-old posts). Cap is 100 items
  // and each item's transcript is capped to fit within Claude's context +
  // the function's 150s timeout. If you need a deeper corpus, run extract
  // multiple times with different windowing.
  const { data: items, error: itemsErr } = await supabase
    .from("coach_content_items")
    .select("id, source, posted_at, caption, transcript, duration_sec")
    .eq("coach_id", coach.id)
    .in("ingest_status", ["transcribed","extracted"])
    .not("transcript", "is", null)
    .order("posted_at", { ascending: false })
    .limit(Math.max(20, Math.min(150, parseInt(body.limit, 10) || 100)));
  if (itemsErr) return json({ error: itemsErr.message }, 500);
  if (!items || items.length === 0) {
    return json({ error: "no_transcribed_content", coach: handle }, 400);
  }

  const corpus = items.map((it: any) => ({
    id: it.id,
    source: it.source,
    posted_at: it.posted_at,
    caption: (it.caption ?? "").slice(0, 150),
    transcript: (it.transcript ?? "").slice(0, 1200),
  }));

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `Coach: ${coach.name}\nHandle: ${handle}\nTotal content items: ${items.length}\n\nCorpus (most-recent first):\n${JSON.stringify(corpus, null, 2)}`,
      }],
    }),
  });
  const j = await r.json();
  if (!r.ok) return json({ error: "anthropic_call_failed", detail: j }, 500);
  const text = j?.content?.[0]?.text ?? "";

  let parsed: any = null;
  try {
    const m = text.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : null;
  } catch (e) {
    console.error("extract_parse_error", e, text.slice(0, 400));
  }
  if (!parsed?.rules || !Array.isArray(parsed.rules)) {
    return json({ error: "extract_no_rules", text_preview: text.slice(0, 400) }, 500);
  }

  // Soft-reset: mark all existing active rules as not-yet-confirmed
  await supabase
    .from("coach_philosophy_rules")
    .update({ active: false })
    .eq("coach_id", coach.id);

  // Insert fresh rules. Claude sometimes hallucinates malformed UUIDs in
  // evidence_ids; whitelist against the real corpus + UUID regex so one bad
  // id does not torch the whole batch.
  const realIds = new Set(items.map((it: any) => it.id));
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const now = new Date().toISOString();
  const rows = parsed.rules.map((rule: any) => ({
    coach_id: coach.id,
    category: rule.category ?? "other",
    rule_text: String(rule.rule_text ?? "").slice(0, 1000),
    weight: Math.max(1, Math.min(10, Math.round(rule.weight ?? 1))),
    source_count: Math.max(0, Math.round(rule.source_count ?? 0)),
    confidence: Math.max(0, Math.min(1, Number(rule.confidence ?? 0.5))),
    evidence_ids: Array.isArray(rule.evidence_ids)
      ? rule.evidence_ids.filter((id: any) => typeof id === "string" && UUID_RE.test(id) && realIds.has(id)).slice(0, 30)
      : [],
    last_extracted_at: now,
    active: true,
  }));
  const { data: inserted, error: insErr } = await supabase
    .from("coach_philosophy_rules")
    .insert(rows)
    .select("id");
  if (insErr) return json({ error: insErr.message }, 500);

  // Mark contributing content items as extracted
  await supabase
    .from("coach_content_items")
    .update({ ingest_status: "extracted" })
    .eq("coach_id", coach.id)
    .in("ingest_status", ["transcribed"]);

  return json({
    coach: handle,
    extracted: inserted?.length ?? 0,
    corpus_size: items.length,
    prompt_tokens: j.usage?.input_tokens ?? null,
    completion_tokens: j.usage?.output_tokens ?? null,
  }, 200);
});
