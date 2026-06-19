// Web-push fan-out to one recipient (client OR coach), mirroring the
// automation-runner pattern: every live subscription gets the payload,
// 404/410 marks the subscription dead, missing VAPID config degrades to
// a log line. Fire-and-forget from callers.

// deno-lint-ignore-file no-explicit-any

import { sendWebPush } from "./webpush.js";
import { allowsChannel } from "./notify_prefs.js";

export async function pushToRecipient(
  supabase: any,
  recipient: { client_id?: string; coach_id?: string },
  payload: { title: string; body: string; url?: string; tag?: string },
  // Optional category (see notify_prefs CATEGORIES) so per-type mute applies.
  category?: string | null,
): Promise<void> {
  try {
    // Respect the recipient's push + per-category preferences.
    const ownerType = recipient.client_id ? "client" : recipient.coach_id ? "coach" : null;
    const ownerId = recipient.client_id ?? recipient.coach_id ?? null;
    if (!ownerType || !ownerId) return;
    if (!(await allowsChannel(supabase, ownerType, ownerId, "push", category))) {
      console.log("push_notify.muted", { ownerType, category });
      return;
    }

    const publicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
    const privateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
    const subject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:coaches@jacobandnuno.com";
    if (!publicKey || !privateKey) {
      console.log("push_notify.skipped_no_vapid", payload.title);
      return;
    }
    let q = supabase.from("push_subscriptions").select("id, endpoint, p256dh, auth").is("failed_at", null);
    if (recipient.client_id) q = q.eq("client_id", recipient.client_id);
    else if (recipient.coach_id) q = q.eq("coach_id", recipient.coach_id);
    else return;
    const { data: subs } = await q;
    if (!subs || subs.length === 0) return;

    const body = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url ?? "/",
      tag: payload.tag ?? "dm",
    });
    for (const sub of subs) {
      try {
        const res = await sendWebPush({
          subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload: body,
          vapid: { publicKey, privateKey, subject },
          ttl: 86400,
        });
        if (res.ok) {
          await supabase.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", sub.id);
        } else if (res.status === 404 || res.status === 410) {
          await supabase.from("push_subscriptions").update({ failed_at: new Date().toISOString(), failure_reason: `gone_${res.status}` }).eq("id", sub.id);
        }
      } catch (e) {
        console.warn("push_notify.send_threw", sub.id, String(e).slice(0, 120));
      }
    }
  } catch (e) {
    console.warn("push_notify.threw", String(e).slice(0, 160));
  }
}
