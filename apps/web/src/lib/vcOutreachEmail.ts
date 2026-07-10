/** Keep in sync with apps/api/app/services/vc_outreach.py (TEMPLATE_VERSION). */
export const VC_OUTREACH_TEMPLATE_VERSION = 18;
export const VC_OUTREACH_SITE_URL = "https://fitfo.app";

export const ARJUN_SENDER = "Arjun <arjun@fitfo.app>";
export const NIRVAAN_SENDER = "Nirv <nirv@fitfo.app>";
export const VC_OUTREACH_SENDERS = [ARJUN_SENDER, NIRVAAN_SENDER] as const;
export const VC_OUTREACH_LOGO_URL =
  "https://www.fitfo.app/assets/Fitfo-VectorTrace-1024.png";

export interface OutreachMetrics {
  arr_usd: number;
  accounts: number;
  weeks_live: number;
  reply_to: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function senderVoice(fromEmail?: string): { signoff: string } {
  if ((fromEmail || "").includes("nirv@fitfo.app")) {
    return { signoff: "Nirv" };
  }
  return { signoff: "Arjun" };
}

export function buildOutreachSubject(_metrics: OutreachMetrics, firstName = ""): string {
  const base = "FitFo update: $500K committed, $1.5M left in our $2M pre-seed";
  const name = firstName.trim();
  return name ? `${base} - ${name}` : base;
}

export function buildOutreachEmailHtml(
  _metrics: OutreachMetrics,
  firstName = "Alex",
  _fundName = "Accel",
  fromEmail = ARJUN_SENDER,
): string {
  const name = escapeHtml(firstName.trim() || "there");
  const { signoff } = senderVoice(fromEmail);

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111111;">
  <div style="max-width:560px;margin:0 auto;font-size:16px;line-height:1.6;">
    <p style="margin:0 0 28px;text-align:center;">
      <a href="${VC_OUTREACH_SITE_URL}" style="display:inline-block;text-decoration:none;border:0;">
        <img src="${VC_OUTREACH_LOGO_URL}" width="72" alt="fitfo.app"
             style="display:block;margin:0 auto;border:0;outline:none;height:auto;width:72px;" />
      </a>
    </p>
    <p style="margin:0 0 16px;">Hey ${name},</p>
    <p style="margin:0 0 16px;">
      Quick update on FitFo. We just received a <strong>$500K commitment</strong> from a
      strategic operator/investor with deep consumer brand experience.
    </p>
    <p style="margin:0 0 16px;">
      We are now raising a <strong>$2M pre-seed</strong> and have
      <strong>$1.5M remaining</strong>. The plan is to close quickly so we can stay focused
      on scaling creator-led coaching, improving the AI workout/programming layer, and
      expanding our creator pipeline.
    </p>
    <p style="margin:0 0 8px;">Current traction:</p>
    <ul style="margin:0 0 16px;padding-left:22px;">
      <li style="margin:0 0 6px;"><strong>$100K+ ARR</strong> in ~6 weeks</li>
      <li style="margin:0 0 6px;"><strong>20K+ users</strong></li>
      <li style="margin:0 0 6px;"><strong>$0 CAC</strong> to date</li>
      <li style="margin:0 0 6px;">Creator-led launches are already converting audiences into paid coaching/programs</li>
      <li style="margin:0;">Early creator roster has <strong>2M+ combined reach</strong></li>
    </ul>
    <p style="margin:0 0 20px;">
      Would love to get you the updated deck and see if it makes sense to talk this week.
    </p>
    <p style="margin:0 0 4px;">Best,</p>
    <p style="margin:0;">${escapeHtml(signoff)}</p>
    <p style="margin:16px 0 0;font-size:14px;color:#666666;">
      <a href="${VC_OUTREACH_SITE_URL}" style="color:#ff6f22;text-decoration:none;">fitfo.app</a>
    </p>
  </div>
</body>
</html>`;
}

export function buildOutreachPreview(metrics: OutreachMetrics, fromEmail = ARJUN_SENDER) {
  return {
    subject: buildOutreachSubject(metrics, "Alex"),
    html: buildOutreachEmailHtml(metrics, "Alex", "Accel", fromEmail),
  };
}
