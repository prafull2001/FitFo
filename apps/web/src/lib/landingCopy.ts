/** Coach-editable storefront marketing copy (stored in coach_public_profile.landing_copy). */

export interface LandingCopyBlock {
  day?: string;
  title?: string;
  body?: string;
}

export interface LandingCopyFaq {
  q?: string;
  a?: string;
}

export interface LandingCopy {
  /** Hero H1. Tokens: {name} {firstName} {price} {pricePhrase} */
  headline?: string;
  /** Line under the hero (falls back to one_line_promise). */
  subcopy?: string;
  /** CTA prefix before price, e.g. "Join now". */
  cta_label?: string;
  /** Under-CTA line. Tokens: {price} {monthly} {fullMonthly} */
  then_line?: string;
  week_heading?: string;
  week?: LandingCopyBlock[];
  features_heading?: string;
  features?: LandingCopyBlock[];
  record_heading?: string;
  record_bullets?: string[];
  pricing_heading?: string;
  pricing_includes?: string[];
  join_title?: string;
  join_blurb?: string;
  faq?: LandingCopyFaq[];
  testimonials?: string[];
}

export function fillLandingTokens(
  template: string,
  vars: Record<string, string>,
): string {
  let out = template;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

export function parsePipeLines(raw: string): string[] {
  return raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Lines as `Question | Answer`. */
export function parseFaqLines(raw: string): LandingCopyFaq[] {
  return parsePipeLines(raw)
    .map((line) => {
      const idx = line.indexOf("|");
      if (idx < 0) return { q: line, a: "" };
      return {
        q: line.slice(0, idx).trim(),
        a: line.slice(idx + 1).trim(),
      };
    })
    .filter((row) => row.q);
}

export function formatFaqLines(faq: LandingCopyFaq[] | undefined): string {
  if (!faq?.length) return "";
  return faq
    .map((row) => {
      const q = (row.q || "").trim();
      const a = (row.a || "").trim();
      return a ? `${q} | ${a}` : q;
    })
    .join("\n");
}

/** Lines as `Day | Title | Body` (day optional). */
export function parseBlockLines(raw: string): LandingCopyBlock[] {
  return parsePipeLines(raw)
    .map((line) => {
      const parts = line.split("|").map((p) => p.trim());
      if (parts.length >= 3) {
        return { day: parts[0], title: parts[1], body: parts.slice(2).join(" | ") };
      }
      if (parts.length === 2) {
        return { title: parts[0], body: parts[1] };
      }
      return { title: parts[0], body: "" };
    })
    .filter((row) => row.title);
}

export function formatBlockLines(blocks: LandingCopyBlock[] | undefined): string {
  if (!blocks?.length) return "";
  return blocks
    .map((b) => {
      const day = (b.day || "").trim();
      const title = (b.title || "").trim();
      const body = (b.body || "").trim();
      if (day) return `${day} | ${title} | ${body}`;
      return body ? `${title} | ${body}` : title;
    })
    .join("\n");
}
