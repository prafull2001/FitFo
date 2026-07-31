"use client";

/**
 * Data-board design system.
 *
 * Every board section is built from these primitives so the whole dashboard
 * reads as one instrument panel instead of twelve unrelated widgets. Rules
 * baked in here on purpose:
 *
 *  - Numbers are always tabular-nums, right-comparable, and abbreviated the
 *    same way everywhere (`fmtNum`, `fmtMoney`, `fmtPct`).
 *  - A metric is never shown bare: it carries a delta vs the prior period and
 *    a one-line definition, because an unlabelled number is how dashboards
 *    become lies.
 *  - "No data yet" is a first-class state (`Unavailable`), distinct from zero
 *    and distinct from an error. A missing migration must never blank a page.
 *  - No chart library. Everything is inline SVG so the bundle stays flat and
 *    the visuals inherit theme tokens directly.
 */

import type { ReactNode } from "react";
import { useId, useMemo, useState } from "react";

/* ────────────────────────────── formatting ───────────────────────────── */

export function fmtNum(value: number | null | undefined, opts?: { compact?: boolean }): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (opts?.compact && Math.abs(value) >= 10_000) {
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function fmtMoney(
  value: number | null | undefined,
  opts?: { compact?: boolean; cents?: boolean },
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const dollars = opts?.cents ? value / 100 : value;
  if (opts?.compact && Math.abs(dollars) >= 10_000) {
    return `$${new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(dollars)}`;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(dollars) < 100 ? 2 : 0,
  }).format(dollars);
}

/** `value` is a percentage already (73.4 → "73.4%"), not a ratio. */
export function fmtPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

/** `value` is a 0–1 ratio (0.734 → "73.4%"). */
export function fmtRatioPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`;
}

export function share(part: number | null | undefined, whole: number | null | undefined): string {
  if (!part && part !== 0) return "—";
  if (!whole || whole <= 0) return "—";
  return `${((part / whole) * 100).toFixed(part / whole < 0.1 ? 1 : 0)}%`;
}

/** Percent change from `prior` to `current`, or null when it isn't meaningful. */
/**
 * Smallest prior-period value that can carry a percentage.
 *
 * Below this the percentage describes the base, not the change. FitFo's first
 * users landed inside the prior quarter, so "17,451 users vs 2" rendered as
 * "up 872,450%"; DAU instrumentation started two days ago, so yesterday's 413
 * against a 7-day average of 59 rendered as "up 600%". Both divisions are
 * correct and neither tells the reader anything. A missing delta reads as
 * "no comparable prior period", which is the truth.
 */
export const MIN_DELTA_BASE = 10;

/** Above this, a percentage off a tiny base is describing the base. */
const ABSURD_DELTA_PCT = 1000;

export function delta(
  current: number | null | undefined,
  prior: number | null | undefined,
  { minBase = MIN_DELTA_BASE }: { minBase?: number } = {},
): number | null {
  if (current === null || current === undefined || !Number.isFinite(current)) return null;
  if (prior === null || prior === undefined || !Number.isFinite(prior) || prior === 0) return null;

  const pct = ((current - prior) / Math.abs(prior)) * 100;

  // Both conditions, not either. A small base alone is not disqualifying:
  // crashes going 3 -> 12 is a real 300% and the Reliability tab should say
  // so. What is useless is a small base AND a runaway result — 17,451 users
  // against a prior quarter of 2 rendered as "up 872,450%", which is a true
  // division that tells you only that we had almost no users last quarter.
  if (Math.abs(prior) < minBase && Math.abs(pct) > ABSURD_DELTA_PCT) return null;

  return pct;
}

/* ─────────────────────────────── layout ──────────────────────────────── */

export function BoardSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-28 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-bold tracking-tight text-text-primary">
            {title}
          </h2>
          {description ? (
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-text-secondary">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      <div className="space-y-8">{children}</div>
    </section>
  );
}

export function SubHead({
  title,
  hint,
  right,
}: {
  title: string;
  hint?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-text-secondary">
        {title}
      </h3>
      {right ?? (hint ? <span className="text-xs text-text-muted">{hint}</span> : null)}
    </div>
  );
}

/** Responsive tile grid. `cols` is the widest breakpoint's column count. */
export function TileGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 | 6 }) {
  const wide: Record<number, string> = {
    2: "lg:grid-cols-2",
    3: "lg:grid-cols-3",
    4: "lg:grid-cols-4",
    5: "lg:grid-cols-5",
    6: "lg:grid-cols-6",
  };
  // `[&>*]:min-w-0` matters: a grid item defaults to min-width:auto, so it
  // refuses to shrink below its own content and the row overflows the card
  // rather than fitting it. At six columns on a laptop that clipped the last
  // tile clean off the right edge.
  return (
    <div
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3 ${wide[cols]} [&>*]:min-w-0`}
    >
      {children}
    </div>
  );
}

/* ─────────────────────────────── metrics ─────────────────────────────── */

export type Tone = "neutral" | "good" | "warn" | "bad";

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-text-primary",
  good: "text-emerald-400",
  warn: "text-amber-400",
  bad: "text-red-400",
};

/**
 * One number, told properly: label, value, delta vs prior period, a
 * sub-line for context, an optional target, and a definition on hover.
 *
 * `higherIsBetter: false` flips delta colouring for metrics where growth is
 * bad (churn, latency, refunds) — the single most common way a dashboard
 * misleads its reader.
 */
export function Kpi({
  label,
  value,
  sub,
  deltaPct,
  higherIsBetter = true,
  tone = "neutral",
  target,
  definition,
  spark,
  onClick,
  size = "md",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  deltaPct?: number | null;
  higherIsBetter?: boolean;
  tone?: Tone;
  target?: ReactNode;
  definition?: string;
  spark?: number[];
  onClick?: () => void;
  /**
   * `lg` for a page's headline row. Two six-tile grids stacked at the same
   * weight read as twelve equal boxes and the eye has nowhere to land; making
   * the standing figures larger than yesterday's says which is which without
   * another heading.
   */
  size?: "md" | "lg";
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
          {label}
          {definition ? <InfoDot text={definition} /> : null}
        </p>
        {deltaPct !== undefined ? (
          <Delta value={deltaPct} higherIsBetter={higherIsBetter} />
        ) : null}
      </div>
      <p
        className={`mt-2 font-display font-bold leading-none tabular-nums tracking-tight ${
          size === "lg" ? "text-[34px]" : "text-[26px]"
        } ${TONE_TEXT[tone]}`}
      >
        {value}
      </p>
      {sub ? <p className="mt-1.5 text-xs leading-snug text-text-muted">{sub}</p> : null}
      {target ? (
        <p className="mt-1 text-[11px] font-medium text-text-muted/80">Target: {target}</p>
      ) : null}
      {spark && spark.length > 1 ? (
        <div className="mt-3">
          <Sparkline values={spark} tone={tone} />
        </div>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="bg-surface px-4 py-4 text-left transition hover:bg-surface-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {body}
      </button>
    );
  }
  return <div className="bg-surface px-4 py-4">{body}</div>;
}

export function Delta({
  value,
  higherIsBetter = true,
  suffix = "vs prior",
}: {
  value: number | null | undefined;
  higherIsBetter?: boolean;
  suffix?: string;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="text-[11px] text-text-muted/70">—</span>;
  }
  const flat = Math.abs(value) < 0.5;
  const positive = value > 0;
  const good = flat ? null : positive === higherIsBetter;
  const cls = flat
    ? "text-text-muted bg-surface-muted"
    : good
      ? "text-emerald-400 bg-emerald-500/10"
      : "text-red-400 bg-red-500/10";
  return (
    <span
      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${cls}`}
      title={`${value > 0 ? "+" : ""}${value.toFixed(1)}% ${suffix}`}
    >
      {flat ? "flat" : `${positive ? "▲" : "▼"} ${Math.abs(value).toFixed(value >= 100 ? 0 : 1)}%`}
    </span>
  );
}

function InfoDot({ text }: { text: string }) {
  return (
    <span
      title={text}
      className="ml-1 inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full border border-border-soft align-[-1px] text-[9px] font-bold text-text-muted"
      aria-label={text}
    >
      ?
    </span>
  );
}

/* ──────────────────────────────── charts ─────────────────────────────── */

const TONE_STROKE: Record<Tone, string> = {
  neutral: "var(--primary)",
  good: "#34d399",
  warn: "#fbbf24",
  bad: "#f87171",
};

export function Sparkline({
  values,
  tone = "neutral",
  height = 28,
}: {
  values: number[];
  tone?: Tone;
  height?: number;
}) {
  const gradientId = useId();
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < 2) return null;
  const min = Math.min(...clean, 0);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const w = 100;
  const points = clean.map((v, i) => {
    const x = (i / (clean.length - 1)) * w;
    const y = height - ((v - min) / span) * (height - 2) - 1;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const stroke = TONE_STROKE[tone];
  const chart = (
    <svg
      viewBox={`0 0 ${w} ${height}`}
      preserveAspectRatio="none"
      className="h-7 w-full"
      role="img"
      aria-label={`Trend: ${clean.length} points, latest ${clean[clean.length - 1]}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${points.join(" ")} ${w},${height}`} fill={`url(#${gradientId})`} />
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );

  // The endpoint marker is a DOM element, not an SVG circle, because the
  // chart uses preserveAspectRatio="none" — the viewBox is stretched
  // horizontally to fill the tile, which would squash a circle into an
  // ellipse. Positioning it in percentages sidesteps the scale entirely.
  const lastY = ((height - ((clean[clean.length - 1] - min) / span) * (height - 2) - 1) / height) * 100;

  return (
    <div className="relative">
      {chart}
      <span
        aria-hidden
        className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
        style={{ left: "100%", top: `${lastY}%`, background: stroke }}
      />
    </div>
  );
}

export interface SeriesPoint {
  label: string;
  value: number;
}

/** Time-series column chart with a hover readout. The board's workhorse. */
export function BarSeries({
  points,
  tone = "neutral",
  height = 132,
  valueFormat = (v: number) => fmtNum(v, { compact: true }),
  maxLabels = 8,
}: {
  points: SeriesPoint[];
  tone?: Tone;
  height?: number;
  valueFormat?: (v: number) => string;
  maxLabels?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!points.length) return <Unavailable label="No series data yet." />;
  const max = Math.max(...points.map((p) => p.value), 1);
  const step = Math.max(1, Math.ceil(points.length / maxLabels));
  const active = hover ?? points.length - 1;
  const stroke = TONE_STROKE[tone];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="font-display text-lg font-bold tabular-nums text-text-primary">
          {valueFormat(points[active]?.value ?? 0)}
        </p>
        <p className="text-xs text-text-muted">{points[active]?.label}</p>
      </div>
      <div className="flex items-end gap-px" style={{ height }} onMouseLeave={() => setHover(null)}>
        {points.map((p, i) => (
          <div
            key={`${p.label}-${i}`}
            className="group relative flex-1 cursor-default"
            style={{ height: "100%" }}
            onMouseEnter={() => setHover(i)}
            title={`${p.label}: ${valueFormat(p.value)}`}
          >
            <div className="absolute inset-x-0 bottom-0 rounded-t-[2px] transition-opacity" style={{
              height: `${Math.max((p.value / max) * 100, p.value > 0 ? 1.5 : 0)}%`,
              background: stroke,
              opacity: i === active ? 1 : 0.42,
            }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-px text-[10px] text-text-muted">
        {points.map((p, i) => (
          <span key={`${p.label}-lbl-${i}`} className="flex-1 truncate text-center">
            {i % step === 0 ? p.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal ranked bars — the right shape for "which screens / coaches / reasons". */
export function RankedBars({
  rows,
  valueFormat = (v: number) => fmtNum(v, { compact: true }),
  tone = "neutral",
  emptyLabel = "Nothing recorded in this window.",
  max: forcedMax,
}: {
  rows: Array<{ label: string; value: number; sub?: string; tone?: Tone; href?: string }>;
  valueFormat?: (v: number) => string;
  tone?: Tone;
  emptyLabel?: string;
  max?: number;
}) {
  if (!rows.length) return <Unavailable label={emptyLabel} />;
  const max = forcedMax ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-1.5">
      {rows.map((row, i) => (
        <li key={`${row.label}-${i}`} className="group">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-text-primary" title={row.label}>
              {row.label}
            </span>
            <span className="shrink-0 tabular-nums text-text-secondary">
              {valueFormat(row.value)}
              {row.sub ? <span className="ml-2 text-xs text-text-muted">{row.sub}</span> : null}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max((row.value / max) * 100, row.value > 0 ? 1 : 0)}%`,
                background: TONE_STROKE[row.tone ?? tone],
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Conversion funnel with step-to-step and top-of-funnel conversion. */
export function Funnel({
  steps,
  unit = "users",
}: {
  steps: Array<{ label: string; value: number; note?: string }>;
  unit?: string;
}) {
  if (!steps.length) return <Unavailable label="Funnel has no data yet." />;
  const top = steps[0]?.value || 0;
  return (
    <ol className="space-y-2">
      {steps.map((step, i) => {
        const prev = i === 0 ? null : steps[i - 1].value;
        const stepConv = prev && prev > 0 ? (step.value / prev) * 100 : null;
        const topConv = top > 0 ? (step.value / top) * 100 : null;
        const dropped = prev !== null ? prev - step.value : 0;
        return (
          <li key={`${step.label}-${i}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium text-text-primary">
                <span className="mr-2 text-xs tabular-nums text-text-muted">{i + 1}</span>
                {step.label}
              </span>
              <span className="tabular-nums text-text-secondary">
                {fmtNum(step.value)} {unit}
                {topConv !== null ? (
                  <span className="ml-2 text-xs text-text-muted">{topConv.toFixed(1)}% of top</span>
                ) : null}
              </span>
            </div>
            <div className="mt-1 h-6 overflow-hidden rounded-md bg-surface-muted">
              <div
                className="flex h-full items-center rounded-md bg-primary/70 px-2"
                style={{ width: `${Math.max(topConv ?? 0, step.value > 0 ? 2 : 0)}%` }}
              />
            </div>
            {stepConv !== null ? (
              <p className="mt-1 text-[11px] text-text-muted">
                <span className={stepConv < 50 ? "text-amber-400" : "text-text-muted"}>
                  {stepConv.toFixed(1)}% continued
                </span>
                {dropped > 0 ? ` · ${fmtNum(dropped)} dropped here` : ""}
                {step.note ? ` · ${step.note}` : ""}
              </p>
            ) : step.note ? (
              <p className="mt-1 text-[11px] text-text-muted">{step.note}</p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Cohort retention heatmap. `rows` are cohorts (oldest last), each with a
 * `values` array of retention percentages by period index.
 */
export function CohortHeatmap({
  rows,
  periodLabel = "W",
  emptyLabel = "No cohorts yet.",
}: {
  rows: Array<{ label: string; size: number; values: Array<number | null> }>;
  periodLabel?: string;
  emptyLabel?: string;
}) {
  if (!rows.length) return <Unavailable label={emptyLabel} />;
  const width = Math.max(...rows.map((r) => r.values.length));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-separate border-spacing-[2px] text-xs">
        <thead>
          <tr>
            <th className="text-left font-medium text-text-muted">Cohort</th>
            <th className="px-2 text-right font-medium text-text-muted">Size</th>
            {Array.from({ length: width }, (_, i) => (
              <th key={i} className="w-10 text-center font-medium text-text-muted">
                {periodLabel}
                {i}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="whitespace-nowrap pr-2 text-text-secondary">{row.label}</td>
              <td className="px-2 text-right tabular-nums text-text-muted">{fmtNum(row.size)}</td>
              {Array.from({ length: width }, (_, i) => {
                const v = row.values[i];
                if (v === null || v === undefined || !Number.isFinite(v)) {
                  return <td key={i} className="rounded bg-surface-muted/40" />;
                }
                const intensity = Math.min(Math.max(v / 100, 0), 1);
                return (
                  <td
                    key={i}
                    className="rounded text-center tabular-nums"
                    style={{
                      background: `color-mix(in srgb, var(--primary) ${(intensity * 82 + 8).toFixed(0)}%, var(--surface))`,
                      color: intensity > 0.45 ? "#0b0b0c" : "var(--text-secondary)",
                    }}
                    title={`${row.label} · ${periodLabel}${i}: ${v.toFixed(1)}%`}
                  >
                    {v >= 10 ? v.toFixed(0) : v.toFixed(1)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ──────────────────────────────── tables ─────────────────────────────── */

export interface Column<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  render: (row: T) => ReactNode;
  /** Numeric accessor; presence makes the column sortable. */
  sortValue?: (row: T) => number | string;
  width?: string;
}

/** Sortable, scroll-safe data table with a hard row cap and honest overflow note. */
export function DataTable<T>({
  columns,
  rows,
  emptyLabel = "Nothing to show.",
  initialSort,
  maxRows = 50,
  rowKey,
}: {
  columns: Array<Column<T>>;
  rows: T[];
  emptyLabel?: string;
  initialSort?: { key: string; dir: "asc" | "desc" };
  maxRows?: number;
  rowKey: (row: T, index: number) => string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }, [rows, sort, columns]);

  if (!rows.length) return <Unavailable label={emptyLabel} />;
  const shown = sorted.slice(0, maxRows);

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted/60">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted ${
                    col.align === "right" ? "text-right" : "text-left"
                  }`}
                >
                  {col.sortValue ? (
                    <button
                      type="button"
                      className="transition hover:text-text-primary"
                      onClick={() =>
                        setSort((prev) =>
                          prev?.key === col.key
                            ? { key: col.key, dir: prev.dir === "desc" ? "asc" : "desc" }
                            : { key: col.key, dir: "desc" },
                        )
                      }
                    >
                      {col.header}
                      {sort?.key === col.key ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr key={rowKey(row, i)} className="border-t border-border-soft hover:bg-surface/60">
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-3 py-2 align-top ${
                      col.align === "right" ? "text-right tabular-nums" : "text-left"
                    } text-text-secondary`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > shown.length ? (
        <p className="mt-2 text-xs text-text-muted">
          Showing {shown.length} of {fmtNum(sorted.length)} rows.
        </p>
      ) : null}
    </div>
  );
}

/* ──────────────────────────── states & badges ────────────────────────── */

/** "We have no data", explicitly distinct from zero and from an error. */
export function Unavailable({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center">
      <p className="text-sm text-text-muted">{label}</p>
      {hint ? <p className="mt-1 text-xs text-text-muted/70">{hint}</p> : null}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const cls: Record<Tone, string> = {
    neutral: "bg-surface-muted text-text-secondary",
    good: "bg-emerald-500/12 text-emerald-400",
    warn: "bg-amber-500/12 text-amber-400",
    bad: "bg-red-500/12 text-red-400",
  };
  return (
    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${cls[tone]}`}>
      {children}
    </span>
  );
}

/**
 * The bridge from "here's a number" to "here's what to do about it" — the
 * reason a developer can open this board and know what to build next.
 */
export function Callout({
  tone = "warn",
  title,
  children,
}: {
  tone?: Tone;
  title: string;
  children?: ReactNode;
}) {
  const cls: Record<Tone, string> = {
    neutral: "border-border bg-surface-muted/40",
    good: "border-emerald-500/25 bg-emerald-500/[0.06]",
    warn: "border-amber-500/25 bg-amber-500/[0.06]",
    bad: "border-red-500/25 bg-red-500/[0.06]",
  };
  return (
    <div className={`rounded-xl border px-4 py-3 ${cls[tone]}`}>
      <p className="text-sm font-semibold text-text-primary">{title}</p>
      {children ? (
        <div className="mt-1 text-sm leading-relaxed text-text-secondary">{children}</div>
      ) : null}
    </div>
  );
}

export function SkeletonBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-9 animate-pulse rounded-lg bg-surface-muted/60"
          style={{ animationDelay: `${i * 90}ms` }}
        />
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-red-500/25 bg-red-500/[0.06] px-4 py-3">
      <p className="text-sm text-red-400">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-md border border-border px-2.5 py-1 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}

/**
 * Renders the standard load / error / migration-missing / ready ladder so no
 * section has to reinvent it.
 */
export function SectionBody({
  loading,
  error,
  available,
  onRetry,
  unavailableLabel = "This metric set isn't available yet.",
  unavailableHint,
  children,
}: {
  loading: boolean;
  error: string | null;
  available?: boolean;
  onRetry?: () => void;
  unavailableLabel?: string;
  unavailableHint?: string;
  children: ReactNode;
}) {
  if (error) return <LoadError message={error} onRetry={onRetry} />;
  if (loading) return <SkeletonBlock rows={4} />;
  if (available === false) {
    return <Unavailable label={unavailableLabel} hint={unavailableHint} />;
  }
  return <>{children}</>;
}
