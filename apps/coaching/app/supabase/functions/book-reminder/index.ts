// Edge function: book-reminder
//
// Hourly cron. Finds bookings in two windows:
//   - 24h out  → "tomorrow" reminder (SMS + email)
//   - 1h out   → "starting soon" reminder (SMS)
//
// Idempotent: a 'reminded_24h' / 'reminded_1h' flag in meta prevents re-sends.
// Dispatch goes through automation_runs so it uses the same sender stack
// as other drips (Twilio/Resend, with logged-only fallbacks).
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = Date.now();

  // Pull all upcoming bookings 1 to 25h out (small superset; we filter into windows below)
  const startISO = new Date(now + 30 * 60_000).toISOString();              // 30m out (covers 1h reminder)
  const endISO   = new Date(now + 25 * 3600_000).toISOString();            // 25h out (covers 24h reminder)

  const { data: bookings } = await supabase
    .from("bookings")
    .select(`
      id, lead_id, client_id, coach_id, kind, scheduled_for, duration_min, join_url, status, outcome,
      lead:lead_id(name, email, phone),
      client:client_id(name, preferred_name, email, phone),
      coach:coach_id(name, handle)
    `)
    .in("status", ["scheduled","confirmed","reminded","rescheduled"])
    .gte("scheduled_for", startISO)
    .lte("scheduled_for", endISO);

  // We need a reminder-tracking record. Reuse automation_runs as the dispatcher.
  // Look up the booking-reminder automation (insert it if missing).
  let { data: auto } = await supabase
    .from("automations")
    .select("id, is_active")
    .eq("slug", "booking-reminder")
    .maybeSingle();
  if (!auto) {
    const { data: ins } = await supabase.from("automations").insert({
      slug: "booking-reminder",
      name: "Booking reminder",
      description: "24h + 1h reminders for bookings.",
      trigger_kind: "event",
      trigger_value: "booking.reminder",
      audience: "all",
      is_active: true,
      steps: [{ delay_h: 0, channel: "sms", template_slug: "booking_reminder" }],
    }).select("id").single();
    auto = ins;
  }

  // Already-sent tracking: pull recent runs tied to these booking IDs
  const bookingIds = (bookings ?? []).map((b: any) => b.id);
  const { data: prevRuns } = bookingIds.length
    ? await supabase.from("automation_runs").select("id, meta, status, scheduled_for")
        .eq("automation_id", auto.id)
        .in("meta->>booking_id", bookingIds)
    : { data: [] };
  const sentByBooking: Record<string, Set<string>> = {};
  (prevRuns ?? []).forEach((r: any) => {
    const bid = r.meta?.booking_id;
    if (!bid) return;
    if (!sentByBooking[bid]) sentByBooking[bid] = new Set();
    if (r.meta?.window) sentByBooking[bid].add(r.meta.window);
  });

  let queued = 0;
  for (const b of (bookings ?? [])) {
    const minsUntil = Math.round((new Date(b.scheduled_for).getTime() - now) / 60_000);
    const recipient = b.client ?? b.lead;
    if (!recipient) continue;
    const sent = sentByBooking[b.id] ?? new Set();

    // R30f: SMS feature-flagged off for launch. The 1h reminder loses its
    // primary channel, we replace with push (we already require IG handle
    // and PWA push opt-in is part of the client onboarding). 24h reminder
    // drops to email-only. Email open rate for booking reminders is good.
    const SMS_ENABLED = (Deno.env.get("SMS_ENABLED") ?? "false").toLowerCase() === "true";
    const windows = SMS_ENABLED ? [
      { id: "24h", min: 60 * 22, max: 60 * 25, channels: ["sms", "email"] },
      { id: "1h",  min: 30,      max: 90,      channels: ["sms"] },
    ] : [
      { id: "24h", min: 60 * 22, max: 60 * 25, channels: ["email", "push"] },
      { id: "1h",  min: 30,      max: 90,      channels: ["push"] },
    ];
    for (const w of windows) {
      if (minsUntil < w.min || minsUntil > w.max) continue;
      if (sent.has(w.id)) continue;

      const firstName = (recipient.preferred_name ?? recipient.name ?? "there").split(" ")[0];
      const coachName = b.coach?.name ?? "Jacob and Nuno";
      const when = w.id === "24h" ? "tomorrow" : "in about an hour";
      const body = `hey ${firstName}, quick reminder: your ${b.kind === "group_call" ? "group call" : "session"} with ${coachName} is ${when}.${b.join_url ? ` join: ${b.join_url}` : ""} see you then.`;

      // Queue one run per channel
      for (const ch of w.channels) {
        if (sent.has(`${w.id}:${ch}`)) continue;
        await supabase.from("automation_runs").insert({
          automation_id: auto.id,
          lead_id: b.lead_id ?? null,
          client_id: b.client_id ?? null,
          step_index: 0,
          scheduled_for: new Date().toISOString(),
          channel: ch,
          status: "pending",
          meta: {
            booking_id: b.id,
            window: w.id,
            template_slug: "booking_reminder",
            template_body: body,
            template_subject: `Reminder: your call with your coaches`,
          },
        });
        queued++;
      }

      // Mark on the booking too
      await supabase.from("bookings").update({ status: "reminded" }).eq("id", b.id);

      await logEvent(supabase, "booking.reminded", {
        lead_id: b.lead_id ?? null,
        client_id: b.client_id ?? null,
        coach_id: b.coach_id ?? null,
        props: {
          booking_id: b.id,
          window: w.id,
          kind: b.kind,
          mins_until: minsUntil,
        },
      });
    }
  }

  return json({ bookings: (bookings ?? []).length, reminders_queued: queued }, 200);
});
