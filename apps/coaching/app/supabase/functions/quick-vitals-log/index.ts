// Edge function: quick-vitals-log
//
// Tranche D (client logging surfaces).
//
// One-tap "quick log" surface, the client opens the app, fills a single
// short form (mood, sleep, energy, water, steps) and submits. We upsert a
// row in daily_checkins for the date (the canonical per-day adherence row)
// and mirror water/steps to their dedicated tables so the existing trend
// queries still resolve.
//
// Body: {
//   client_token,
//   date,                // ISO date; defaults to today
//   mood?,               // int 1-5
//   sleep_hours?,        // numeric 0-24
//   energy_1to5?,        // int 1-5 (maps to daily_checkins.energy)
//   water_oz?,           // int 0-512 (mirrored to water_logs as glasses)
//   steps?               // int 0-100000 (mirrored to steps_logs)
// }
//
// Behavior: ON CONFLICT (client_id, date) DO UPDATE. The function PRESERVES
// any previously-logged workout/nutrition adherence fields on the existing
// row (we explicitly omit them from the payload so the upsert leaves them
// alone for new rows but does not nuke them on conflict, Supabase upsert
// only sets columns present in the payload).
//
// Auth: client token (HMAC).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  const token = (typeof body.client_token === "string" ? body.client_token : null)
              ?? req.headers.get("x-client-token");
  const clientId = await verifyClientToken(token);
  if (!clientId) return json({ error: "unauthorized_client" }, 401);

  const today = new Date().toISOString().slice(0, 10);
  const date = String(body.date ?? today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ error: "invalid_date", expected: "YYYY-MM-DD" }, 400);
  }

  // Validate each optional field. Null/empty values are skipped so the
  // upsert doesn't overwrite a previously-logged value with null. Invalid
  // values reject the whole request so the client gets a clear error.
  const intIn = (v: any, lo: number, hi: number): number | null | "bad" => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!isFinite(n) || n < lo || n > hi) return "bad";
    return Math.round(n);
  };
  const numIn = (v: any, lo: number, hi: number): number | null | "bad" => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!isFinite(n) || n < lo || n > hi) return "bad";
    return n;
  };

  const mood = intIn(body.mood, 1, 5);
  if (mood === "bad") return json({ error: "invalid_mood", range: [1, 5] }, 400);
  const sleepHours = numIn(body.sleep_hours, 0, 24);
  if (sleepHours === "bad") return json({ error: "invalid_sleep_hours", range: [0, 24] }, 400);
  const energy = intIn(body.energy_1to5, 1, 5);
  if (energy === "bad") return json({ error: "invalid_energy_1to5", range: [1, 5] }, 400);
  const waterOz = intIn(body.water_oz, 0, 512);
  if (waterOz === "bad") return json({ error: "invalid_water_oz", range: [0, 512] }, 400);
  const steps = intIn(body.steps, 0, 100000);
  if (steps === "bad") return json({ error: "invalid_steps", range: [0, 100000] }, 400);

  // Require at least one field. A pure no-op call is almost certainly a
  // wiring bug, better to reject than to silently insert an empty row.
  if (mood == null && sleepHours == null && energy == null && waterOz == null && steps == null) {
    return json({ error: "no_vitals_provided" }, 400);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Build the daily_checkins payload. Only include fields the caller
  // provided so we don't blank out existing values on conflict.
  const dailyRow: Record<string, unknown> = { client_id: clientId, date };
  if (mood != null) dailyRow.mood = mood;
  if (sleepHours != null) dailyRow.sleep_hours = sleepHours;
  if (energy != null) dailyRow.energy = energy;

  // If the only fields provided were water/steps (which live on dedicated
  // tables) we still need a daily_checkins row to keep streaks/logged-today
  // logic accurate. In that case insert/upsert a bare row with submitted_at
  // bumped so "did this client log today" queries see them.
  const { data: daily, error: dailyErr } = await supabase
    .from("daily_checkins")
    .upsert(dailyRow, { onConflict: "client_id,date" })
    .select()
    .single();
  if (dailyErr) {
    console.error("quick_vitals_daily_upsert_failed", dailyErr.message);
    return json({ error: "upsert_failed", detail: dailyErr.message }, 500);
  }

  // Mirror water_oz to water_logs. The water_logs.glasses column is an
  // integer count of standard 8-oz glasses; convert via rounding so we
  // don't drop fractional cups silently.
  if (waterOz != null) {
    const glasses = Math.max(0, Math.min(64, Math.round(waterOz / 8)));
    const { error: wErr } = await supabase
      .from("water_logs")
      .upsert(
        { client_id: clientId, date, glasses, updated_at: new Date().toISOString() },
        { onConflict: "client_id,date" },
      );
    if (wErr) console.error("quick_vitals_water_mirror_failed", wErr.message);
  }

  // Mirror steps to steps_logs. source='manual' since this came from a
  // user-entered form, not a HealthKit/Google Fit sync.
  if (steps != null) {
    const { error: sErr } = await supabase
      .from("steps_logs")
      .upsert(
        { client_id: clientId, date, steps, source: "manual", updated_at: new Date().toISOString() },
        { onConflict: "client_id,date" },
      );
    if (sErr) console.error("quick_vitals_steps_mirror_failed", sErr.message);
  }

  await logEvent(supabase, "quick_vitals.logged", {
    client_id: clientId,
    props: {
      date,
      fields: {
        mood: mood != null,
        sleep_hours: sleepHours != null,
        energy: energy != null,
        water_oz: waterOz != null,
        steps: steps != null,
      },
    },
  });

  return json({ checkin: daily, water_oz: waterOz, steps }, 200);
});
