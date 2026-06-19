// Edge function: automation-runner
//
// Cron, runs every minute. Processes pending automation_runs that are due,
// resolves the template, and dispatches via the right channel.
//
// Channels:
//   - email   → Resend (RESEND_API_KEY); falls back to logged-only.
//   - sms     → Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM); falls back to logged-only.
//   - dm      → inserts into messages table (from coach → client).
//   - push    → inserts into notifications table.
//
// Templates live in this file. Each has {first_name}, etc. substitution.
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { sendWebPush, setVapidPublicKey } from "../_shared/webpush.js";
import { logEvent } from "../_shared/events.js";

const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:hello@coachlab.app";

// Outbound mail goes out under the recipient's coach own sender so a licensee's
// clients never see another coach's domain. Falls back to env, then neutral.
function emailSender(coach: any): string {
  const fe = coach?.from_email;
  if (typeof fe === "string" && fe.includes("@")) return fe;
  return Deno.env.get("RESEND_FROM") ?? `${coach?.name ?? "Coach Lab"} <hello@coachlab.app>`;
}
if (VAPID_PUBLIC_KEY) setVapidPublicKey(VAPID_PUBLIC_KEY);

const MAX_BATCH = 100;
const STALE_HOURS = 24;     // pending runs older than this get auto-cancelled

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - STALE_HOURS * 3600_000).toISOString();

  // Auto-cancel stale runs
  await supabase.from("automation_runs")
    .update({ status: "cancelled", error: "stale_past_window" })
    .lt("scheduled_for", staleCutoff)
    .eq("status", "pending");

  // R30z (audit P0 #5): atomic claim with stub-process status. Without this,
  // concurrent cron firings of this function (pg_cron + manual + retry on
  // 5xx) all pull the same pending rows and the run runs N times, double-
  // firing every drip and double-onboarding paying clients. Now: first pull
  // pending IDs, flip them to "processing" in one statement, then fetch
  // only those rows. PostgREST doesn't expose FOR UPDATE SKIP LOCKED via
  // the supabase-js client, but the status flip is the same idempotency:
  // a concurrent runner won't see them as pending.
  // Two-step claim. A single PostgREST UPDATE with .order().limit() does NOT
  // reliably apply the limit and was matching 0 rows, which silently froze the
  // entire queue (no welcome emails, drips, or nudges ever sent). SELECT the
  // due ids (order+limit works on select), then flip exactly those to
  // processing. The .eq("status","pending") on the update keeps it idempotent
  // enough against the once-a-minute cron.
  const { data: pendIds } = await supabase
    .from("automation_runs")
    .select("id")
    .eq("status", "pending")
    .lte("scheduled_for", now.toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(MAX_BATCH);
  const dueIds = (pendIds ?? []).map((r: any) => r.id);
  if (dueIds.length > 0) {
    await supabase
      .from("automation_runs")
      .update({ status: "processing", started_at: now.toISOString() })
      .in("id", dueIds)
      .eq("status", "pending");
  }

  const { data: due } = dueIds.length === 0 ? { data: [] } : await supabase
    .from("automation_runs")
    .select(`
      id, automation_id, lead_id, client_id, step_index, channel, meta, scheduled_for,
      automation:automations(slug, steps, is_active),
      lead:leads(id, email, phone, name),
      client:clients(id, email, phone, name, preferred_name, coach_id, assigned_coach_id, tier)
    `)
    .in("id", dueIds)
    .order("scheduled_for", { ascending: true });

  let sent = 0, skipped = 0, failed = 0;

  for (const run of (due ?? [])) {
    try {
      // Skip if automation has been deactivated
      if (!run.automation?.is_active) {
        await supabase.from("automation_runs").update({ status: "skipped", error: "automation_inactive" }).eq("id", run.id);
        skipped++;
        continue;
      }
      // Templates can be: (1) inline via meta.template_body, or (2) by slug.
      const inlineBody = run.meta?.template_body;
      const inlineSubject = run.meta?.template_subject;
      const tmpl = inlineBody
        ? { subject: inlineSubject, body: inlineBody }
        : TEMPLATES[run.meta?.template_slug];
      if (!tmpl) {
        await supabase.from("automation_runs").update({ status: "skipped", error: "template_not_found" }).eq("id", run.id);
        skipped++;
        continue;
      }

      // Resolve recipient
      const recipient = run.client ?? run.lead;
      if (!recipient) {
        await supabase.from("automation_runs").update({ status: "skipped", error: "no_recipient" }).eq("id", run.id);
        skipped++;
        continue;
      }

      // Resolve sender coach (Jacob and Nuno are equal coach partners; kept generic)
      let coachId: string | null = run.client?.assigned_coach_id ?? run.client?.coach_id ?? null;
      if (!coachId) {
        const { data: anyCoach } = await supabase.from("coaches").select("id").eq("active", true).limit(1).maybeSingle();
        coachId = anyCoach?.id ?? null;
      }
      const { data: coach } = coachId
        ? await supabase.from("coaches").select("id, name, handle, from_email, brand_name").eq("id", coachId).maybeSingle()
        : { data: null };
      // The signature clients read is the coach's brand (set brand_name on the
      // coaches row), falling back to their name. For the Jacob+Nuno joint
      // deployment both rows carry brand_name 'Jacob and Nuno'.
      const coachBrand = coach?.brand_name ?? coach?.name ?? "Jacob and Nuno";

      // Render template
      const ctx = {
        first_name: (recipient.preferred_name ?? recipient.name ?? "there").split(" ")[0],
        coach_name: coachBrand,
        platform: `${coachBrand} Coaching`,
        login_url: run.meta?.login_url ?? '',
      };
      const subject = render(tmpl.subject ?? "", ctx);
      const body = render(tmpl.body, ctx);

      // Dispatch
      const result = await dispatch(supabase, {
        channel: run.channel,
        recipient,
        coach,
        subject,
        body,
      });

      await supabase.from("automation_runs").update({
        status: result.ok ? "sent" : "failed",
        fired_at: now.toISOString(),
        error: result.error ?? null,
        meta: { ...(run.meta ?? {}), result: result.detail ?? null },
      }).eq("id", run.id);

      // Lead event for visibility
      if (run.lead_id && result.ok) {
        await supabase.from("lead_events").insert({
          lead_id: run.lead_id, kind: "contacted",
          meta: { channel: run.channel, template_slug: run.meta?.template_slug },
        });
      }

      await logEvent(supabase, "automation.fired", {
        lead_id: run.lead_id ?? null,
        client_id: run.client_id ?? null,
        coach_id: coach?.id ?? null,
        props: {
          automation_id: run.automation_id,
          step_index: run.step_index,
          channel: run.channel,
          template_slug: run.meta?.template_slug ?? null,
          ok: result.ok,
          error: result.error ?? null,
        },
      });

      result.ok ? sent++ : failed++;
    } catch (e) {
      console.error("automation_run_error", run.id, e);
      await supabase.from("automation_runs").update({ status: "failed", error: String(e), fired_at: now.toISOString() }).eq("id", run.id);
      failed++;
    }
  }

  return json({ processed: (due ?? []).length, sent, skipped, failed }, 200);
});

// ---------------------------------------------------------------------------
// Dispatch per channel
// ---------------------------------------------------------------------------
async function dispatch(
  supabase: any,
  { channel, recipient, coach, subject, body }: { channel: string; recipient: any; coach: any; subject: string; body: string },
): Promise<{ ok: boolean; error?: string; detail?: any }> {
  if (channel === "dm") {
    if (!recipient?.id || !coach?.id) return { ok: false, error: "no_client_or_coach_for_dm" };
    const { error } = await supabase.from("messages").insert({
      from_coach_id: coach.id,
      to_client_id: recipient.id,
      body,
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  }

  if (channel === "push") {
    // Always store an in-app notification row so the bell drawer shows it.
    if (recipient?.id) {
      const noteRow: any = { kind: "automation", title: subject || `From ${coach?.brand_name ?? coach?.name ?? "your coach"}`, body };
      // recipient is either a client or a lead; only clients have notifications rows
      if ((recipient as any).coach_id !== undefined || (recipient as any).tier !== undefined) {
        noteRow.client_id = recipient.id;
        await supabase.from("notifications").insert(noteRow);
      }
    }

    // Pull every push_subscription for this recipient and fan out a real web push.
    if (!VAPID_PRIVATE_KEY || !VAPID_PUBLIC_KEY) {
      console.log("push_skipped_no_vapid", { recipient_id: recipient?.id });
      return { ok: true, detail: { mode: "in_app_only_no_vapid" } };
    }

    const matchKey = (recipient as any).coach_id !== undefined ? "client_id" : "lead_id";
    const { data: subs } = await supabase
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq(matchKey, recipient.id)
      .is("failed_at", null);

    if (!subs || subs.length === 0) {
      return { ok: true, detail: { mode: "in_app_only_no_subs" } };
    }

    let sent = 0;
    let failed = 0;
    const payload = JSON.stringify({
      title: subject || (coach?.brand_name ?? coach?.name ?? "your coach"),
      body,
      url: "/",
      tag: "automation",
    });
    for (const sub of subs) {
      try {
        const res = await sendWebPush({
          subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          vapid: { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT },
          ttl: 86400,
        });
        if (res.ok) {
          sent++;
          await supabase.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", sub.id);
        } else if (res.status === 404 || res.status === 410) {
          // Gone, mark dead so we stop retrying
          await supabase.from("push_subscriptions").update({ failed_at: new Date().toISOString(), failure_reason: `gone_${res.status}` }).eq("id", sub.id);
          failed++;
        } else {
          console.warn("push_send_non_2xx", { id: sub.id, status: res.status, body: res.body?.slice(0, 200) });
          failed++;
        }
      } catch (e) {
        console.error("push_send_threw", { id: sub.id, error: String(e) });
        failed++;
      }
    }
    return { ok: sent > 0 || subs.length === 0, detail: { sent, failed, total: subs.length } };
  }

  if (channel === "email") {
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) {
      // Log-only mode, still succeeds so the flow doesn't stall
      console.log("email_logged_only", { to: recipient.email, subject, body });
      return { ok: true, detail: { mode: "logged_only" } };
    }
    if (!recipient.email) return { ok: false, error: "no_email" };
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: emailSender(coach),
        to: [recipient.email],
        subject: subject || `From ${coach?.name ?? "your coach"}`,
        text: body,
      }),
    });
    if (!r.ok) return { ok: false, error: `resend_${r.status}` };
    // Loop R4: first-time-seen flag for the PaymentReadinessCard auto-detect.
    // Coalesce-on-null so we only stamp the first successful send.
    await supabase.from("coaches")
      .update({ resend_first_seen_at: new Date().toISOString() })
      .is("resend_first_seen_at", null);
    return { ok: true, detail: await r.json().catch(() => null) };
  }

  if (channel === "sms") {
    // R30f: SMS is feature-flagged off for launch, we cut Twilio and the
    // primary comms layer is IG DM (via ManyChat) + email + push. Existing
    // automation rows seeded by old migrations still have channel="sms"
    // steps. Rather than rewrite migrations (already applied to prod), we
    // route any SMS step at runtime: if SMS is off, downgrade to email
    // (when we have one) and log a structured event so we can audit what
    // would-have-gone-out. Flip SMS_ENABLED back on and these steps fire
    // via Twilio again with no other change needed.
    const SMS_ENABLED = (Deno.env.get("SMS_ENABLED") ?? "false").toLowerCase() === "true";

    if (!SMS_ENABLED) {
      console.log("sms_downgraded_to_email", {
        to_phone: recipient.phone, to_email: recipient.email, body_preview: (body ?? "").slice(0, 120),
      });
      if (recipient.email) {
        // Recurse via email branch with the same body. Subject reuses the
        // first 60 chars of the body as a sensible default since SMS steps
        // don't carry a subject.
        const apiKey = Deno.env.get("RESEND_API_KEY");
        if (!apiKey) return { ok: true, detail: { mode: "logged_only_no_resend" } };
        const subject = (body ?? "").split("\n")[0].slice(0, 60) || "Quick note from your coaches";
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: emailSender(coach),
            to: [recipient.email],
            subject,
            text: body,
          }),
        });
        if (!r.ok) return { ok: false, error: `resend_downgrade_${r.status}` };
        return { ok: true, detail: { mode: "sms_downgraded_to_email" } };
      }
      // No email either, log and consider the step "delivered" so the flow
      // doesn't stall. The Stale Follow-up coach card will surface this lead
      // for manual IG outreach.
      return { ok: true, detail: { mode: "sms_disabled_no_fallback_channel" } };
    }

    const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const token = Deno.env.get("TWILIO_AUTH_TOKEN");
    const from = Deno.env.get("TWILIO_FROM");
    if (!sid || !token || !from) {
      console.log("sms_logged_only", { to: recipient.phone, body });
      return { ok: true, detail: { mode: "logged_only" } };
    }
    if (!recipient.phone) return { ok: false, error: "no_phone" };
    const auth = btoa(`${sid}:${token}`);
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { "Authorization": `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: from, To: recipient.phone, Body: body }).toString(),
    });
    if (!r.ok) return { ok: false, error: `twilio_${r.status}` };
    return { ok: true, detail: await r.json().catch(() => null) };
  }

  return { ok: false, error: "unknown_channel" };
}

// ---------------------------------------------------------------------------
// Templates. Coach-voice copy.
// NO AI mention. NO em dashes. NO public prices.
// ---------------------------------------------------------------------------
const TEMPLATES: Record<string, { subject?: string; body: string }> = {
  // -----------------------------------------------------------------------
  // NEW LEAD NURTURE (7 touches, 3-7-7 cadence, see SALES_PLAYBOOK Part 4)
  // -----------------------------------------------------------------------
  lead_welcome: {
    subject: "Hey {first_name}, {coach_name} here",
    body: `Hey {first_name},

Quick note. Saw you came through, appreciate it.

How we work, short version:
1. Programming and nutrition built around what you log
2. Weekly call to keep it moving
3. Direct line to us anytime

If you want to talk through whether we're a fit, hit reply and we'll get you set up.

Talk soon,
{coach_name}`,
  },
  lead_day2_story: {
    subject: "How clients actually use this",
    body: `{first_name},

Quick story. Most people who come to us have been doing this on and off for years. They train hard for six weeks, life gets in the way, they start over the next time.

Our job is to look at what you log, how you feel, what got in the way, and adjust the next week. That's the whole game. Not motivation, not magic. Just adjustment.

If that sounds like what you need, hit reply and we'll get you set up.

{coach_name}`,
  },
  lead_day3_social_proof: {
    subject: "8 weeks from now",
    body: `{first_name},

A client who started this spring just sent us a video of his first set of 10 pullups in five years. He couldn't do one when he started.

That's the difference between random training and adaptive programming. We saw he was stuck three weeks in, changed the volume, and the rest took care of itself.

Whatever's been holding you back, there's a version of this for you. Hit reply and we'll get you set up.

{coach_name}`,
  },
  lead_day5_objections: {
    subject: "Things people worry about",
    body: `{first_name},

Most common worries we hear:

"I've started and stopped a hundred times."
That's exactly what we build for. The weekly check-in plus adjustment is the part that fixes the start-stop pattern.

"I don't have a full gym."
Tell us what you have. We program around it.

"What if I can't keep up?"
The group is built to meet you where you are. We figure out what fits before we start anything.

Hit reply this week and we'll get you set up.

{coach_name}`,
  },
  lead_day7_sms: {
    body: `{first_name}? Quick one. Sent you a couple notes this week. Easier if we just text? We're around if you want to talk it through. {coach_name}`,
  },
  lead_day10_deadline: {
    subject: "Quick thought",
    body: `Hey {first_name},

Been about 10 days since you came through. No pressure either way, just wanted to say one thing.

The cost of another year exactly like this one is usually higher than the cost of trying something new. Most of our best clients started after exactly the kind of pause you're in right now.

If you want to talk it through, hit reply.

If now's not the right moment, just say so and we'll stop nudging.

{coach_name}`,
  },
  lead_day14_breakup: {
    subject: "Closing your file",
    body: `{first_name},

Last note. We're going to close your file on our end since we haven't heard back. Nothing personal, we just don't like clogging inboxes.

Door's open whenever you're ready. Reach out anytime.

{coach_name}`,
  },

  // -----------------------------------------------------------------------
  // REENGAGEMENT: QUALIFIER ABANDONED (3 touches)
  // -----------------------------------------------------------------------
  qualifier_abandoned: {
    subject: "Hey {first_name}, ready to pick up where we left off?",
    body: `{first_name},

Saw you started the intake but didn't wrap it up. No worries, totally happens.

If you want to finish or just talk it through with us instead, hit reply. Otherwise we'll be here whenever you're ready.

{coach_name}`,
  },
  qualifier_abandoned_sms: {
    body: `{first_name}? Did our last note come through? Wanted to make sure it wasn't stuck in spam. Easier to just chat by text? {coach_name}`,
  },
  qualifier_abandoned_breakup: {
    subject: "Closing your file",
    body: `{first_name},

Going to close your file since we haven't heard back. Door's open whenever you want to pick this back up.

{coach_name}`,
  },

  // -----------------------------------------------------------------------
  // REENGAGEMENT: QUALIFIED BUT NEVER BOOKED (3 touches)
  // -----------------------------------------------------------------------
  qualified_no_book: {
    subject: "Ready to get started?",
    body: `Hey {first_name},

We had you set to get going but never wrapped it up. Hit reply if you want us to walk you through the last step.

If now's not the right moment, just say so and we'll stop nudging.

{coach_name}`,
  },
  qualified_no_book_sms: {
    body: `{first_name}, still good to get started? Hit reply and we'll wrap it up. {coach_name}`,
  },
  qualified_no_book_breakup: {
    subject: "Should we close your file?",
    body: `{first_name},

We've reached out a few times to wrap things up. If the timing's just off, that's totally fine, but we'll close your file on our end so we're not clogging your inbox.

Hit reply if you want to keep it open. Otherwise we'll be here whenever.

{coach_name}`,
  },

  // -----------------------------------------------------------------------
  // WIN-BACK: CLOSED LOST (30/60/90 day, single touches)
  // -----------------------------------------------------------------------
  winback_day30: {
    subject: "{first_name}?",
    body: `Hey {first_name},

Has anything changed in the last month? Sometimes the timing shifts and it's worth checking in.

If you're in a different spot now, hit reply this week. Otherwise no pressure, we're just keeping the door open.

{coach_name}`,
  },
  winback_day60: {
    subject: "Quick thought",
    body: `{first_name},

Not pitching anything. Just sharing something that came up with a client this week.

The two things that derail most people are not having a plan that adapts, and not having coaches who are honest with them when things slip. Once those are in place, the rest takes care of itself.

If you want to talk shop, we're here.

{coach_name}`,
  },
  winback_day90: {
    subject: "Last note for the year",
    body: `{first_name},

Three months since we last connected. We're going to stop reaching out at this point so you're not getting random emails.

If your situation changes, you know where to find us. Door's open.

{coach_name}`,
  },
  // Self-serve close: they want Group Training, no call
  // R30j: Stripe Checkout Session creator is deferred until first close.
  // Until then, replace the {checkout_url} placeholder with an IG-DM nudge
  // so the lead doesn't get an email with a literal "{checkout_url}" string.
  // Once the create-checkout-session edge function ships, restore the URL.
  self_serve_group: {
    subject: "You're in. Last step is on us.",
    body: `{first_name},

Sweet, you said yes. One last step on our side. We'll send you the payment and onboarding link via DM today.

DM {coach_name} on Instagram and just say "I'm a yes". We'll get you fully set up from there.

Once you're in:
1. Finish the intake quiz so we can build your first program
2. A weekly Group Training call with live Q&A (we'll post the schedule in the app)
3. DM us anytime

Talk soon,
{coach_name}`,
  },
  no_show_immediate: {
    body: `Hey {first_name}, looks like we missed each other. No stress. Hit reply and we'll get you back on track. {coach_name}`,
  },
  no_show_day2: {
    subject: "Still good to talk?",
    body: `{first_name}, life happens. If you still want to chat, hit reply. If you're moving on, just let us know. {coach_name}`,
  },
  no_show_final: {
    subject: "Closing this out",
    body: `{first_name}, we'll stop nudging. If the timing's not right that's totally fine. Door's open whenever. {coach_name}`,
  },
  group_welcome: {
    subject: "You're in. Here's what happens next.",
    body: `Hey {first_name}, thanks for joining Group Training.

Open your app: {login_url}

First time you open it, add it to your home screen so it's one tap away (you'll see exactly how on the screen). Then:

1. Finish the intake quiz inside the app. We need it BEFORE we build your first program.
2. We'll write your first 4 weeks of training and nutrition within 24 hours.
3. A weekly Group Training call with live Q&A. We'll post the schedule in the app.

Everything happens inside the app, from your program to the group chat. See you in there.

{coach_name}`,
  },
  group_intake_nudge: {
    body: `Hey {first_name}, finish the intake when you get a sec so we can drop your first program. Takes about 5 min. {coach_name}`,
  },
  group_first_program_intro: {
    subject: "Your program is live",
    body: `Hey {first_name}, we built your first 4 weeks of Group Training based on your intake.

Open your app: {login_url}

Trust the process. Log every set. We'll adjust week 2 based on how it went.

{coach_name}`,
  },
  group_first_call_invite: {
    body: `Your first weekly Group Training call is coming up, we'll post the time in the app. We'll cover wins, struggles, and questions. Drop yours in the group chat anytime. {coach_name}`,
  },
  group_first_week_recap: {
    subject: "First week done, next week is live",
    body: `Hey {first_name},

End of your first week of Group Training. Your next week is already live in the app, built off your logs from this week.

Open the app and start week 2 whenever you're ready. If you want to flag anything, submit a weekly review (3 questions, 2 minutes) and we'll factor it in.

{coach_name}`,
  },
  // one_on_one_* recipes removed post-pivot, dead. Group Training only.
  // R7 auto-apply: program + macro updates now drop straight into the app,
  // no coach approval gate. These templates fire when the new week is live.
  program_update_live: {
    subject: "Your next week is live",
    body: `Your next week of Group Training is live. Open the app to see it. {coach_name}`,
  },
  macro_update_live: {
    subject: "Your macros are live",
    body: `Your macros for this week are live. Open the nutrition tab to see them. {coach_name}`,
  },
  // Reminder copy is intentionally GENERAL and never time-specific, so the
  // notification is never wrong (firing at 10am claiming "you missed today" was
  // both accusatory and false). Encouraging nudge to log, valid any time of day.
  missed_day_nudge: {
    body: `How's training going today? Log your work in the app when you get a sec, two minutes and it all counts. {coach_name}`,
  },
  missed_day_poke: {
    body: `Checking in. Open the app and log today's session whenever you wrap up, we love seeing the work. {coach_name}`,
  },
  weekly_recap: {
    subject: "Your week, your next week is live",
    body: `Hey {first_name},

Quick recap of your week of Group Training, then the good news: your next week is already live in the app.

Open the app to start week 2. If you want to flag anything that came up, drop a weekly review (3 questions) and we'll factor it in.

{coach_name}`,
  },
  sunday_recap: {
    subject: "Your week, your next week is live",
    body: `Hey {first_name},

Quick recap of your week of Group Training. Your new week is already live in the app, built off your logs from this week.

Open the app to start week 2 whenever you're ready.

{coach_name}`,
  },
  hydration_nudge: {
    body: `Halfway through the day, {first_name}. Water check. Aim for {water_target_oz}oz by bedtime.`,
  },
};

function render(template: string, ctx: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    const v = ctx[key];
    return v === undefined || v === null ? '' : String(v);
  });
}
