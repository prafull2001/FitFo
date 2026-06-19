// Edge function: no-show-recovery
//
// Cron, runs every 5 minutes. Finds bookings that have come and gone without
// being marked attended, and fires a recovery sequence: SMS + email + push.
//
// Why this exists:
//   First-call no-show rate for cold leads is 40-60% industry-wide. Reminders
//   cap that, but the highest-leverage move is the message that goes out
//   immediately after the missed window: "Saw we missed each other. Two
//   minute loom from me on what this would look like for you. Want to grab
//   another slot?". Recovers ~30% of no-shows and the rebooked calls close
//   better than the originals because the lead has now demonstrated intent
//   twice.
//
// Window logic:
//   - fires once the booking is past scheduled_for + 15 min
//   - skipped if booking.status is already attended/cancelled/rescheduled
//   - skipped if an automation_run with meta.no_show_recovery=true already
//     exists for this booking (idempotent)
//   - skipped if more than 6 hours past (don't recover ancient no-shows; the
//     coach should handle those by hand)
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

const RECOVERY_AFTER_MIN = 15;
const RECOVERY_BEFORE_MIN = 6 * 60; // 6 hours

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // R19 (Priya R18 sweep): top-level try/catch so a partial-deploy or
  // schema-drift failure writes an events row instead of failing silently
  // overnight with nothing in any log a human checks.
  try {
    return await runRecovery(supabase);
  } catch (e) {
    console.error("no_show_recovery_fatal", e);
    await logEvent(supabase, "cron_failure", {
          props: { fn: "no-show-recovery", error: String(e), stack: (e instanceof Error ? e.stack : null) },
    }).catch(() => {});
    return json({ error: "cron_failed", detail: String(e) }, 500);
  }
});

async function runRecovery(supabase: any) {
  const now = Date.now();
  const fromISO = new Date(now - RECOVERY_BEFORE_MIN * 60_000).toISOString();
  const toISO   = new Date(now - RECOVERY_AFTER_MIN * 60_000).toISOString();

  // Find candidate bookings. Post-pivot: cal_com_one_on_one_url +
  // cal_com_discovery_url dropped from coaches. Rebook URL falls back to
  // env CAL_FALLBACK_JACOB_GROUP_CALL inside the loop below.
  const { data: bookings, error: bErr } = await supabase
    .from("bookings")
    .select(`
      id, lead_id, client_id, coach_id, kind, scheduled_for, join_url, status, outcome,
      lead:lead_id(id, name, email, phone),
      client:client_id(id, name, preferred_name, email, phone),
      coach:coach_id(id, name, handle)
    `)
    .gte("scheduled_for", fromISO)
    .lte("scheduled_for", toISO)
    .not("status", "in", "(attended,cancelled,rescheduled)");
  if (bErr) return json({ error: bErr.message }, 500);

  // Bootstrap the no-show-recovery automation row (re-runs are idempotent)
  let { data: auto } = await supabase
    .from("automations")
    .select("id, is_active")
    .eq("slug", "no-show-recovery")
    .maybeSingle();
  if (!auto) {
    const { data: ins } = await supabase.from("automations").insert({
      slug: "no-show-recovery",
      name: "No-show recovery",
      description: "Fires immediately after a missed booking. SMS + email + push with a re-book link.",
      trigger_kind: "event",
      trigger_value: "booking.no_show",
      audience: "all",
      is_active: true,
      steps: [
        { delay_h: 0, channel: "sms",   template_slug: "no_show_recovery_sms" },
        { delay_h: 0, channel: "email", template_slug: "no_show_recovery_email" },
        { delay_h: 0, channel: "push",  template_slug: "no_show_recovery_push" },
      ],
    }).select("id, is_active").single();
    auto = ins;
  }
  if (!auto?.is_active) {
    return json({ skipped: "automation_inactive" }, 200);
  }

  // Idempotency: which bookings have already been recovered?
  const bookingIds = (bookings ?? []).map((b: any) => b.id);
  const { data: prevRuns } = bookingIds.length
    ? await supabase
        .from("automation_runs")
        .select("id, meta")
        .eq("automation_id", auto.id)
        .in("meta->>booking_id", bookingIds)
    : { data: [] };
  const recoveredBookings = new Set<string>();
  (prevRuns ?? []).forEach((r: any) => {
    if (r.meta?.booking_id) recoveredBookings.add(r.meta.booking_id);
  });

  let queued = 0;
  let marked = 0;
  for (const b of (bookings ?? [])) {
    if (recoveredBookings.has(b.id)) continue;
    const recipient = b.client ?? b.lead;
    if (!recipient) continue;

    const firstName = (recipient.preferred_name ?? recipient.name ?? "there").split(" ")[0];
    const coachName = b.coach?.name ?? "Jacob";
    // Post-pivot: solo Jacob, single group_call kind. Rebook URL pulled from
    // env (Stripe checkout for warm leads, group-call Cal for everyone else).
    const rebookUrl = Deno.env.get("STRIPE_GROUP_CHECKOUT_URL")
      ?? Deno.env.get("CAL_FALLBACK_JACOB_GROUP_CALL")
      ?? Deno.env.get("CAL_FALLBACK_SHARED")
      ?? null;

    // R9 (Jordan): two copy variants. Upsell calls come from clients
    // the coach already DMs weekly, "missed each other" is the wrong
    // tone there. Cold-lead variant stays for first-call no-shows.
    const isUpsellCall = b.kind === "upsell_call" || b.meta?.source === "free_upsell";

    let smsBody: string;
    let emailSubject: string;
    let emailBody: string;
    let pushTitle: string;
    let pushBody: string;

    if (isUpsellCall) {
      // Warm relationship, no apology theatre, just "still want to talk?"
      smsBody = `Hey ${firstName}, no stress that we missed today. Still want to talk through Group, or hold off for now?${rebookUrl ? ` Easy reschedule: ${rebookUrl}` : ""}`;
      emailSubject = `${firstName}, still want to talk?`;
      emailBody = `Hey ${firstName},\n\nNo stress that we didn't connect today. Two options:\n\n1. Still want to chat about stepping up to Group? Grab another time${rebookUrl ? `: ${rebookUrl}` : "."}\n\n2. Not the right window? Just reply with "hold" and I'll come back to you in a month.\n\nEither way works. No pressure.\n\n${coachName}`;
      pushTitle = `${firstName}, still want to talk?`;
      pushBody = `${coachName} here. Reschedule or hold off, your call.`;
    } else {
      // Cold lead first-call variant, apology + friendly nudge.
      smsBody = `Hey ${firstName}, ${coachName} here. Looks like we missed each other on the call. No worries, happens. If the timing was off, want me to send you another slot?${rebookUrl ? ` ${rebookUrl}` : ""}`;
      emailSubject = `Missed you on the call, ${firstName}`;
      emailBody = `Hey ${firstName},\n\n${coachName} here. Looks like we missed each other on the call today. No worries.\n\nIf the timing didn't work, just grab another slot when it suits you${rebookUrl ? `:\n\n${rebookUrl}\n\n` : ".\n\n"}If something else came up and you want to talk about it, just reply to this email. I read every one.\n\n${coachName}`;
      pushTitle = `Missed our call, ${firstName}`;
      pushBody = `${coachName} here. No stress, let's find another time.`;
    }

    // R30f: SMS is feature-flagged off for launch. Skip the SMS row entirely
    // when SMS_ENABLED is off so we don't double-send (automation-runner
    // downgrades SMS to email at execute time, which would duplicate the
    // existing email row). When SMS_ENABLED flips back on we include SMS again.
    const SMS_ENABLED = (Deno.env.get("SMS_ENABLED") ?? "false").toLowerCase() === "true";

    const baseMeta = { booking_id: b.id, no_show_recovery: true };
    const rows = [
      ...(SMS_ENABLED ? [{ channel: "sms",   meta: { ...baseMeta, template_slug: "no_show_recovery_sms",   template_body: smsBody } }] : []),
      { channel: "email", meta: { ...baseMeta, template_slug: "no_show_recovery_email", template_body: emailBody, template_subject: emailSubject } },
      { channel: "push",  meta: { ...baseMeta, template_slug: "no_show_recovery_push",  template_body: pushBody,  template_subject: pushTitle } },
    ];

    // Skip channels we don't have the contact rail for, but still queue them
    // (automation-runner will mark them skipped). Keeps the run history honest.
    const insertRows = rows.map((r, i) => ({
      automation_id: auto!.id,
      lead_id: b.lead_id ?? null,
      client_id: b.client_id ?? null,
      step_index: i,
      scheduled_for: new Date().toISOString(),
      channel: r.channel,
      status: "pending" as const,
      meta: r.meta,
    }));
    await supabase.from("automation_runs").insert(insertRows);
    queued += insertRows.length;

    // Mark the booking as no_show (if not already) so it shows up correctly
    // in the funnel analytics + so a second cron tick doesn't re-pick it.
    if (b.status !== "no_show") {
      await supabase.from("bookings").update({
        status: "no_show",
        outcome: b.outcome ?? "no_show",
      }).eq("id", b.id);
      marked++;
    }

    // Lead event + unified event stream for analytics.
    if (b.lead_id) {
      await supabase.from("lead_events").insert({
        lead_id: b.lead_id,
        kind: "no_show",
        meta: { booking_id: b.id, kind: b.kind, recovery_fired: true },
      });
    }
    await logEvent(supabase, "booking.no_show", {
      lead_id: b.lead_id ?? null,
      client_id: b.client_id ?? null,
      coach_id: b.coach_id ?? null,
      props: { booking_id: b.id, kind: b.kind, recovery_queued: true },
    });
  }

  return json({
    bookings_checked: (bookings ?? []).length,
    recoveries_queued: queued,
    bookings_marked_no_show: marked,
  }, 200);
}
