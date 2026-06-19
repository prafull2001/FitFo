// Edge function: weekly-plan-submit
//
// Fix C, weekly planning quiz.
//
// Client-facing. The SPA shows a short Sunday-night form: which days can't
// you train this week, which days have a diet constraint, and free-text
// notes for both. Coach surface (me-cohort.incoming_weekly_plans) lights
// up so the coach can adjust programming before the week kicks off.
//
// Body:
//   { client_token,
//     week_start,                       // ISO YYYY-MM-DD, the Monday
//     days_unavailable_training?,       // array, e.g. ['wed','fri']
//     days_diet_constraint?,            // array, e.g. ['sat']
//     diet_notes?,                      // string
//     week_notes?                       // string
//   }
//
// Upsert key: (client_id, week_start), clients can revise during the week.
//
// Auth: client signed token (X-Client-Token header or body.client_token).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { verifyClientToken } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const DAYS_OF_WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // Token from body (SPA pattern) or X-Client-Token header (parity with
  // requireClient flow).
  const token = (typeof body.client_token === "string" ? body.client_token : null)
              ?? req.headers.get("x-client-token");
  const clientId = await verifyClientToken(token);
  if (!clientId) return json({ error: "unauthorized_client" }, 401);

  // week_start must be ISO YYYY-MM-DD.
  const weekStart = String(body.week_start ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
    return json({ error: "invalid_week_start", expected: "YYYY-MM-DD" }, 400);
  }

  // Normalize the day arrays. We accept either short codes ('wed') or
  // objects ({day:'wed', reason:'travel'}). Anything not in DAYS_OF_WEEK
  // gets dropped silently so a typo doesn't 400 the whole submission.
  const normalizeDays = (raw: unknown): unknown[] => {
    if (!Array.isArray(raw)) return [];
    const out: unknown[] = [];
    for (const v of raw) {
      if (typeof v === "string") {
        const d = v.trim().toLowerCase();
        if (DAYS_OF_WEEK.includes(d)) out.push(d);
      } else if (v && typeof v === "object" && typeof (v as any).day === "string") {
        const d = String((v as any).day).trim().toLowerCase();
        if (DAYS_OF_WEEK.includes(d)) {
          out.push({ ...(v as object), day: d });
        }
      }
    }
    return out;
  };

  const txt = (v: any): string | null => {
    if (v == null) return null;
    const s = String(v).trim();
    return s.length ? s : null;
  };

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const row = {
    client_id: clientId,
    week_start: weekStart,
    days_unavailable_training: normalizeDays(body.days_unavailable_training),
    days_diet_constraint: normalizeDays(body.days_diet_constraint),
    diet_notes: txt(body.diet_notes),
    week_notes: txt(body.week_notes),
  };

  const { data, error } = await supabase
    .from("weekly_plans")
    .upsert(row, { onConflict: "client_id,week_start" })
    .select("id, client_id, week_start, days_unavailable_training, days_diet_constraint, diet_notes, week_notes, created_at, updated_at")
    .single();
  if (error) {
    console.error("weekly_plan_upsert_failed", error.message);
    return json({ error: "upsert_failed" }, 500);
  }

  await logEvent(supabase, "weekly_plan.submitted", {
    client_id: clientId,
    props: {
      week_start: weekStart,
      days_unavailable_count: (row.days_unavailable_training as unknown[]).length,
      days_diet_constraint_count: (row.days_diet_constraint as unknown[]).length,
      has_diet_notes: !!row.diet_notes,
      has_week_notes: !!row.week_notes,
    },
  });

  return json({ plan: data }, 200);
});
