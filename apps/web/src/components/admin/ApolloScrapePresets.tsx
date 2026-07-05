"use client";

import { useMemo, useState } from "react";

export type ApolloScrapeMode = "priority" | "saas_funds";

type Accent = "primary" | "emerald";

type ScrapePreset = {
  id: ApolloScrapeMode;
  title: string;
  eyebrow: string;
  description: string;
  fundCount: number;
  jobLabel: string;
  funds: readonly string[];
  accent: Accent;
  confirmTitle: string;
  confirmBody: (limit: number) => string;
};

const ACCENT_STYLES: Record<
  Accent,
  {
    card: string;
    glow: string;
    badge: string;
    pill: string;
    preview: string;
    scrape: string;
    icon: string;
  }
> = {
  primary: {
    card: "border-primary/25 hover:border-primary/45",
    glow: "from-primary/20 via-primary/5 to-transparent",
    badge: "border-primary/30 bg-primary/10 text-primary",
    pill: "border-primary/20 bg-primary/5 text-primary/90",
    preview:
      "border-primary/35 text-primary hover:border-primary/55 hover:bg-primary/10",
    scrape: "border-primary/40 bg-primary text-black hover:bg-primary/90",
    icon: "text-primary",
  },
  emerald: {
    card: "border-emerald-500/25 hover:border-emerald-400/45",
    glow: "from-emerald-500/20 via-emerald-500/5 to-transparent",
    badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    pill: "border-emerald-500/20 bg-emerald-500/5 text-emerald-200/90",
    preview:
      "border-emerald-500/35 text-emerald-300 hover:border-emerald-400/55 hover:bg-emerald-500/10",
    scrape:
      "border-emerald-500/40 bg-emerald-500 text-emerald-950 hover:bg-emerald-400",
    icon: "text-emerald-400",
  },
};

export const APOLLO_SCRAPE_PRESETS: readonly ScrapePreset[] = [
  {
    id: "priority",
    title: "FitFo priority targets",
    eyebrow: "Tier 1 + operators",
    description:
      "Partners at creator-aligned funds plus operator angels at fitness and creator platforms.",
    fundCount: 11,
    jobLabel: "11 Apollo jobs",
    funds: [
      "Night Ventures",
      "Slow Ventures",
      "SignalFire",
      "776",
      "Forerunner",
      "Lerer Hippeau",
      "Patreon",
      "Strava",
      "Whoop",
      "Peloton",
      "Eight Sleep",
    ],
    accent: "primary",
    confirmTitle: "Scrape priority targets?",
    confirmBody: (limit) =>
      `Search Apollo for tier-1/2 funds and strategic operator angels, adding up to ${limit} new leads?`,
  },
  {
    id: "saas_funds",
    title: "Foundersuite SaaS list",
    eyebrow: "17 enterprise funds",
    description:
      "Everyone with partner–principal titles at your Foundersuite enterprise/SaaS search.",
    fundCount: 17,
    jobLabel: "17 Apollo jobs",
    funds: [
      "Sound Bioventures",
      "AZ-VC",
      "HC9",
      "Inception",
      "Nava",
      "Provenance",
      "RBF",
      "Pendulum",
      "Tercera",
      "Ncubate",
      "GreyBird",
      "Jurassic",
      "Upekkha",
      "Xontogeny",
      "Ego Death",
      "Lobby",
      "Valor",
    ],
    accent: "emerald",
    confirmTitle: "Scrape Foundersuite SaaS funds?",
    confirmBody: (limit) =>
      `Search Apollo for everyone at the 17 enterprise/SaaS funds, adding up to ${limit} new leads?`,
  },
] as const;

function TargetIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" strokeLinecap="round" />
    </svg>
  );
}

function LayersIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <path d="M12 3 3 8l9 5 9-5-9-5Z" strokeLinejoin="round" />
      <path d="m3 12 9 5 9-5M3 16l9 5 9-5" strokeLinejoin="round" />
    </svg>
  );
}

function PresetIcon({ accent }: { accent: Accent }) {
  const styles = ACCENT_STYLES[accent];
  const Icon = accent === "primary" ? TargetIcon : LayersIcon;
  return (
    <div
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/5 bg-surface-raised/80 ${styles.icon}`}
    >
      <Icon className="h-5 w-5" />
    </div>
  );
}

function FundPills({
  funds,
  accent,
  expanded,
  onToggle,
}: {
  funds: readonly string[];
  accent: Accent;
  expanded: boolean;
  onToggle: () => void;
}) {
  const styles = ACCENT_STYLES[accent];
  const visible = expanded ? funds : funds.slice(0, 8);
  const hidden = funds.length - visible.length;

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-1.5">
        {visible.map((fund) => (
          <span
            key={fund}
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide ${styles.pill}`}
          >
            {fund}
          </span>
        ))}
        {!expanded && hidden > 0 ? (
          <button
            type="button"
            onClick={onToggle}
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${styles.pill} hover:brightness-110`}
          >
            +{hidden} more
          </button>
        ) : null}
        {expanded && funds.length > 8 ? (
          <button
            type="button"
            onClick={onToggle}
            className="rounded-full border border-border-soft px-2 py-0.5 text-[10px] font-medium text-text-muted hover:text-text-secondary"
          >
            Show less
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ScrapePresetCard({
  preset,
  limit,
  disabled,
  onPreview,
  onScrape,
}: {
  preset: ScrapePreset;
  limit: number;
  disabled: boolean;
  onPreview: (mode: ApolloScrapeMode) => void;
  onScrape: (preset: ScrapePreset) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const styles = ACCENT_STYLES[preset.accent];

  return (
    <article
      className={`group relative overflow-hidden rounded-2xl border bg-surface-elevated/40 p-4 transition duration-300 sm:p-5 ${styles.card}`}
    >
      <div
        className={`pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-gradient-to-br blur-2xl transition-opacity duration-300 group-hover:opacity-100 ${styles.glow} opacity-70`}
      />
      <div className="relative flex items-start gap-3">
        <PresetIcon accent={preset.accent} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              {preset.eyebrow}
            </p>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${styles.badge}`}
            >
              {preset.fundCount} funds
            </span>
          </div>
          <h3 className="mt-1 text-base font-semibold text-text-primary">{preset.title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-text-muted">{preset.description}</p>
        </div>
      </div>

      <FundPills
        funds={preset.funds}
        accent={preset.accent}
        expanded={expanded}
        onToggle={() => setExpanded((value) => !value)}
      />

      <div className="relative mt-5 flex flex-col gap-2 border-t border-white/5 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] text-text-muted">
          Up to <span className="font-semibold text-text-secondary">{limit}</span> leads ·{" "}
          {preset.jobLabel}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={disabled}
            className={`h-9 rounded-xl border px-3.5 text-sm font-medium transition disabled:opacity-40 ${styles.preview}`}
            onClick={() => onPreview(preset.id)}
          >
            Preview
          </button>
          <button
            type="button"
            disabled={disabled}
            className={`h-9 rounded-xl border px-3.5 text-sm font-semibold transition disabled:opacity-40 ${styles.scrape}`}
            onClick={() => onScrape(preset)}
          >
            Scrape & add
          </button>
        </div>
      </div>
    </article>
  );
}

export function ApolloScrapePresets({
  limit,
  disabled,
  onPreview,
  onScrapeRequest,
}: {
  limit: number;
  disabled: boolean;
  onPreview: (mode: ApolloScrapeMode) => void;
  onScrapeRequest: (preset: ScrapePreset) => void;
}) {
  const safeLimit = useMemo(() => Math.max(1, limit || 100), [limit]);

  return (
    <div className="mt-6">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">Curated Apollo scrapes</h3>
          <p className="mt-0.5 text-xs text-text-muted">
            Org-wide search by fund domain — partners through principals at each firm.
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {APOLLO_SCRAPE_PRESETS.map((preset) => (
          <ScrapePresetCard
            key={preset.id}
            preset={preset}
            limit={safeLimit}
            disabled={disabled}
            onPreview={onPreview}
            onScrape={onScrapeRequest}
          />
        ))}
      </div>
    </div>
  );
}

export type { ScrapePreset };
