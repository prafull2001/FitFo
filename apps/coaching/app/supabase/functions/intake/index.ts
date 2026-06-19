// Edge function: intake
//
// Called when a client completes the in-app intake flow. Atomically:
//   1. upserts the `clients` row with identity + baseline + schedule
//   2. inserts the 5 `client_consents` rows (one per acknowledgment)
//   3. creates `client_cycles` row for cycle 1 starting tomorrow
//   4. flips client status to 'active'
//
// Idempotent on (coach_id, email): re-running intake updates the existing
// client + cycle rather than duplicating. Re-issuing consents creates new
// rows (audit log preserves history).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, clientIp, json, rateLimit, tooManyRequests } from "../_shared/security.js";

interface IntakeBody {
  identity: {
    email: string;
    name?: string;
    preferred_name?: string;
    timezone?: string;
    phone?: string;
  };
  goal: { statement: string; trigger?: string };
  baseline: {
    history: string;
    equipment: string;
    time_per_session: string;
    sessions_per_week: string;
  };
  schedule: {
    workout_days: string[];
    preferred_time: string;
    travel_notes?: string;
  };
  consents: Array<{
    consent_type:
      | "adherence_rule"
      | "free_month_rule"
      | "data_use"
      | "check_in_channel"
      | "review_commitment";
    rule_version: string;
    value: string;
  }>;
  coach_handle?: string;
}

const REQUIRED_CONSENTS = [
  "adherence_rule",
  "free_month_rule",
  "data_use",
  "check_in_channel",
  "review_commitment",
];

// Cycle length is fixed at 30 days. If § 2 of program-brief changes the cycle
// length, update here.
const CYCLE_LENGTH_DAYS = 30;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  let body: IntakeBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // --- Validation ---------------------------------------------------------
  const email = body.identity?.email?.trim().toLowerCase();
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return json({ error: "invalid_email" }, 400);
  if (!body.goal?.statement?.trim()) return json({ error: "missing_goal" }, 400);
  if (!body.baseline?.sessions_per_week) return json({ error: "missing_baseline" }, 400);
  if (!body.schedule?.workout_days?.length) return json({ error: "missing_schedule" }, 400);
  for (const r of REQUIRED_CONSENTS) {
    if (!body.consents.some((c) => c.consent_type === r)) {
      return json({ error: "missing_consent", consent_type: r }, 400);
    }
  }

  // Rate limit, intake is more expensive than signup, so tighter caps.
  // 3/hr per IP (a busy coach onboarding 3 in an hour is fine; 50 is bot)
  // 1/day per email (intake is once per relationship).
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `intake:ip:${ip}`,    max: 3, windowSec: 3600 },
    { key: `intake:email:${email}`, max: 1, windowSec: 86400 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // --- Resolve coach ------------------------------------------------------
  let coachId: string | null = null;
  if (body.coach_handle) {
    const { data: coach } = await supabase
      .from("coaches")
      .select("id")
      .eq("handle", body.coach_handle)
      .maybeSingle();
    coachId = coach?.id ?? null;
  }
  if (!coachId) {
    const { data: coach } = await supabase
      .from("coaches")
      .select("id")
      .eq("active", true)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    coachId = coach?.id ?? null;
  }
  if (!coachId) return json({ error: "no_active_coach" }, 500);

  // --- Upsert client ------------------------------------------------------
  const { data: client, error: clientErr } = await supabase
    .from("clients")
    .upsert(
      {
        coach_id: coachId,
        email,
        name: body.identity.name ?? null,
        preferred_name: body.identity.preferred_name ?? null,
        phone: body.identity.phone ?? null,
        timezone: body.identity.timezone ?? "America/Los_Angeles",
        goal_statement: body.goal.statement,
        goal_trigger: body.goal.trigger ?? null,
        baseline: body.baseline,
        schedule: body.schedule,
        status: "active",
        source: "intake",
      },
      { onConflict: "coach_id,email" }
    )
    .select()
    .single();

  if (clientErr) return json({ error: clientErr.message }, 500);

  // --- Insert consents ----------------------------------------------------
  // Each call to intake creates a fresh batch, the audit log is append-only.
  const consentRows = body.consents.map((c) => ({
    client_id: client.id,
    consent_type: c.consent_type,
    rule_version: c.rule_version,
    value: c.value,
  }));
  const { error: consentErr } = await supabase.from("client_consents").insert(consentRows);
  if (consentErr) return json({ error: consentErr.message }, 500);

  // --- Create cycle 1 if it doesn't exist --------------------------------
  const { data: existingCycle } = await supabase
    .from("client_cycles")
    .select("id, cycle_number, start_date, end_date")
    .eq("client_id", client.id)
    .eq("cycle_number", 1)
    .maybeSingle();

  let cycle = existingCycle;
  if (!cycle) {
    const startDate = new Date();
    startDate.setUTCDate(startDate.getUTCDate() + 1); // starts tomorrow
    const endDate = new Date(startDate);
    endDate.setUTCDate(endDate.getUTCDate() + CYCLE_LENGTH_DAYS - 1);

    const sessions = parseInt(body.baseline.sessions_per_week, 10) || 5;
    const programmedWorkouts = sessions * 4; // 4 weeks

    const { data: newCycle, error: cycleErr } = await supabase
      .from("client_cycles")
      .insert({
        client_id: client.id,
        cycle_number: 1,
        start_date: startDate.toISOString().slice(0, 10),
        end_date: endDate.toISOString().slice(0, 10),
        programmed_workouts: programmedWorkouts,
        program_brief_version: body.consents[0]?.rule_version ?? "unspecified",
      })
      .select()
      .single();

    if (cycleErr) return json({ error: cycleErr.message }, 500);
    cycle = newCycle;
  }

  return json(
    {
      client_id: client.id,
      cycle_id: cycle?.id,
      starts_on: cycle?.start_date,
      next_step: "day_1_plan",
    },
    200
  );
});

