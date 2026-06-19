// Coach email notifications. Push-style email so coaches hear about client
// activity without living in the app. Resend-backed; while RESEND_API_KEY
// is unset every call is logged-only (same pattern as welcome-email), so
// the wiring ships now and goes live the moment the key lands.
//
// Fire-and-forget by design: callers should NOT await failures into their
// own response paths.

// deno-lint-ignore-file no-explicit-any

import { allowsChannel } from "./notify_prefs.js";

export async function sendCoachEmail(
  supabase: any,
  coachId: string | null,
  subject: string,
  text: string,
  // Optional category (see notify_prefs) so a coach can mute this type / email.
  category?: string | null,
): Promise<void> {
  try {
    // Resolve recipient(s): a specific coach, or every active coach when
    // coachId is null (cohort-wide events like the Sunday flag digest).
    let q = supabase.from("coaches").select("id, name, email, from_email").eq("active", true);
    if (coachId) q = q.eq("id", coachId);
    const { data: coaches } = await q;
    const recipients = (coaches ?? []).filter((c: any) => c.email && String(c.email).includes("@"));
    if (recipients.length === 0) {
      console.log("coach_email.no_recipient", { coachId, subject });
      return;
    }

    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) {
      console.log("coach_email.logged_only", { to: recipients.map((c: any) => c.email), subject });
      return;
    }

    const fallbackFrom = Deno.env.get("RESEND_FROM") ?? "Coach Lab <coaches@coachlab.app>";
    for (const c of recipients) {
      // Respect this coach's email + per-category preferences.
      if (!(await allowsChannel(supabase, "coach", c.id, "email", category))) {
        console.log("coach_email.muted", { coach: c.id, category });
        continue;
      }
      // Each coach's mail goes out under THEIR own sender so a licensee's
      // clients never see another coach's brand. Falls back to the env
      // default only when the coach has no from_email configured.
      const from = (typeof c.from_email === "string" && c.from_email.includes("@"))
        ? c.from_email
        : fallbackFrom;
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [c.email], subject, text }),
      });
      if (!r.ok) {
        console.warn("coach_email.resend_failed", r.status, c.email, subject);
      }
    }
  } catch (e) {
    console.warn("coach_email.threw", String((e as any)?.message ?? e).slice(0, 200));
  }
}
