// Edge function: coach-content-ingest
//
// Accepts a batch of coach content items (IG / TikTok / YouTube / podcast)
// and stores them. Upserts on (coach_id, source, external_id) to de-dupe.
//
// Two modes:
//   1. With transcript already provided (caller did Whisper themselves):
//      stores row with ingest_status='transcribed' immediately.
//   2. With audio_url only (caller wants this fn to do Whisper):
//      stores row with ingest_status='queued'; a separate transcribe-tick
//      cron picks it up. (Whisper integration is a follow-up; for now this
//      mode just stores the row and waits.)
//
// Body:
//   {
//     coach_handle: "jacob" | "demo",
//     items: [{
//       source: "ig" | "tiktok" | "youtube" | "podcast" | "manual",
//       external_id: string?,    // platform-native post id, optional but recommended
//       post_url: string?,
//       posted_at: ISO date string?,
//       caption: string?,
//       transcript: string?,     // if absent + audio_url present, queues for transcription
//       audio_url: string?,
//       duration_sec: number?,
//       view_count: number?,
//       like_count: number?,
//       hashtags: string[]?,
//       raw_metadata: object?
//     }]
//   }
//
// Returns: { inserted, updated, total }
//
// Auth: coach passcode (this is internal coach-tooling, not client-facing).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoachDb } from "../_shared/auth.js";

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
  // Any active coach (by handle) can ingest their own content. Onboarding a new
  // coach is a data row now (coaches.passcode_hash), not a code edit, so the
  // old [jacob,nuno,demo] allowlist is gone.
  const handle = String(body.coach_handle ?? "").toLowerCase();
  if (!handle) return json({ error: "coach_handle_required" }, 400);
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return json({ error: "items_required" }, 400);
  }

  const { data: coach } = await supabase
    .from("coaches")
    .select("id")
    .eq("handle", handle)
    .eq("active", true)
    .maybeSingle();
  if (!coach) return json({ error: "coach_not_found", handle }, 404);

  let inserted = 0, updated = 0, failed = 0;
  const failures: any[] = []; // surface specifics so the orchestrator can diagnose
  for (const it of body.items) {
    const source = String(it.source ?? "").toLowerCase();
    if (!["ig","tiktok","youtube","podcast","manual","other"].includes(source)) {
      failed++; failures.push({ reason: "bad_source", source: it.source, external_id: it.external_id }); continue;
    }
    const hasTranscript = typeof it.transcript === "string" && it.transcript.trim().length > 0;
    // posted_at coercion: Apify Instagram sometimes returns Unix integer
    // seconds, ISO strings, or null. Postgres timestamptz wants ISO; coerce.
    let postedAt: string | null = null;
    if (it.posted_at != null) {
      if (typeof it.posted_at === "number") {
        const ms = it.posted_at < 1e12 ? it.posted_at * 1000 : it.posted_at;
        const d = new Date(ms);
        if (!isNaN(d.getTime())) postedAt = d.toISOString();
      } else if (typeof it.posted_at === "string") {
        const d = new Date(it.posted_at);
        if (!isNaN(d.getTime())) postedAt = d.toISOString();
      }
    }
    const row = {
      coach_id: coach.id,
      source,
      external_id: it.external_id ?? null,
      post_url: it.post_url ?? null,
      posted_at: postedAt,
      caption: it.caption ?? null,
      transcript: hasTranscript ? it.transcript : null,
      duration_sec: numOrNull(it.duration_sec),
      view_count: intOrNull(it.view_count),
      like_count: intOrNull(it.like_count),
      hashtags: Array.isArray(it.hashtags) ? it.hashtags : null,
      raw_metadata: it.raw_metadata ?? (it.audio_url ? { audio_url: it.audio_url } : null),
      ingest_status: hasTranscript ? "transcribed" : (it.audio_url ? "queued" : "transcribed"),
    };
    // If external_id is null, fall back to a deterministic-from-url id so the
    // unique conflict target still works (postgres allows multiple NULLs in a
    // unique constraint which breaks .single() on the upsert path).
    if (!row.external_id) {
      row.external_id = row.post_url
        ? `url:${row.post_url}`
        : `${source}:noid:${crypto.randomUUID().slice(0, 12)}`;
    }
    const { data, error } = await supabase
      .from("coach_content_items")
      .upsert(row, { onConflict: "coach_id,source,external_id" })
      .select("id, created_at, updated_at")
      .single();
    if (error) {
      failed++;
      failures.push({ reason: "upsert_error", message: error.message, source, external_id: row.external_id });
      continue;
    }
    if (data.created_at === data.updated_at) inserted++; else updated++;
  }

  return json({
    inserted, updated, failed, total: body.items.length,
    failures: failures.slice(0, 5), // first 5 so orchestrator sees the shape
  }, 200);
});

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function intOrNull(v: unknown): number | null {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
}
