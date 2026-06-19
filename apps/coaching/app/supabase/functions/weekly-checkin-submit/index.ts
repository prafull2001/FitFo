// Edge function: weekly-checkin-submit
//
// Tranche D (client logging surfaces).
//
// Saturday-evening weekly recap form. Distinct from daily_checkins:
// daily_checkins is per-day adherence, weekly_check_ins is the Saturday
// reflection (weight, week-level adherence, 1-5 wellness scales, free text,
// optional photo). Coach review queue and the adaptive macro engine both
// pull from this row.
//
// Body: {
//   client_token,
//   week_start,                  // ISO date, Monday of the week being reviewed
//   weight_lbs?,                 // numeric, 30-800
//   adherence_nutrition_pct?,    // int 0-100
//   adherence_workout_pct?,      // int 0-100
//   energy_level?,               // int 1-5
//   sleep_quality?,              // int 1-5
//   stress_level?,               // int 1-5
//   hunger_level?,               // int 1-5
//   what_worked?,                // text
//   what_did_not?,               // text
//   next_week_focus?,            // text
//   photo_url?                   // text (already-uploaded storage URL)
// }
//
// Auth: client token (HMAC). week_start defines the upsert key so a client
// can revise their entry within the same week without dup rows.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Parse and normalize body. Null/array bodies would crash downstream
  // property access, so coerce to plain object.
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // Verify the client token. Token is passed in body for client-flow funcs
  // (no header needed by the SPA). Fall back to header for parity with
  // requireClient-style callers.
  const token = (typeof body.client_token === "string" ? body.client_token : null)
              ?? req.headers.get("x-client-token");
  const clientId = await verifyClientToken(token);
  if (!clientId) return json({ error: "unauthorized_client" }, 401);

  // week_start must be a valid ISO date (YYYY-MM-DD). The table also has a
  // unique (client_id, week_start) so we use it as the conflict target.
  const weekStart = String(body.week_start ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
    return json({ error: "invalid_week_start", expected: "YYYY-MM-DD" }, 400);
  }

  // Helpers: numeric/int validation. We accept null/undefined as "skip"
  // because every self-report field is optional in the schema.
  const toNum = (v: any, lo: number, hi: number) => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!isFinite(n)) return undefined; // signal "invalid"
    if (n < lo || n > hi) return undefined;
    return n;
  };
  const toInt = (v: any, lo: number, hi: number) => {
    const n = toNum(v, lo, hi);
    if (n === undefined) return undefined;
    return n === null ? null : Math.round(n);
  };

  const weight = toNum(body.weight_lbs, 30, 800);
  if (weight === undefined) return json({ error: "invalid_weight_lbs" }, 400);

  const adherenceN = toInt(body.adherence_nutrition_pct, 0, 100);
  if (adherenceN === undefined) return json({ error: "invalid_adherence_nutrition_pct" }, 400);
  const adherenceW = toInt(body.adherence_workout_pct, 0, 100);
  if (adherenceW === undefined) return json({ error: "invalid_adherence_workout_pct" }, 400);

  const energy = toInt(body.energy_level, 1, 5);
  if (energy === undefined) return json({ error: "invalid_energy_level" }, 400);
  const sleep = toInt(body.sleep_quality, 1, 5);
  if (sleep === undefined) return json({ error: "invalid_sleep_quality" }, 400);
  const stress = toInt(body.stress_level, 1, 5);
  if (stress === undefined) return json({ error: "invalid_stress_level" }, 400);
  const hunger = toInt(body.hunger_level, 1, 5);
  if (hunger === undefined) return json({ error: "invalid_hunger_level" }, 400);

  // Free-text fields: trim, treat empty as null. No length cap server-side
  // (client-side textarea caps to a sane size); column is plain text.
  const txt = (v: any): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s.length ? s : null;
  };

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Upsert by (client_id, week_start). submitted_at always stamped on this
  // call so the coach review queue knows when the recap landed (or was
  // edited). coach_reply / coach_replied_at preserved by the upsert because
  // we don't include them in the payload.
  const row = {
    client_id: clientId,
    week_start: weekStart,
    submitted_at: new Date().toISOString(),
    weight_lbs: weight,
    adherence_nutrition_pct: adherenceN,
    adherence_workout_pct: adherenceW,
    energy_level: energy,
    sleep_quality: sleep,
    stress_level: stress,
    hunger_level: hunger,
    what_worked: txt(body.what_worked),
    what_did_not: txt(body.what_did_not),
    next_week_focus: txt(body.next_week_focus),
    loved_training: txt(body.loved_training),
    disliked_training: txt(body.disliked_training),
    photo_url: txt(body.photo_url),
  };

  const { data, error } = await supabase
    .from("weekly_check_ins")
    .upsert(row, { onConflict: "client_id,week_start" })
    .select()
    .single();
  if (error) {
    console.error("weekly_checkin_upsert_failed", error.message);
    return json({ error: "upsert_failed" }, 500);
  }

  // Mirror the weight into weight_logs so the trend view picks it up
  // (clients who only submit weekly recaps still get a weight history).
  // Best-effort: failures here do not block the recap response.
  if (weight != null) {
    const { error: wErr } = await supabase
      .from("weight_logs")
      .upsert(
        { client_id: clientId, date: weekStart, weight_lbs: weight, notes: "weekly check-in" },
        { onConflict: "client_id,date" },
      );
    if (wErr) console.error("weekly_checkin_weight_mirror_failed", wErr.message);
  }

  await logEvent(supabase, "weekly_checkin.submitted", {
    client_id: clientId,
    props: {
      week_start: weekStart,
      has_photo: !!row.photo_url,
      adherence_nutrition_pct: adherenceN,
      adherence_workout_pct: adherenceW,
    },
  });

  // Coach notification, drop a notifications row so the recap surfaces on
  // Today the moment the client hits submit. Falls back to lead_events
  // (kind=weekly_checkin_received) if the notifications table rejects.
  const { data: client } = await supabase
    .from("clients")
    .select("id, preferred_name, name, coach_id, assigned_coach_id")
    .eq("id", clientId)
    .maybeSingle();
  if (client) {
    const coachId = client.assigned_coach_id ?? client.coach_id ?? null;
    const who = client.preferred_name || client.name || "Client";
    const detail = `energy ${energy ?? "-"}/5, sleep ${sleep ?? "-"}/5, nutrition ${adherenceN ?? "-"}%`;
    const notifRow = {
      coach_id: coachId,
      client_id: clientId,
      kind: "weekly_checkin_received",
      link_path: `/coach/cohort?client=${clientId}`,
      title: `${who} submitted weekly recap`,
      body: detail,
    };
    const { error: nErr } = await supabase.from("notifications").insert(notifRow);
    if (nErr) {
      console.warn("weekly_checkin_notification_failed_fallback_to_lead_events", nErr.message);
      await supabase.from("lead_events").insert({
        kind: "weekly_checkin_received",
        meta: { client_id: clientId, coach_id: coachId, week_start: weekStart, detail },
      });
    }
  }

  return json({ checkin: data }, 200);
});
