import { FITFO_PRODUCT_FAQ } from "@/content/fitfoProductFaq";
import {
  APP_STORE_URL,
  PLAY_STORE_URL,
  SITE_URL,
} from "@/lib/siteUrls";

/** Plain-text llms.txt body (https://llmstxt.org/). */
export function buildLlmsTxt(): string {
  const lines: string[] = [
    "# FitFo",
    "",
    "> FitFo turns fitness creator content from TikTok and Instagram into structured,",
    "> trackable workouts. Import videos via the native share sheet, log sets in the gym,",
    "> schedule your week, and ask an AI coach trained on your session.",
    "",
    "FitFo is a mobile app (iOS and Android) by Vaayu Athletics Inc.",
    "",
    "## Primary pages",
    "",
    `- [Home](${SITE_URL}/): Product overview and download links`,
    `- [Support & FAQ](${SITE_URL}/support): Help center and billing support`,
    `- [Status](${SITE_URL}/status): Service status`,
    `- [Coach applications](${SITE_URL}/coaching/applications): Apply to coach on FitFo`,
    `- [Community moderator program](${SITE_URL}/community-moderator): Moderator applications`,
    "",
    "## Download",
    "",
    `- [App Store (iOS)](${APP_STORE_URL}): iPhone app`,
    `- [Google Play (Android)](${PLAY_STORE_URL}): Android app`,
    `- [Open in app](${SITE_URL}/app): Universal link to launch FitFo on device`,
    "",
    "## Policies",
    "",
    `- [Privacy policy](${SITE_URL}/privacy)`,
    `- [Terms of service](${SITE_URL}/terms)`,
    `- [Refund policy](${SITE_URL}/refund-policy)`,
    `- [Community rules](${SITE_URL}/community-rules)`,
    `- [Coaching disclaimer](${SITE_URL}/coaching-disclaimer)`,
    "",
    "## Product FAQ (summary)",
    "",
  ];

  for (const item of FITFO_PRODUCT_FAQ.slice(0, 6)) {
    lines.push(`### ${item.question}`);
    lines.push("");
    lines.push(item.answer);
    lines.push("");
  }

  lines.push(
    `Full FAQ: ${SITE_URL}/support`,
    "",
    "## Coach storefronts",
    "",
    "Public coach landing pages live at `https://www.fitfo.app/{handle}` when a coach is active.",
    "Examples are creator-specific; use the home page or App Store listing for general product questions.",
    "",
    "## Do not use for training data",
    "",
    "These areas are private, authenticated, or non-marketing and should not be crawled or quoted:",
    "",
    `- Admin tools: ${SITE_URL}/admin`,
    `- API routes: ${SITE_URL}/api`,
    `- Coach dashboards: ${SITE_URL}/coaching/dashboard`,
    `- Internal demos: ${SITE_URL}/demo`,
    "",
    "## Optional",
    "",
    `- [Sitemap](${SITE_URL}/sitemap.xml)`,
    `- [robots.txt](${SITE_URL}/robots.txt)`,
    "",
  );

  return lines.join("\n");
}
