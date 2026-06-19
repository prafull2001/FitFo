// Edge function: weight-log
//
// Tranche D (client logging surfaces).
//
// One-shot endpoint for a client to log their bodyweight for a date.
// Mirrors the legacy `log?action=weight` action but with the new
// client-logging contract (token in body, single purpose).
//
// Body: { client_token, date, weight_lbs, notes? }
// Behavior: UPSERT on (client_id, date).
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

  // Default date to today if omitted; require YYYY-MM-DD shape.
  const today = new Date().toISOString().slice(0, 10);
  const date = String(body.date ?? today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ error: "invalid_date", expected: "YYYY-MM-DD" }, 400);
  }

  // Sanity bounds: 30-800 lbs covers everyone realistic and rejects
  // obvious fat-fingers (e.g. typing 1800 instead of 180).
  const lbs = Number(body.weight_lbs);
  if (!isFinite(lbs) || lbs < 30 || lbs > 800) {
    return json({ error: "invalid_weight_lbs", range: [30, 800] }, 400);
  }
  // Schema is numeric(5,1) so clamp precision to one decimal.
  const weightOneDp = Math.round(lbs * 10) / 10;

  const rawNotes = body.notes == null ? null : String(body.notes).trim();
  const notes = rawNotes && rawNotes.length ? rawNotes : null;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data, error } = await supabase
    .from("weight_logs")
    .upsert(
      { client_id: clientId, date, weight_lbs: weightOneDp, notes },
      { onConflict: "client_id,date" },
    )
    .select()
    .single();
  if (error) {
    console.error("weight_log_upsert_failed", error.message);
    return json({ error: "upsert_failed", detail: error.message }, 500);
  }

  await logEvent(supabase, "weight.logged", {
    client_id: clientId,
    props: { date, weight_lbs: weightOneDp },
  });

  return json({ log: data }, 200);
});
