// Edge function: workout-checkin-submit
//
// Captures pre and post workout self-reports. Upserts on (session_id, phase)
// so a client can edit their answers within the same session without
// duplicating rows. The pre-row drives readiness signals (sleep, caffeine,
// stress, readiness); the post-row drives feedback signals (pumps, RIR
// sense, soreness, notes). Both share the small "stuck to plan / feeling /
// pains" trio.
//
// Body: {
//   client_token,
//   session_id?,             // null/missing when no session row exists yet
//   phase: 'pre' | 'post',
//   stuck_to_plan?,          // boolean
//   feeling_1to5?,           // int 1-5
//   pains?,                  // text
//   // pre-specific
//   sleep_hours?,            // numeric, 0-16
//   caffeine_mg?,            // int, 0-1000
//   stress_1to5?,            // int 1-5
//   readiness_1to5?,         // int 1-5
//   // post-specific
//   pumps_1to5?,             // int 1-5
//   rir_sense?,              // 'had_more_in_tank' | 'exactly_right' | 'pushed_past_plan'
//   soreness_post_1to5?,     // int 1-5
//   notes?                   // text
// }
//
// Auth: client token (HMAC).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const RIR_VALUES = ["had_more_in_tank", "exactly_right", "pushed_past_plan"] as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Parse and normalize body. Null / non-object bodies would crash downstream
  // property access, so coerce to plain object.
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // Auth. Token may arrive in the body (SPA convention) or as a header.
  const token = (typeof body.client_token === "string" ? body.client_token : null)
              ?? req.headers.get("x-client-token");
  const clientId = await verifyClientToken(token);
  if (!clientId) return json({ error: "unauthorized_client" }, 401);

  // Phase is required and must be pre or post.
  const phase = String(body.phase ?? "").trim().toLowerCase();
  if (phase !== "pre" && phase !== "post") {
    return json({ error: "invalid_phase", expected: "pre|post" }, 400);
  }

  // session_id is optional. When provided, validate UUID shape so the upsert
  // conflict target hits cleanly.
  const sessionIdRaw = body.session_id;
  let sessionId: string | null = null;
  if (sessionIdRaw != null && sessionIdRaw !== "") {
    const s = String(sessionIdRaw).trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
      return json({ error: "invalid_session_id" }, 400);
    }
    sessionId = s;
  }

  // Validation helpers. Empty / null input means "skip" since every
  // self-report field is optional in the schema. `undefined` from these
  // helpers signals "the caller sent something, but it's out of range / not
  // a number".
  const toNum = (v: any, lo: number, hi: number): number | null | undefined => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!isFinite(n)) return undefined;
    if (n < lo || n > hi) return undefined;
    return n;
  };
  const toInt = (v: any, lo: number, hi: number): number | null | undefined => {
    const n = toNum(v, lo, hi);
    if (n === undefined) return undefined;
    return n === null ? null : Math.round(n);
  };
  const toBool = (v: any): boolean | null | undefined => {
    if (v == null || v === "") return null;
    if (typeof v === "boolean") return v;
    if (v === "true" || v === 1 || v === "1") return true;
    if (v === "false" || v === 0 || v === "0") return false;
    return undefined;
  };
  const txt = (v: any): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s.length ? s : null;
  };

  // Shared trio.
  const stuckToPlan = toBool(body.stuck_to_plan);
  if (stuckToPlan === undefined) return json({ error: "invalid_stuck_to_plan" }, 400);
  const feeling = toInt(body.feeling_1to5, 1, 5);
  if (feeling === undefined) return json({ error: "invalid_feeling_1to5" }, 400);

  // Pre-specific.
  const sleepHours = toNum(body.sleep_hours, 0, 16);
  if (sleepHours === undefined) return json({ error: "invalid_sleep_hours" }, 400);
  const caffeine = toInt(body.caffeine_mg, 0, 1000);
  if (caffeine === undefined) return json({ error: "invalid_caffeine_mg" }, 400);
  const stress = toInt(body.stress_1to5, 1, 5);
  if (stress === undefined) return json({ error: "invalid_stress_1to5" }, 400);
  const readiness = toInt(body.readiness_1to5, 1, 5);
  if (readiness === undefined) return json({ error: "invalid_readiness_1to5" }, 400);

  // Post-specific.
  const pumps = toInt(body.pumps_1to5, 1, 5);
  if (pumps === undefined) return json({ error: "invalid_pumps_1to5" }, 400);
  const soreness = toInt(body.soreness_post_1to5, 1, 5);
  if (soreness === undefined) return json({ error: "invalid_soreness_post_1to5" }, 400);

  // RIR sense: optional enum. Allow null, reject anything else off-list.
  let rirSense: string | null = null;
  if (body.rir_sense != null && body.rir_sense !== "") {
    const r = String(body.rir_sense).trim();
    if (!RIR_VALUES.includes(r as typeof RIR_VALUES[number])) {
      return json({ error: "invalid_rir_sense", expected: RIR_VALUES }, 400);
    }
    rirSense = r;
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const row = {
    client_id: clientId,
    session_id: sessionId,
    phase,
    stuck_to_plan: stuckToPlan,
    feeling_1to5: feeling,
    pains: txt(body.pains),
    sleep_hours: sleepHours,
    caffeine_mg: caffeine,
    stress_1to5: stress,
    readiness_1to5: readiness,
    pumps_1to5: pumps,
    rir_sense: rirSense,
    soreness_post_1to5: soreness,
    notes: txt(body.notes),
    submitted_at: new Date().toISOString(),
  };

  // Upsert on (session_id, phase). When session_id is null the unique
  // constraint allows multiple rows (Postgres treats NULLs as distinct), so
  // an "ad hoc" pre/post checkin without a session row will just insert
  // each time. That's fine for now: the coach view stamps each row anyway
  // and the unique conflict target only fires when a real session_id exists.
  let upsertQuery = supabase.from("workout_session_checkins");
  const { data, error } = sessionId
    ? await upsertQuery
        .upsert(row, { onConflict: "session_id,phase" })
        .select()
        .single()
    : await upsertQuery
        .insert(row)
        .select()
        .single();
  if (error) {
    console.error("workout_checkin_upsert_failed", error.message);
    return json({ error: "upsert_failed", detail: error.message }, 500);
  }

  await logEvent(supabase, "workout_checkin.submitted", {
    client_id: clientId,
    props: {
      phase,
      session_id: sessionId,
      feeling_1to5: feeling,
      readiness_1to5: phase === "pre" ? readiness : null,
      pumps_1to5: phase === "post" ? pumps : null,
      rir_sense: phase === "post" ? rirSense : null,
    },
  });

  return json({ ok: true, checkin: data }, 200);
});
