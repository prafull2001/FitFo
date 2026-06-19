// Edge function: measurement-log
//
// Tranche D (client logging surfaces).
//
// Logs a body_measurements row for a given date. The legacy `log?action=
// measurements` endpoint covers the same surface, but this dedicated
// endpoint matches the new client-logging contract (token in body, single
// purpose) and lets the SPA call without action-routing.
//
// Body: {
//   client_token,
//   date,         // ISO date; defaults to today
//   waist_in?, hips_in?, chest_in?, arm_in?, thigh_in?, neck_in?, bf_pct?,
//   notes?
// }
//
// Behavior: UPSERT on (client_id, date). At least one measurement field
// must be present (notes alone is a no-op from the data side).
//
// Auth: client token (HMAC).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

// Allowed measurement fields and their ranges. Sanity bounds prevent fat-
// finger entries (e.g. waist_in=900) from polluting the trend chart.
const MEASUREMENT_FIELDS: Record<string, { lo: number; hi: number }> = {
  waist_in: { lo: 10, hi: 80 },
  hips_in:  { lo: 10, hi: 80 },
  chest_in: { lo: 10, hi: 80 },
  arm_in:   { lo: 5,  hi: 30 },
  thigh_in: { lo: 10, hi: 50 },
  neck_in:  { lo: 8,  hi: 30 },
  bf_pct:   { lo: 2,  hi: 60 },
};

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

  // Default date to today (server time, UTC slice) if omitted.
  const today = new Date().toISOString().slice(0, 10);
  const date = String(body.date ?? today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ error: "invalid_date", expected: "YYYY-MM-DD" }, 400);
  }

  // Validate and collect any provided measurement fields.
  const row: Record<string, unknown> = { client_id: clientId, date };
  let anyProvided = false;
  for (const [field, { lo, hi }] of Object.entries(MEASUREMENT_FIELDS)) {
    const v = body[field];
    if (v == null || v === "") continue;
    const n = Number(v);
    if (!isFinite(n) || n < lo || n > hi) {
      return json({ error: `invalid_${field}`, range: [lo, hi] }, 400);
    }
    row[field] = n;
    anyProvided = true;
  }

  if (!anyProvided) return json({ error: "no_measurements_provided" }, 400);

  // Notes are optional, trimmed, empty-coerced-to-null.
  const notes = body.notes == null ? null : String(body.notes).trim();
  row.notes = notes && notes.length ? notes : null;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Upsert on (client_id, date), same-day re-entries overwrite, which is
  // the expected behavior (clients re-measure if they realize they
  // mismeasured the first time).
  const { data, error } = await supabase
    .from("body_measurements")
    .upsert(row, { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) {
    console.error("measurement_log_upsert_failed", error.message);
    return json({ error: "upsert_failed", detail: error.message }, 500);
  }

  await logEvent(supabase, "measurement.logged", {
    client_id: clientId,
    props: {
      date,
      fields: Object.keys(row).filter((k) => k in MEASUREMENT_FIELDS),
    },
  });

  return json({ measurement: data }, 200);
});
