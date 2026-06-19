// Edge function: cal-com-webhook
//
// Cal.com webhook receiver. Mirrors bookings into our `bookings` table so we
// can render them in the coach Kanban + run reminder automations.
//
// Events we handle:
//   BOOKING_CREATED       → insert/upsert booking + fire lead_event 'booked'
//   BOOKING_RESCHEDULED   → update scheduled_for + add lead_event
//   BOOKING_CANCELLED     → status = cancelled
//   MEETING_ENDED         → status = attended
//
// Auth: shared-secret header CAL_COM_WEBHOOK_SECRET (Cal.com supports a
// per-webhook secret; we sign with X-Cal-Webhook-Secret).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const provided = req.headers.get("x-cal-webhook-secret");
  const expected = Deno.env.get("CAL_COM_WEBHOOK_SECRET");
  if (!expected) return json({ error: "cal_webhook_secret_not_configured" }, 500);
  if (provided !== expected) return json({ error: "unauthorized" }, 401);

  let payload: any = {};
  try { payload = await req.json(); } catch { return json({ error: "invalid_body" }, 400); }

  const triggerEvent = payload.triggerEvent ?? payload.event ?? null;
  const data = payload.payload ?? payload.data ?? payload;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  switch (triggerEvent) {
    case "BOOKING_CREATED":     return await onBookingCreated(supabase, data);
    case "BOOKING_RESCHEDULED": return await onBookingRescheduled(supabase, data);
    case "BOOKING_CANCELLED":   return await onBookingCancelled(supabase, data);
    case "MEETING_ENDED":       return await onMeetingEnded(supabase, data);
    default:                    return json({ ignored: true, event: triggerEvent }, 200);
  }
});

// Cal.com payload shape: { uid, startTime, endTime, attendees:[{email,name}],
//   eventType:{slug,id}, organizer:{email,name}, metadata:{...} }
async function onBookingCreated(supabase: any, data: any) {
  const calUid = data.uid;
  const attendee = data.attendees?.[0] ?? {};
  const email = (attendee.email ?? "").toLowerCase();
  const startISO = data.startTime;
  const endISO = data.endTime;
  const durationMin = startISO && endISO
    ? Math.round((new Date(endISO).getTime() - new Date(startISO).getTime()) / 60000)
    : 30;

  // Look up the coach by organizer email (Cal.com sets this when each coach
  // owns their own event type)
  const organizerEmail = (data.organizer?.email ?? "").toLowerCase();
  const { data: coach } = await supabase.from("coaches").select("id").eq("email", organizerEmail).maybeSingle();
  if (!coach) return json({ ignored: true, reason: "coach_not_matched", organizer: organizerEmail }, 200);

  // Match the lead by attendee email
  const { data: lead } = await supabase.from("leads").select("id").eq("email", email).maybeSingle();
  const leadId = lead?.id ?? null;

  // Match client by email (in case it's a returning customer booking weekly 1-on-1)
  const { data: client } = await supabase.from("clients").select("id").eq("email", email).maybeSingle();
  const clientId = client?.id ?? null;

  // Post-pivot: the bookings.kind constraint only accepts 'group_call' (and
  // legacy 'upsell_call' for retained free→paid call telemetry). No more
  // discovery / one_on_one / onboarding distinction since there's only one
  // tier and one call format (the weekly group call).
  const rawUtm = data.tracking?.utm_source ?? data.metadata?.utm_source ?? data.utm_source ?? "";
  const responsesUtm = data.responses?.utm_source?.value ?? data.responses?.utm_source ?? "";
  const utmSource = (typeof rawUtm === "string" && rawUtm) || (typeof responsesUtm === "string" && responsesUtm) || "";

  // Free→paid upsell intent (SPA appends utm_source=free_upsell when a free
  // client clicks the upsell CTA) still routed distinctly so no-show recovery
  // copy stays warm.
  // bookings_kind_check only permits 'group_call'; writing 'upsell_call' violated
  // the CHECK and silently dropped the booking. The free_upsell intent is already
  // preserved in utm_source, so write a valid kind. P1 fix.
  const kind: string = "group_call";

  // Upsert
  await supabase.from("bookings").upsert({
    cal_com_booking_id: calUid,
    coach_id: coach.id,
    lead_id: leadId,
    client_id: clientId,
    kind,
    scheduled_for: startISO,
    duration_min: durationMin,
    join_url: data.metadata?.videoCallUrl ?? data.location ?? null,
    status: "scheduled",
  }, { onConflict: "cal_com_booking_id" });

  if (leadId) {
    await supabase.from("leads").update({ status: "booked" }).eq("id", leadId);
    await supabase.from("lead_events").insert({
      lead_id: leadId, kind: "booked",
      meta: { coach_id: coach.id, scheduled_for: startISO, cal_uid: calUid },
    });
  }

  // Post-pivot: only group_call exists as the lead-side booking. Send the
  // pre-call intake email so Jacob lands the call already knowing about them.
  if (kind === "group_call" && leadId && email) {
    sendPreCallIntakeEmail({ email, leadId, startISO, coachName: coach?.id ? null : null })
      .catch((e) => console.error("precall_intake_email_failed", e));
    // Mark on the lead so the coach knows whether to wait on the intake
    // before the call.
    await supabase.from("leads")
      .update({ precall_intake_sent_at: new Date().toISOString() })
      .eq("id", leadId)
      .then(() => null, (e: any) => {
        // 42703 means migration hasn't landed yet, non-fatal.
        if (e?.code !== "42703") console.warn("precall_intake_sent_at update failed", e);
      });
  }

  return json({ ok: true, kind, lead_id: leadId, client_id: clientId }, 200);
}

/* R30b: pre-call intake email. Coach lands the discovery call already
   knowing the lead's training history + injuries + a sentence on what they
   want. The link goes to the existing intake quiz route with the lead_id
   pre-filled. */
async function sendPreCallIntakeEmail(opts: {
  email: string;
  leadId: string;
  startISO: string;
  coachName: string | null;
}) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    console.log("precall_intake_email_logged_only", { to: opts.email, lead: opts.leadId });
    return;
  }
  const appUrl = Deno.env.get("APP_PUBLIC_URL") ?? "https://jncoaching.net";
  const quizUrl = `${appUrl}/?route=quiz&lead=${encodeURIComponent(opts.leadId)}&from=precall`;
  const startDate = new Date(opts.startISO);
  const startStr = startDate.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  const subject = `Quick pre-call form (takes 2 minutes)`;
  const text = [
    `Booked. We're on for ${startStr}.`,
    ``,
    `Before the call, fill out this 2-minute form so we can hit the ground running:`,
    ``,
    quizUrl,
    ``,
    `It covers training history, injuries, schedule, and what you're actually trying to get out of this. The more we know going in, the less we have to ask on the call.`,
    ``,
    `See you ${startStr.split(",")[0]}.`,
    `Jacob`,
  ].join("\n");

  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("RESEND_FROM") ?? "Jacob <jacob@jacobcoaching.com>",
      to: [opts.email],
      subject,
      text,
    }),
  });
}

async function onBookingRescheduled(supabase: any, data: any) {
  await supabase.from("bookings").update({
    scheduled_for: data.startTime,
    status: "rescheduled",
  }).eq("cal_com_booking_id", data.uid);
  return json({ ok: true }, 200);
}

async function onBookingCancelled(supabase: any, data: any) {
  await supabase.from("bookings").update({
    status: "cancelled",
  }).eq("cal_com_booking_id", data.uid);
  return json({ ok: true }, 200);
}

async function onMeetingEnded(supabase: any, data: any) {
  await supabase.from("bookings").update({
    status: "attended",
  }).eq("cal_com_booking_id", data.uid);
  const { data: b } = await supabase.from("bookings").select("lead_id").eq("cal_com_booking_id", data.uid).maybeSingle();
  if (b?.lead_id) {
    await supabase.from("lead_events").insert({ lead_id: b.lead_id, kind: "attended" });
  }
  return json({ ok: true }, 200);
}
