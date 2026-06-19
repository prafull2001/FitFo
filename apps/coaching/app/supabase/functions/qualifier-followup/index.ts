// Edge function: qualifier-followup
//
// Hourly cron. Two reengagement signals:
//   1. qualifier_abandoned
//      Lead started qualifier_messages (>=2 messages) but never hit a
//      qualifier_completed event. Last assistant message is older than 6h
//      and younger than 14d. Fire the `qualifier_abandoned` template.
//   2. qualified_no_book
//      Lead has lead_events kind='qualifier_completed' with outcome that
//      expected a call (call_1on1 or call_group), but no booking row + 48h
//      have passed. Fire the `qualified_no_book` template.
//
// Each lead is dedup'd by writing a lead_event of kind='reengaged' with
// meta.reason = 'qualifier_abandoned' / 'qualified_no_book'. We skip leads
// that already have that event in the last 7 days.
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const now = Date.now();
  const sixHoursAgo = new Date(now - 6 * 3600_000).toISOString();
  const twoDaysAgo  = new Date(now - 48 * 3600_000).toISOString();
  const twoWeeksAgo = new Date(now - 14 * 86400_000).toISOString();
  const sevenDaysAgo = new Date(now - 7 * 86400_000).toISOString();

  let abandonedFired = 0;
  let noBookFired = 0;

  // ---------------------------------------------------------------------
  // 1. qualifier_abandoned
  // Find recent assistant messages (older than 6h, newer than 14d) that
  // belong to leads who never reached qualifier_completed.
  // ---------------------------------------------------------------------
  const { data: stuck } = await supabase
    .from("qualifier_messages")
    .select("lead_id, created_at")
    .eq("role", "assistant")
    .lte("created_at", sixHoursAgo)
    .gte("created_at", twoWeeksAgo)
    .order("created_at", { ascending: false })
    .limit(500);

  // Dedup: only consider each lead_id once (the most recent assistant turn)
  const seen = new Set<string>();
  const candidates: { lead_id: string; last_at: string }[] = [];
  for (const row of (stuck ?? [])) {
    if (seen.has(row.lead_id)) continue;
    seen.add(row.lead_id);
    candidates.push({ lead_id: row.lead_id, last_at: row.created_at });
  }

  for (const c of candidates) {
    // Already completed? Skip.
    const { count: completedCount } = await supabase
      .from("lead_events")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", c.lead_id)
      .eq("kind", "qualifier_completed");
    if ((completedCount ?? 0) > 0) continue;

    // Already reengaged for this reason in the last 7d? Skip.
    const { data: recent } = await supabase
      .from("lead_events")
      .select("id")
      .eq("lead_id", c.lead_id)
      .eq("kind", "reengaged")
      .gte("created_at", sevenDaysAgo)
      .limit(1);
    if (recent && recent.length > 0) continue;

    // Lead still alive? Skip closed_won/lost/cold.
    const { data: lead } = await supabase
      .from("leads")
      .select("id, email, name, status")
      .eq("id", c.lead_id)
      .maybeSingle();
    if (!lead || ["closed_won","closed_lost"].includes(lead.status)) continue;

    await queueReengagement(supabase, lead, "qualifier_abandoned");
    abandonedFired++;
  }

  // ---------------------------------------------------------------------
  // 2. qualified_no_book
  // Leads whose qualifier_completed event was >48h ago with a call outcome,
  // but no booking row yet.
  // ---------------------------------------------------------------------
  const { data: events } = await supabase
    .from("lead_events")
    .select("lead_id, meta, created_at")
    .eq("kind", "qualifier_completed")
    .lte("created_at", twoDaysAgo)
    .gte("created_at", twoWeeksAgo)
    .order("created_at", { ascending: false })
    .limit(500);

  const ledEvents = new Map<string, any>();
  for (const e of (events ?? [])) {
    if (!ledEvents.has(e.lead_id)) ledEvents.set(e.lead_id, e);
  }

  for (const [leadId, ev] of ledEvents) {
    const outcome = ev.meta?.outcome ?? "call_group";
    if (!["call_1on1", "call_group"].includes(outcome)) continue;

    // Has a booking already?
    const { count: bookingCount } = await supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", leadId);
    if ((bookingCount ?? 0) > 0) continue;

    // Reengaged recently?
    const { data: recent } = await supabase
      .from("lead_events")
      .select("id")
      .eq("lead_id", leadId)
      .eq("kind", "reengaged")
      .gte("created_at", sevenDaysAgo)
      .limit(1);
    if (recent && recent.length > 0) continue;

    const { data: lead } = await supabase
      .from("leads")
      .select("id, email, name, status")
      .eq("id", leadId)
      .maybeSingle();
    if (!lead || ["closed_won","closed_lost"].includes(lead.status)) continue;

    await queueReengagement(supabase, lead, "qualified_no_book");
    noBookFired++;
  }

  return json({ abandoned_fired: abandonedFired, no_book_fired: noBookFired }, 200);
});

async function queueReengagement(supabase: any, lead: any, reason: "qualifier_abandoned" | "qualified_no_book") {
  // Find or create the reengagement automation (per reason)
  let { data: auto } = await supabase
    .from("automations")
    .select("id, is_active, steps")
    .eq("slug", reason)
    .maybeSingle();

  if (!auto) {
    const isAbandoned = reason === "qualifier_abandoned";
    const { data: ins } = await supabase.from("automations").insert({
      slug: reason,
      name: isAbandoned ? "Qualifier abandoned" : "Qualified but never booked",
      description: isAbandoned
        ? "Lead started intake chat but never completed. Single email after 6h."
        : "Lead qualified but did not book within 48h. Single nudge.",
      trigger_kind: "event",
      trigger_value: reason,
      audience: "lead",
      is_active: true,
      steps: [{ delay_h: 0, channel: "email", template_slug: reason }],
    }).select("id, is_active, steps").single();
    auto = ins;
  }

  if (!auto?.is_active) return;

  const steps = (auto.steps ?? []) as Array<{ delay_h: number; channel: string; template_slug: string }>;
  const now = Date.now();
  const rows = steps.map((s, i) => ({
    automation_id: auto.id,
    lead_id: lead.id,
    step_index: i,
    scheduled_for: new Date(now + (s.delay_h ?? 0) * 3600_000).toISOString(),
    channel: s.channel,
    status: "pending" as const,
    meta: { template_slug: s.template_slug, reason },
  }));
  if (rows.length > 0) await supabase.from("automation_runs").insert(rows);

  await supabase.from("lead_events").insert({
    lead_id: lead.id,
    kind: "reengaged",
    meta: { reason },
  });
}
