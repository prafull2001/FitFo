// Edge function: notify-daily
//
// Fires the morning + evening check-in prompts for every active client whose
// local clock just reached the prompt time. Runs every 30 minutes (lighter
// granularity than per-minute and accurate enough for human attention).
//
// Two prompts per client per day:
//   - Morning (default 07:00 local): "Today's plan: [workout]. Log when done."
//   - Evening reminder (default 20:00 local): only if no check-in yet today.
//
// Schedule with Supabase cron OR external scheduler:
//   */30 * * * *  curl -X POST <FN_URL>
//
// SECRETS REQUIRED:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   PUSH_PROVIDER_KEY       , optional; e.g. OneSignal/Expo/Firebase
//   EMAIL_PROVIDER_KEY      , optional; Resend/Postmark/SendGrid
//
// CHANNEL CHOICE:
//   The skill captures channel preference in client_consents
//   (check_in_channel). Default = push + email. If a client opted SMS-only at
//   intake, push the SMS path via Twilio. We do NOT default to SMS, TCPA in
//   the US requires explicit opt-in.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCronAuth } from "../_shared/security.js";
import { pushToRecipient } from "../_shared/push_notify.js";
import { cronOk, cronFail } from "../_shared/cronlog.js";

const MORNING_HOUR = 7;     // 07:00 client local
const EVENING_HOUR = 20;    // 20:00 client local
const GRANULARITY_MIN = 30; // cron interval

// Deep link the in-app bell + push to the logging surface. '/workouts' is the
// same link_path other client notifications already use, so it routes correctly.
const CHECKIN_LINK_PATH = "/workouts";

interface ClientForNotify {
  id: string;
  email: string;
  preferred_name: string | null;
  timezone: string;
}

Deno.serve(async (req) => {
  const authError = requireCronAuth(req);
  if (authError) return authError;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
  // Pull all active clients in an active cycle.
  const { data: rows, error } = await supabase
    .from("clients")
    .select(`
      id, email, preferred_name, timezone,
      client_cycles!inner ( id, start_date, end_date )
    `)
    .eq("status", "active")
    .lte("client_cycles.start_date", new Date().toISOString().slice(0, 10))
    .gte("client_cycles.end_date", new Date().toISOString().slice(0, 10));

  if (error) {
    await cronFail(supabase, "notify-daily", error);
    return json({ error: error.message }, 500);
  }

  const now = new Date();
  const results: any[] = [];
  const recipients = new Set<string>();
  let delivered = 0;

  for (const row of (rows ?? []) as any[]) {
    const client: ClientForNotify = row;
    const cycle = row.client_cycles?.[0];
    if (!cycle) continue;

    const local = localHour(now, client.timezone);
    if (!shouldFire(local.hour, local.minute)) continue;

    const wantMorning = inWindow(local.hour, local.minute, MORNING_HOUR);
    const wantEvening = inWindow(local.hour, local.minute, EVENING_HOUR);

    if (!wantMorning && !wantEvening) continue;

    // Skip evening if a check-in already exists today (client local date)
    if (wantEvening) {
      const localDate = localDateISO(now, client.timezone);
      const { count } = await supabase
        .from("daily_checkins")
        .select("id", { count: "exact", head: true })
        .eq("client_id", client.id)
        .eq("date", localDate);
      if ((count ?? 0) > 0) {
        results.push({ client_id: client.id, kind: "evening", status: "skipped_already_checked_in" });
        continue;
      }
    }

    // Resolve preferred channel from latest client_consents row.
    const { data: consentRow } = await supabase
      .from("client_consents")
      .select("value")
      .eq("client_id", client.id)
      .eq("consent_type", "check_in_channel")
      .order("consented_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const channels = parseChannels(consentRow?.value); // default ['push', 'email']

    const dayNumber = daysSince(cycle.start_date) + 1;
    const kind = wantMorning ? "daily_checkin_morning" : "daily_checkin_evening";
    const message = wantMorning
      ? morningMessage(client, dayNumber)
      : eveningMessage(client, dayNumber);

    for (const ch of channels) {
      try {
        const r = await dispatch(supabase, ch, client, kind, message);
        results.push({ client_id: client.id, kind, channel: ch, ...r });
        if (r.status === "sent") {
          delivered++;
          recipients.add(client.id);
        }
      } catch (err: any) {
        results.push({ client_id: client.id, kind, channel: ch, status: "error", error: err.message });
      }
    }
  }

  await cronOk(supabase, "notify-daily", { recipients: recipients.size, delivered });
  return json({ fired: results.length, delivered, recipients: recipients.size, results }, 200);
  } catch (e: any) {
    await cronFail(supabase, "notify-daily", e);
    return json({ error: String(e?.message ?? e) }, 500);
  }
});

// --- Time helpers ----------------------------------------------------------

function localHour(now: Date, tz: string): { hour: number; minute: number } {
  // Intl gives us the wall-clock hour:minute in the client's timezone.
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour: "numeric", minute: "numeric", hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const hour = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  return { hour: hour === 24 ? 0 : hour, minute };
}

function localDateISO(now: Date, tz: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  });
  return fmt.format(now); // YYYY-MM-DD
}

function shouldFire(hour: number, minute: number): boolean {
  return inWindow(hour, minute, MORNING_HOUR) || inWindow(hour, minute, EVENING_HOUR);
}

function inWindow(hour: number, minute: number, targetHour: number): boolean {
  // Fire if we're within [target:00, target:GRANULARITY) of target hour.
  return hour === targetHour && minute < GRANULARITY_MIN;
}

function daysSince(startDateISO: string): number {
  const start = new Date(startDateISO + "T00:00:00Z");
  const now = new Date();
  return Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
}

// --- Channel dispatch ------------------------------------------------------

type Channel = "push" | "email" | "sms";

function parseChannels(value: string | undefined | null): Channel[] {
  if (!value) return ["push", "email"];
  if (value.toLowerCase().includes("sms-only")) return ["sms"];
  if (value.toLowerCase().includes("email-only")) return ["email"];
  if (value.toLowerCase().includes("push-only")) return ["push"];
  return ["push", "email"];
}

async function dispatch(
  supabase: any,
  channel: Channel,
  client: ClientForNotify,
  kind: string,
  msg: { title: string; body: string },
): Promise<{ status: string; detail?: any }> {
  switch (channel) {
    case "push": {
      // Real delivery, mirrors automation-runner / voice-note-send:
      //   1. Insert an in-app notifications row so the bell drawer always shows
      //      the check-in, even when push is unavailable.
      //   2. Fan out web push to every live push_subscription for this client
      //      via the shared pushToRecipient helper (handles VAPID-missing
      //      degradation, per-category mute, and 404/410 dead-sub marking).
      // The in-app row alone is a real delivery, so 'sent' is honest here even
      // if VAPID is unset and the push fan-out is skipped.
      await supabase.from("notifications").insert({
        client_id: client.id,
        kind,
        title: msg.title,
        body: msg.body,
        link_path: CHECKIN_LINK_PATH,
      });

      // 'reminders' is the client notify-prefs category for check-in nudges, so
      // a client who muted reminders won't get the push (bell row still shows).
      await pushToRecipient(
        supabase,
        { client_id: client.id },
        { title: msg.title, body: msg.body, url: CHECKIN_LINK_PATH, tag: kind },
        "reminders",
      );
      return { status: "sent", detail: { in_app: true } };
    }
    case "email":
      // No client-facing email rail is wired into this function. coach_email.ts
      // is coach-only and there is no client email sender to reuse here. Do not
      // claim a send that did not happen.
      console.log(`[email skipped, no client email rail → ${client.email}] ${msg.title}: ${msg.body}`);
      return { status: "skipped_no_email_rail" };
    case "sms":
      // No Twilio rail is wired into this function (SMS is feature-flagged off
      // for launch app-wide). Report honestly instead of faking a send.
      console.log(`[sms skipped, no sms rail → ${client.id}] ${msg.body}`);
      return { status: "skipped_no_sms_rail" };
  }
}

// --- Message copy (per content-coach voice rules) -------------------------

function morningMessage(c: ClientForNotify, _day: number) {
  const name = c.preferred_name ?? "there";
  return {
    title: `Morning check-in`,
    body: `Good morning ${name}. Log your morning check-in: sleep, energy, how you feel. Takes a minute.`,
  };
}

function eveningMessage(c: ClientForNotify, _day: number) {
  const name = c.preferred_name ?? "there";
  return {
    title: `Nightly check-in`,
    body: `How'd today go, ${name}? Log your nightly check-in before bed, 90 seconds.`,
  };
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
  });
}
