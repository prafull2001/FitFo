// Edge function: signup
//
// Public endpoint hit by:
//   - landing-page.html signup form
//   - waitlist-sequence emails (signup link)
//   - lead-magnet opt-in form
//
// Creates a `clients` row. If a cohort is open for the coach, also creates
// cycle 1 and routes the client into intake. If closed, the client is added
// to the waitlist for the next cohort.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, clientIp, json, rateLimit, tooManyRequests } from "../_shared/security.js";

interface SignupBody {
  email: string;
  name?: string;
  phone?: string;
  source?: string;
  coach_handle?: string;     // which coach this signup belongs to
  is_founder?: boolean;      // set true by waitlist_launch_* sources
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: CORS });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  let body: SignupBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (!body.email || !/^\S+@\S+\.\S+$/.test(body.email)) {
    return json({ error: "invalid_email" }, 400);
  }

  // Rate limit BEFORE writing to the DB, by IP (5/hr) and by email (1/day).
  // Quiz submissions can hit signup repeatedly from one IP, so the IP cap is
  // generous enough for legit usage but tight enough to stop scripted spam.
  const ip = clientIp(req);
  const emailKey = body.email.toLowerCase().trim();
  const rl = await rateLimit(supabase, [
    { key: `signup:ip:${ip}`,        max: 5, windowSec: 3600 },
    { key: `signup:email:${emailKey}`, max: 1, windowSec: 86400 },
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Resolve coach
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
    // Default to the first active coach (single-tenant deploys).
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

  // Founders sources
  const isFounder =
    body.is_founder === true ||
    (body.source ?? "").startsWith("waitlist_launch");

  // Check cohort capacity if founder source
  if (isFounder) {
    const { data: coachRow } = await supabase
      .from("coaches")
      .select("cohort_cap")
      .eq("id", coachId)
      .single();
    const cap = coachRow?.cohort_cap ?? 30;
    const { count } = await supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("coach_id", coachId)
      .eq("is_founder", true)
      .eq("status", "active");
    if ((count ?? 0) >= cap) {
      // Cap hit, drop into waitlist instead
      return await waitlistOnly(supabase, coachId, body);
    }
  }

  // Upsert client
  const { data: client, error: clientErr } = await supabase
    .from("clients")
    .upsert(
      {
        coach_id: coachId,
        email: body.email.toLowerCase(),
        name: body.name ?? null,
        phone: body.phone ?? null,
        source: body.source ?? "signup",
        is_founder: isFounder,
        status: "waitlist", // intake completion moves to 'active'
      },
      { onConflict: "coach_id,email" }
    )
    .select()
    .single();

  if (clientErr) { console.error("signup_client_failed", clientErr.message); return json({ error: "signup_failed" }, 500); }

  return json(
    {
      client_id: client.id,
      next_step: isFounder ? "intake" : "wait_for_next_cohort",
    },
    200
  );
});

async function waitlistOnly(supabase: any, coachId: string, body: SignupBody) {
  const { data: client, error } = await supabase
    .from("clients")
    .upsert(
      {
        coach_id: coachId,
        email: body.email.toLowerCase(),
        name: body.name ?? null,
        source: body.source ?? "signup_capped",
        is_founder: false,
        status: "waitlist",
      },
      { onConflict: "coach_id,email" }
    )
    .select()
    .single();
  if (error) { console.error("signup_waitlist_failed", error.message); return json({ error: "signup_failed" }, 500); }
  return json(
    { client_id: client.id, next_step: "wait_for_next_cohort", note: "cohort_capped" },
    200
  );
}

