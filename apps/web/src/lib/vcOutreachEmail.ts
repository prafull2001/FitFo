/** Keep in sync with apps/api/app/services/vc_outreach.py (TEMPLATE_VERSION). */
export const VC_OUTREACH_TEMPLATE_VERSION = 13;
export const VC_OUTREACH_SITE_URL = "https://fitfo.app";

export const VC_OUTREACH_FROM_EMAIL = "Arjun Kulkarni <arjun@fitfo.app>";
export const VC_OUTREACH_CC = "nirv@fitfo.app";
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

export function formatUsd(amount: number): string {
  if (amount >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(1)}M`;
  }
  if (amount >= 1_000) {
    const rounded = amount / 1_000;
    const label =
      rounded === Math.trunc(rounded)
        ? `$${Math.trunc(rounded)}K`
        : `$${Math.round(rounded)}K`;
    return label.replace(".0K", "K");
  }
  return `$${amount.toLocaleString("en-US")}`;
}

function fundLabel(fundName: string): string {
  const clean = fundName.trim();
  return clean || "your fund";
}

export function buildOutreachSubject(metrics: OutreachMetrics): string {
  return `FitFo: ${formatUsd(metrics.arr_usd)}+ ARR in ${metrics.weeks_live} weeks, pre-seed open now (0 CAC)`;
}

export function buildOutreachEmailHtml(
  metrics: OutreachMetrics,
  firstName = "Alex",
  fundName = "Accel",
): string {
  const name = escapeHtml(firstName.trim() || "there");
  const fund = escapeHtml(fundLabel(fundName));
  const arrLabel = escapeHtml(formatUsd(metrics.arr_usd));
  const accountsLabel = escapeHtml(`${metrics.accounts.toLocaleString("en-US")}+`);
  const weeks = metrics.weeks_live;

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 16px;background:#ffffff;font-family:Georgia,'Times New Roman',serif;color:#111111;">
  <div style="max-width:560px;margin:0 auto;font-size:16px;line-height:1.65;">
    <p style="margin:0 0 28px;text-align:center;">
      <a href="${VC_OUTREACH_SITE_URL}" style="display:inline-block;text-decoration:none;border:0;">
        <img src="${VC_OUTREACH_LOGO_URL}" width="72" alt="fitfo.app"
             style="display:block;margin:0 auto;border:0;outline:none;height:auto;width:72px;" />
      </a>
    </p>
    <p style="margin:0 0 16px;">Hey ${name},</p>
    <p style="margin:0 0 16px;">I'm Arjun, cofounder/CTO of FitFo.</p>
    <p style="margin:0 0 16px;">
      We make unstructured content into structured products creators can sell at scale.
      Creators want to monetize their audience in different ways — coaching, programs,
      training — and we give them one place to launch it, with fans getting personalized
      AI-generated content inside the app.
    </p>
    <p style="margin:0 0 16px;">
      We launched ${weeks} weeks ago and hit <strong>${arrLabel}+ ARR</strong> with
      <strong>${accountsLabel} accounts</strong>, <strong>$0 CAC</strong>, and
      <strong>$0 marketing spend</strong>. We're opening our pre-seed now and speaking
      with angels and early-stage funds over the <strong>next two weeks</strong>.
    </p>
    <p style="margin:0 0 16px;">
      We thought ${fund} could be a strong fit given your focus on consumer marketplaces.
    </p>
    <p style="margin:0 0 20px;">Would you be open to a 20-minute call in the next two weeks?</p>
    <p style="margin:0 0 4px;">Best,</p>
    <p style="margin:0;">Arjun</p>
    <p style="margin:16px 0 0;font-size:14px;color:#666666;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
      <a href="${VC_OUTREACH_SITE_URL}" style="color:#ff6f22;text-decoration:none;">fitfo.app</a>
    </p>
  </div>
</body>
</html>`;
}

export function buildOutreachPreview(metrics: OutreachMetrics) {
  return {
    subject: buildOutreachSubject(metrics),
    html: buildOutreachEmailHtml(metrics),
  };
}
