"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CalendarClock,
  Flame,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";

const AUDIENCE_API = "/api/admin/audience";

// ── Types (mirror /admin/audience payload) ──────────────────────────────

interface KeyCount {
  key: string;
  count: number;
}

interface WeekPoint {
  week_start: string;
  count: number;
}

interface AudienceTotals {
  total_users: number;
  new_users_7d: number;
  new_users_prev_7d: number;
  new_users_30d: number;
  new_users_prev_30d: number;
  onboarded_users: number;
  activated_users: number;
  active_users_7d: number;
  active_users_prev_7d: number;
  active_users_30d: number;
  paying_users: number;
  trialing_users: number;
  total_workouts: number;
  workouts_7d: number;
  workouts_prev_7d: number;
}

interface AudienceInsights {
  available: boolean;
  generated_at: string;
  totals: AudienceTotals;
  signups_by_week: WeekPoint[];
  workouts_by_week: WeekPoint[];
  engagement_tiers: KeyCount[];
  subscription_mix: KeyCount[];
  goals: KeyCount[];
  experience_levels: KeyCount[];
  training_splits: KeyCount[];
  days_per_week: KeyCount[];
  sex: KeyCount[];
  age_brackets: KeyCount[];
  workouts_by_day: KeyCount[];
  workouts_by_hour: KeyCount[];
  timezone_label: string;
  activation_funnel: FunnelStep[];
  acquisition: AcquisitionInsights;
}

interface FunnelStep {
  step: string;
  label: string;
  count: number;
  rate_from_start: number;
  rate_from_previous: number;
}

interface AcquisitionInsights {
  attributed_users: number;
  unattributed_users: number;
  channels: KeyCount[];
  referral_codes: KeyCount[];
  creator_code_trials: KeyCount[];
  creator_passes: KeyCount[];
}

// ── Palette (validated via the dataviz six-checks against #151517) ──────

const INK = {
  surface: "#151517",
  grid: "rgba(255, 255, 255, 0.07)",
  axis: "rgba(255, 255, 255, 0.16)",
  muted: "#71717a",
  secondary: "#a1a1aa",
  primary: "#f5f5f4",
};

/** Users are blue, workouts are orange — one entity, one hue, everywhere. */
const USERS_HUE = "#3987e5";
const WORKOUTS_HUE = "#d95926";
const SPARK_GRAY = "#52525b";

/** Ordinal blue ramp (dark surface → lighter = more engaged). */
const TIER_COLORS: Record<string, string> = {
  power: "#86b6ef",
  consistent: "#5598e7",
  sampled: "#2a78d6",
  never_started: "#184f95",
};

const TIER_LABELS: Record<string, string> = {
  power: "Power (10+ workouts)",
  consistent: "Consistent (4-9)",
  sampled: "Sampled (1-3)",
  never_started: "Not started (0)",
};

/** Categorical slots in fixed order; "none" is de-emphasis gray (absence). */
const SUB_ORDER = [
  "active",
  "trialing",
  "creator_pass",
  "free_access",
  "cancelled",
  "expired",
  "none",
] as const;

const SUB_COLORS: Record<string, string> = {
  active: "#3987e5",
  trialing: "#199e70",
  creator_pass: "#c98500",
  free_access: "#008300",
  cancelled: "#9085e9",
  expired: "#e66767",
  none: "#71717a",
};

const SUB_LABELS: Record<string, string> = {
  active: "Pro (paying)",
  trialing: "Trial",
  creator_pass: "Creator pass",
  free_access: "Free access",
  cancelled: "Cancelled",
  expired: "Expired",
  none: "Free (no subscription)",
};

// ── Label maps & formatters ──────────────────────────────────────────────

const GOAL_LABELS: Record<string, string> = {
  build_muscle: "Build muscle",
  lose_fat: "Lose fat",
  get_stronger: "Get stronger",
  improve_cardio: "Improve cardio",
  stay_active: "Stay active",
  athletic_performance: "Athletic performance",
};

const SPLIT_LABELS: Record<string, string> = {
  ppl: "Push / Pull / Legs",
  upper_lower: "Upper / Lower",
  bro_split: "Bro split",
  full_body: "Full body",
  five_three_one: "5/3/1",
  arnold_split: "Arnold split",
  custom: "Custom",
};

const SEX_LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  prefer_not_to_say: "Prefer not to say",
};

const EXPERIENCE_LABELS: Record<string, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const ACQUISITION_LABELS: Record<string, string> = {
  organic: "Organic / unknown",
  referral: "Friend referral",
  creator_code: "Creator code trial",
  creator_pass: "Creator pass",
};

const FUNNEL_HUE = "#5598e7";

const DAY_FULL: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

const nf = new Intl.NumberFormat("en-US");

function fmt(n: number): string {
  return nf.format(n);
}

function compact(n: number): string {
  if (Math.abs(n) >= 10_000) {
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  }
  return nf.format(n);
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function weekLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function hourLabel(key: string): string {
  const h = parseInt(key, 10);
  if (isNaN(h)) return key;
  if (h === 0) return "12a";
  if (h < 12) return `${h}a`;
  if (h === 12) return "12p";
  return `${h - 12}p`;
}

function niceMax(maxValue: number): number {
  if (maxValue <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(maxValue));
  for (const mult of [1, 2, 5, 10]) {
    if (mult * pow >= maxValue) return mult * pow;
  }
  return 10 * pow;
}

// ── Shared bits ──────────────────────────────────────────────────────────

function useMeasuredWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

interface TooltipState {
  left: number;
  top: number;
  title: string;
  value: string;
  swatch?: string;
}

/** One floating readout per chart card. Value leads; label follows. */
function ChartTooltip({ tip }: { tip: TooltipState | null }) {
  if (!tip) return null;
  return (
    <div
      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg border border-border-soft bg-surface-raised px-2.5 py-1.5 shadow-xl"
      style={{ left: tip.left, top: tip.top - 8 }}
    >
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        {tip.swatch ? (
          <span
            aria-hidden
            className="inline-block h-0.5 w-3 rounded-full"
            style={{ backgroundColor: tip.swatch }}
          />
        ) : null}
        <span className="text-sm font-semibold tabular-nums text-text-primary">
          {tip.value}
        </span>
      </div>
      <div className="whitespace-nowrap text-[11px] text-text-muted">{tip.title}</div>
    </div>
  );
}

function Card({
  title,
  hint,
  children,
  table,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  /** Table-view twin — every chart's values, reachable without hovering. */
  table?: { columns: [string, string]; rows: [string, string][] };
}) {
  return (
    <div className="relative flex flex-col rounded-2xl border border-border-soft bg-surface/60 p-5">
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-text-primary">{title}</h3>
        {hint ? <p className="shrink-0 text-[11px] text-text-muted">{hint}</p> : null}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
      {table ? (
        <details className="mt-4 border-t border-border-soft pt-2">
          <summary className="cursor-pointer select-none text-[11px] text-text-muted transition hover:text-text-secondary">
            View data
          </summary>
          <table className="mt-2 w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-text-muted">
                <th className="py-1 font-medium">{table.columns[0]}</th>
                <th className="py-1 text-right font-medium">{table.columns[1]}</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map(([label, value]) => (
                <tr key={label} className="border-t border-border-soft/60">
                  <td className="py-1 text-text-secondary">{label}</td>
                  <td className="py-1 text-right tabular-nums text-text-primary">
                    {value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

function EmptyNote() {
  return <p className="py-6 text-center text-xs text-text-muted">No data yet.</p>;
}

function ActivationFunnel({ steps }: { steps: FunnelStep[] }) {
  const startCount = steps[0]?.count ?? 0;
  if (startCount <= 0) {
    return <EmptyNote />;
  }

  return (
    <div className="space-y-4">
      {steps.map((step, index) => {
        const width = Math.max(4, pct(step.count, startCount));
        return (
          <div key={step.step}>
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="text-text-secondary">
                {index + 1}. {step.label}
              </span>
              <span className="shrink-0 tabular-nums text-text-primary">
                {fmt(step.count)}{" "}
                <span className="text-text-muted">
                  ({step.rate_from_start}% of signups
                  {index > 0 ? ` · ${step.rate_from_previous}% of prior step` : ""})
                </span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${width}%`, backgroundColor: FUNNEL_HUE }}
              />
            </div>
          </div>
        );
      })}
      <p className="text-[11px] leading-relaxed text-text-muted">
        Paywall views and micro-step drop-off live in PostHog. This funnel uses
        app database signals: onboarding, saved plans, trials, workouts, and paid
        subscriptions.
      </p>
    </div>
  );
}

// ── Stat tile ────────────────────────────────────────────────────────────

function Sparkline({ points, accent }: { points: number[]; accent: string }) {
  const W = 72;
  const H = 24;
  if (points.length < 2) return null;
  const max = Math.max(...points, 1);
  const step = W / (points.length - 1);
  const y = (v: number) => H - 2 - (v / max) * (H - 4);
  const path = points
    .map((v, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${y(v).toFixed(1)}`)
    .join(" ");
  const lastX = (points.length - 1) * step;
  return (
    <svg aria-hidden className="shrink-0" width={W} height={H}>
      <path d={path} fill="none" stroke={SPARK_GRAY} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lastX} cy={y(points[points.length - 1])} r={2.5} fill={accent} stroke={INK.surface} strokeWidth={1.5} />
    </svg>
  );
}

function StatTile({
  label,
  value,
  delta,
  deltaLabel,
  sub,
  spark,
  accent,
}: {
  label: string;
  value: string;
  delta?: number;
  deltaLabel?: string;
  sub?: string;
  spark?: number[];
  accent?: string;
}) {
  return (
    <div className="rounded-2xl border border-border-soft bg-surface/60 px-4 py-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
        {label}
      </p>
      <div className="mt-1.5 flex items-end justify-between gap-2">
        <p className="text-2xl font-semibold tracking-tight text-text-primary">{value}</p>
        {spark && accent ? <Sparkline points={spark} accent={accent} /> : null}
      </div>
      {delta !== undefined && deltaLabel ? (
        <p className="mt-1 text-xs">
          <span
            className={
              delta > 0
                ? "font-medium text-emerald-300"
                : delta < 0
                  ? "font-medium text-red-300"
                  : "font-medium text-text-muted"
            }
          >
            {delta > 0 ? "+" : ""}
            {fmt(delta)}
          </span>{" "}
          <span className="text-text-muted">{deltaLabel}</span>
        </p>
      ) : sub ? (
        <p className="mt-1 text-xs text-text-muted">{sub}</p>
      ) : null}
    </div>
  );
}

// ── Area trend (single series, crosshair + tooltip) ─────────────────────

function AreaTrend({
  series,
  color,
  unit,
}: {
  series: WeekPoint[];
  color: string;
  unit: string;
}) {
  const { ref, width } = useMeasuredWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const H = 190;
  const PAD = { top: 12, right: 16, bottom: 24, left: 34 };
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = H - PAD.top - PAD.bottom;

  const max = niceMax(Math.max(...series.map((p) => p.count), 0));
  const x = (i: number) =>
    PAD.left + (series.length > 1 ? (i / (series.length - 1)) * plotW : plotW / 2);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;

  const linePath = series
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.count).toFixed(1)}`)
    .join(" ");
  const areaPath =
    `${linePath} L${x(series.length - 1).toFixed(1)},${(PAD.top + plotH).toFixed(1)}` +
    ` L${x(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

  const handleMove = useCallback(
    (event: React.PointerEvent<SVGRectElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const idx =
        series.length > 1
          ? Math.round((px / Math.max(plotW, 1)) * (series.length - 1))
          : 0;
      setHover(Math.max(0, Math.min(series.length - 1, idx)));
    },
    [plotW, series.length],
  );

  const last = series[series.length - 1];
  const tip: TooltipState | null =
    hover !== null && series[hover]
      ? {
          left: x(hover),
          top: y(series[hover].count),
          title: `Week of ${weekLabel(series[hover].week_start)}`,
          value: `${fmt(series[hover].count)} ${unit}`,
          swatch: color,
        }
      : null;

  const labelEvery = Math.ceil(series.length / 4);

  return (
    <div ref={ref} className="relative">
      <ChartTooltip tip={tip} />
      {width > 0 && series.length > 0 ? (
        <svg width={width} height={H} role="img" aria-label={`${unit} per week, last ${series.length} weeks`}>
          {/* recessive hairline grid, solid */}
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={PAD.top + plotH * (1 - t)}
                y2={PAD.top + plotH * (1 - t)}
                stroke={t === 0 ? INK.axis : INK.grid}
                strokeWidth={1}
              />
              <text
                x={PAD.left - 6}
                y={PAD.top + plotH * (1 - t) + 3}
                textAnchor="end"
                fontSize={10}
                fill={INK.muted}
              >
                {compact(max * t)}
              </text>
            </g>
          ))}
          {series.map((p, i) =>
            i % labelEvery === 0 ? (
              <text
                key={p.week_start}
                x={x(i)}
                y={H - 8}
                textAnchor="middle"
                fontSize={10}
                fill={INK.muted}
              >
                {weekLabel(p.week_start)}
              </text>
            ) : null,
          )}
          <path d={areaPath} fill={color} opacity={0.1} />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* crosshair */}
          {hover !== null ? (
            <>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={PAD.top + plotH}
                stroke={INK.axis}
                strokeWidth={1}
              />
              <circle
                cx={x(hover)}
                cy={y(series[hover].count)}
                r={4}
                fill={color}
                stroke={INK.surface}
                strokeWidth={2}
              />
            </>
          ) : null}
          {/* endpoint marker + selective direct label */}
          {last ? (
            <>
              <circle
                cx={x(series.length - 1)}
                cy={y(last.count)}
                r={4}
                fill={color}
                stroke={INK.surface}
                strokeWidth={2}
              />
              <text
                x={x(series.length - 1) - 8}
                y={y(last.count) - 8}
                textAnchor="end"
                fontSize={11}
                fontWeight={600}
                fill={INK.primary}
              >
                {fmt(last.count)}
              </text>
            </>
          ) : null}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={handleMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      ) : (
        <div style={{ height: H }} />
      )}
    </div>
  );
}

// ── Horizontal bar rows (one series → one hue; value at the tip) ────────

function BarRows({
  rows,
  labels,
  color,
  total,
}: {
  rows: KeyCount[];
  labels?: Record<string, string>;
  color: string;
  /** Share denominator for the hover readout. */
  total: number;
}) {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const visible = rows.filter((r) => r.count > 0 || rows.length <= 7);
  const max = Math.max(...visible.map((r) => r.count), 1);
  if (visible.length === 0 || visible.every((r) => r.count === 0)) {
    return <EmptyNote />;
  }
  return (
    <div className="relative space-y-2.5">
      <ChartTooltip tip={tip} />
      {visible.map((row) => {
        const label = labels?.[row.key] ?? titleCase(row.key);
        return (
          <div
            key={row.key}
            tabIndex={0}
            aria-label={`${label}: ${fmt(row.count)} (${pct(row.count, total)}%)`}
            className="group flex items-center gap-3 rounded outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            onPointerMove={(event) => {
              const host = event.currentTarget.parentElement;
              if (!host) return;
              const hostRect = host.getBoundingClientRect();
              const rowRect = event.currentTarget.getBoundingClientRect();
              setTip({
                left: event.clientX - hostRect.left,
                top: rowRect.top - hostRect.top,
                title: label,
                value: `${fmt(row.count)} · ${pct(row.count, total)}%`,
                swatch: color,
              });
            }}
            onPointerLeave={() => setTip(null)}
            onFocus={(event) => {
              const host = event.currentTarget.parentElement;
              if (!host) return;
              const rowRect = event.currentTarget.getBoundingClientRect();
              const hostRect = host.getBoundingClientRect();
              setTip({
                left: rowRect.left - hostRect.left + 120,
                top: rowRect.top - hostRect.top,
                title: label,
                value: `${fmt(row.count)} · ${pct(row.count, total)}%`,
                swatch: color,
              });
            }}
            onBlur={() => setTip(null)}
          >
            <span className="w-32 shrink-0 truncate text-xs text-text-secondary">
              {label}
            </span>
            <span className="relative h-3.5 flex-1">
              <span
                className="absolute inset-y-0 left-0 rounded-r-[4px] transition group-hover:brightness-110"
                style={{
                  width: `${Math.max((row.count / max) * 100, row.count > 0 ? 1.5 : 0)}%`,
                  backgroundColor: color,
                }}
              />
            </span>
            <span className="w-12 shrink-0 text-right text-xs tabular-nums text-text-primary">
              {fmt(row.count)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Single stacked bar (part-to-whole) + legend ──────────────────────────

interface Segment {
  key: string;
  label: string;
  count: number;
  color: string;
}

function StackedBar({ segments, total }: { segments: Segment[]; total: number }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<TooltipState | null>(null);
  const visible = segments.filter((s) => s.count > 0);
  if (total <= 0 || visible.length === 0) return <EmptyNote />;

  const showTip = (
    segment: Segment,
    segEl: HTMLElement,
    clientX: number | null,
  ) => {
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const segRect = segEl.getBoundingClientRect();
    setTip({
      left:
        clientX !== null
          ? clientX - rootRect.left
          : segRect.left - rootRect.left + segRect.width / 2,
      top: segRect.top - rootRect.top,
      title: segment.label,
      value: `${fmt(segment.count)} · ${pct(segment.count, total)}%`,
      swatch: segment.color,
    });
  };

  return (
    <div ref={rootRef} className="relative">
      <ChartTooltip tip={tip} />
      {/* 2px surface gaps separate segments; 4px rounded outer data-ends */}
      <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded-[4px]">
        {visible.map((segment) => (
          <button
            key={segment.key}
            type="button"
            aria-label={`${segment.label}: ${fmt(segment.count)} (${pct(segment.count, total)}%)`}
            className="h-full min-w-[3px] cursor-default transition hover:brightness-110 focus-visible:outline-1 focus-visible:outline-white/60"
            style={{
              width: `${(segment.count / total) * 100}%`,
              backgroundColor: segment.color,
            }}
            onPointerMove={(event) =>
              showTip(segment, event.currentTarget, event.clientX)
            }
            onPointerLeave={() => setTip(null)}
            onFocus={(event) => showTip(segment, event.currentTarget, null)}
            onBlur={() => setTip(null)}
          />
        ))}
      </div>
      {/* legend — the dependable identity channel for ≥2 series */}
      <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {visible.map((segment) => (
          <div key={segment.key} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: segment.color }}
            />
            <span className="flex-1 truncate text-text-secondary">{segment.label}</span>
            <span className="tabular-nums text-text-primary">{fmt(segment.count)}</span>
            <span className="w-9 text-right tabular-nums text-text-muted">
              {pct(segment.count, total)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Columns (day-of-week / hour histograms) ──────────────────────────────

function Columns({
  rows,
  color,
  formatLabel,
  labelEvery = 1,
  tooltipTitle,
}: {
  rows: KeyCount[];
  color: string;
  formatLabel: (key: string) => string;
  labelEvery?: number;
  tooltipTitle: (key: string) => string;
}) {
  const { ref, width } = useMeasuredWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TooltipState | null>(null);

  const H = 160;
  const PAD = { top: 14, right: 4, bottom: 22, left: 30 };
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = H - PAD.top - PAD.bottom;

  const max = niceMax(Math.max(...rows.map((r) => r.count), 0));
  const band = rows.length > 0 ? plotW / rows.length : 0;
  const GAP = 2;
  const barW = Math.min(Math.max(band - GAP, 1), 24);
  const peakIndex = rows.reduce(
    (best, row, i) => (row.count > rows[best].count ? i : best),
    0,
  );

  if (rows.length === 0 || rows.every((r) => r.count === 0)) {
    return <EmptyNote />;
  }

  return (
    <div ref={ref} className="relative">
      <ChartTooltip tip={tip} />
      {width > 0 ? (
        <svg width={width} height={H} role="img" aria-label="Workout counts">
          {[0.5, 1].map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={PAD.top + plotH * (1 - t)}
                y2={PAD.top + plotH * (1 - t)}
                stroke={INK.grid}
                strokeWidth={1}
              />
              <text
                x={PAD.left - 6}
                y={PAD.top + plotH * (1 - t) + 3}
                textAnchor="end"
                fontSize={10}
                fill={INK.muted}
              >
                {compact(max * t)}
              </text>
            </g>
          ))}
          <line
            x1={PAD.left}
            x2={PAD.left + plotW}
            y1={PAD.top + plotH}
            y2={PAD.top + plotH}
            stroke={INK.axis}
            strokeWidth={1}
          />
          {rows.map((row, i) => {
            const cx = PAD.left + band * i + band / 2;
            const h = (row.count / max) * plotH;
            const barX = cx - barW / 2;
            const barY = PAD.top + plotH - h;
            const r = Math.min(4, barW / 2, h);
            // 4px rounded data-end (top), square at the baseline.
            const d =
              h > 0
                ? `M${barX},${PAD.top + plotH} V${barY + r} Q${barX},${barY} ${barX + r},${barY} H${barX + barW - r} Q${barX + barW},${barY} ${barX + barW},${barY + r} V${PAD.top + plotH} Z`
                : "";
            return (
              <g key={row.key}>
                {d ? <path d={d} fill={color} /> : null}
                {i === peakIndex && row.count > 0 ? (
                  <text
                    x={cx}
                    y={barY - 5}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    fill={INK.primary}
                  >
                    {fmt(row.count)}
                  </text>
                ) : null}
                {i % labelEvery === 0 ? (
                  <text
                    x={cx}
                    y={H - 7}
                    textAnchor="middle"
                    fontSize={10}
                    fill={INK.muted}
                  >
                    {formatLabel(row.key)}
                  </text>
                ) : null}
                {/* hit target: the full band, never just the painted mark */}
                <rect
                  x={PAD.left + band * i}
                  y={PAD.top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${tooltipTitle(row.key)}: ${fmt(row.count)}`}
                  onPointerMove={() =>
                    setTip({
                      left: cx,
                      top: barY,
                      title: tooltipTitle(row.key),
                      value: fmt(row.count),
                      swatch: color,
                    })
                  }
                  onPointerLeave={() => setTip(null)}
                  onFocus={() =>
                    setTip({
                      left: cx,
                      top: barY,
                      title: tooltipTitle(row.key),
                      value: fmt(row.count),
                      swatch: color,
                    })
                  }
                  onBlur={() => setTip(null)}
                />
              </g>
            );
          })}
        </svg>
      ) : (
        <div style={{ height: H }} />
      )}
    </div>
  );
}

// ── Highlights (auto-written insights) ───────────────────────────────────

interface Highlight {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  text: React.ReactNode;
}

function buildHighlights(data: AudienceInsights): Highlight[] {
  const t = data.totals;
  const items: Highlight[] = [];

  if (t.total_users > 0) {
    items.push({
      icon: Zap,
      text: (
        <>
          <strong>{pct(t.activated_users, t.total_users)}%</strong> of all users have
          logged at least one workout ({fmt(t.activated_users)} of{" "}
          {fmt(t.total_users)}). This is the north-star activation metric.
        </>
      ),
    });
  }

  const firstWorkoutStep = data.activation_funnel?.find(
    (step) => step.step === "first_workout_completed",
  );
  const secondWorkoutStep = data.activation_funnel?.find(
    (step) => step.step === "second_workout_completed",
  );
  if (firstWorkoutStep && secondWorkoutStep && firstWorkoutStep.count > 0) {
    items.push({
      icon: TrendingUp,
      text: (
        <>
          Of users who log a first workout,{" "}
          <strong>
            {pct(secondWorkoutStep.count, firstWorkoutStep.count)}%
          </strong>{" "}
          come back for a second ({fmt(secondWorkoutStep.count)} of{" "}
          {fmt(firstWorkoutStep.count)}).
        </>
      ),
    });
  }

  if (data.acquisition && t.total_users > 0) {
    items.push({
      icon: Target,
      text: (
        <>
          <strong>{pct(data.acquisition.attributed_users, t.total_users)}%</strong>{" "}
          of signups have creator or referral attribution (
          {fmt(data.acquisition.attributed_users)} attributed ·{" "}
          {fmt(data.acquisition.unattributed_users)} organic).
        </>
      ),
    });
  }

  if (t.active_users_30d > 0) {
    items.push({
      icon: Activity,
      text: (
        <>
          Stickiness is <strong>{pct(t.active_users_7d, t.active_users_30d)}%</strong>{" "}
          — of the {fmt(t.active_users_30d)} users who trained this month,{" "}
          {fmt(t.active_users_7d)} also trained this week.
        </>
      ),
    });
  }

  const topGoal = data.goals[0];
  if (topGoal && t.onboarded_users > 0) {
    items.push({
      icon: Target,
      text: (
        <>
          <strong>{GOAL_LABELS[topGoal.key] ?? titleCase(topGoal.key)}</strong> is the
          #1 goal — picked by {pct(topGoal.count, t.onboarded_users)}% of onboarded
          users.
        </>
      ),
    });
  }

  const peakDay = data.workouts_by_day.reduce(
    (best, row) => (row.count > best.count ? row : best),
    { key: "", count: 0 },
  );
  const peakHour = data.workouts_by_hour.reduce(
    (best, row) => (row.count > best.count ? row : best),
    { key: "", count: 0 },
  );
  if (peakDay.count > 0 && peakHour.count > 0) {
    items.push({
      icon: CalendarClock,
      text: (
        <>
          Training peaks on <strong>{DAY_FULL[peakDay.key] ?? peakDay.key}s</strong>{" "}
          around <strong>{hourLabel(peakHour.key)}</strong> ({data.timezone_label}) —
          plan pushes and drops accordingly.
        </>
      ),
    });
  }

  const committed = data.days_per_week
    .filter((row) => parseInt(row.key, 10) >= 4)
    .reduce((sum, row) => sum + row.count, 0);
  if (t.onboarded_users > 0 && committed > 0) {
    items.push({
      icon: Flame,
      text: (
        <>
          <strong>{pct(committed, t.onboarded_users)}%</strong> plan to train 4+ days a
          week — a high-intent audience.
        </>
      ),
    });
  }

  if (t.total_users > 0 && t.new_users_30d + t.new_users_prev_30d > 0) {
    const delta = t.new_users_30d - t.new_users_prev_30d;
    items.push({
      icon: TrendingUp,
      text: (
        <>
          {fmt(t.new_users_30d)} signups in the last 30 days,{" "}
          <strong className={delta >= 0 ? "text-emerald-300" : "text-red-300"}>
            {delta >= 0 ? "+" : ""}
            {fmt(delta)}
          </strong>{" "}
          vs the 30 days before.
        </>
      ),
    });
  }

  return items.slice(0, 6);
}

// ── Page ─────────────────────────────────────────────────────────────────

export default function AdminAudiencePage() {
  const [data, setData] = useState<AudienceInsights | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // No synchronous setState here: the mount effect relies on the initial
  // isLoading=true, and the Refresh/Retry buttons flip it in their handlers.
  const load = useCallback(async (refresh: boolean) => {
    try {
      const res = await fetch(
        refresh ? `${AUDIENCE_API}?refresh=1` : AUDIENCE_API,
        { cache: "no-store" },
      );
      if (!res.ok) {
        throw new Error(`Audience request failed (${res.status})`);
      }
      const payload = (await res.json()) as AudienceInsights;
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audience data.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const reload = useCallback(
    (refresh: boolean) => {
      setIsLoading(true);
      setError(null);
      void load(refresh);
    },
    [load],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const highlights = useMemo(() => (data ? buildHighlights(data) : []), [data]);

  const t = data?.totals;

  const subscriptionSegments: Segment[] = useMemo(() => {
    if (!data) return [];
    const byKey = new Map(data.subscription_mix.map((row) => [row.key, row.count]));
    const known: Segment[] = SUB_ORDER.map((key) => ({
      key,
      label: SUB_LABELS[key],
      count: byKey.get(key) ?? 0,
      color: SUB_COLORS[key],
    }));
    const other = data.subscription_mix
      .filter((row) => !(SUB_ORDER as readonly string[]).includes(row.key))
      .reduce((sum, row) => sum + row.count, 0);
    if (other > 0) {
      known.push({ key: "other", label: "Other", count: other, color: "#57575f" });
    }
    return known;
  }, [data]);

  const tierSegments: Segment[] = useMemo(() => {
    if (!data) return [];
    return data.engagement_tiers.map((row) => ({
      key: row.key,
      label: TIER_LABELS[row.key] ?? titleCase(row.key),
      count: row.count,
      color: TIER_COLORS[row.key] ?? "#57575f",
    }));
  }, [data]);

  const updatedAt = data
    ? new Date(data.generated_at).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Audience"
        description="Who FitFo's users are and how they train — demographics, engagement, and growth, straight from the app database."
        actions={
          <div className="flex items-center gap-3">
            {updatedAt ? (
              <span className="text-xs text-text-muted">Updated {updatedAt}</span>
            ) : null}
            <button
              type="button"
              onClick={() => reload(true)}
              disabled={isLoading}
              className="flex items-center gap-2 rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
            >
              <RefreshCw size={15} className={isLoading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      {error ? (
        <div className="mt-8 rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-300">
          {error}{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => reload(false)}
          >
            Retry
          </button>
        </div>
      ) : null}

      {!data && isLoading ? (
        <p className="mt-12 text-center text-sm text-text-muted">
          Crunching audience data…
        </p>
      ) : null}

      {data && t ? (
        // Refetch keeps the frame: previous render dims, no skeleton flash.
        <div className={`mt-8 space-y-10 transition-opacity ${isLoading ? "opacity-60" : ""}`}>
          {/* KPI row */}
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatTile
              label="Total users"
              value={compact(t.total_users)}
              delta={t.new_users_30d}
              deltaLabel="last 30 days"
              spark={data.signups_by_week.map((p) => p.count)}
              accent={USERS_HUE}
            />
            <StatTile
              label="New this week"
              value={compact(t.new_users_7d)}
              delta={t.new_users_7d - t.new_users_prev_7d}
              deltaLabel="vs prior week"
            />
            <StatTile
              label="Active this week"
              value={compact(t.active_users_7d)}
              delta={t.active_users_7d - t.active_users_prev_7d}
              deltaLabel="vs prior week"
              sub="users who logged a workout"
            />
            <StatTile
              label="Workouts this week"
              value={compact(t.workouts_7d)}
              delta={t.workouts_7d - t.workouts_prev_7d}
              deltaLabel="vs prior week"
              spark={data.workouts_by_week.map((p) => p.count)}
              accent={WORKOUTS_HUE}
            />
            <StatTile
              label="Paying"
              value={compact(t.paying_users)}
              sub={`${fmt(t.trialing_users)} on trial`}
            />
            <StatTile
              label="Activation"
              value={`${pct(t.activated_users, t.total_users)}%`}
              sub="logged at least 1 workout"
            />
          </section>

          {/* Auto-written insights */}
          {highlights.length > 0 ? (
            <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
              <div className="mb-4 flex items-center gap-2">
                <Sparkles size={15} className="text-primary" />
                <h2 className="text-sm font-medium text-text-primary">Highlights</h2>
              </div>
              <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
                {highlights.map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <li key={index} className="flex items-start gap-2.5 text-sm leading-relaxed text-text-secondary">
                      <Icon size={15} className="mt-0.5 shrink-0 text-text-muted" />
                      <span>{item.text}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {/* Activation funnel + acquisition */}
          {data.activation_funnel?.length ? (
            <section>
              <h2 className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                Activation funnel
              </h2>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card
                  title="Signup → paid"
                  hint="database-backed funnel"
                  table={{
                    columns: ["Step", "Users"],
                    rows: data.activation_funnel.map((step) => [
                      step.label,
                      `${fmt(step.count)} (${step.rate_from_start}%)`,
                    ]),
                  }}
                >
                  <ActivationFunnel steps={data.activation_funnel} />
                </Card>
                {data.acquisition ? (
                  <Card
                    title="Signup sources"
                    hint={`${fmt(data.acquisition.attributed_users)} attributed`}
                    table={{
                      columns: ["Source", "Users"],
                      rows: data.acquisition.channels.map((row) => [
                        ACQUISITION_LABELS[row.key] ?? titleCase(row.key),
                        fmt(row.count),
                      ]),
                    }}
                  >
                    <BarRows
                      rows={data.acquisition.channels}
                      labels={ACQUISITION_LABELS}
                      color={USERS_HUE}
                      total={t.total_users}
                    />
                  </Card>
                ) : null}
              </div>
            </section>
          ) : null}

          {data.acquisition ? (
            <section>
              <h2 className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                Creator attribution
              </h2>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                <Card
                  title="Top referral codes"
                  hint="friend invites at signup"
                  table={{
                    columns: ["Code", "Signups"],
                    rows: data.acquisition.referral_codes.map((row) => [
                      row.key,
                      fmt(row.count),
                    ]),
                  }}
                >
                  <BarRows
                    rows={data.acquisition.referral_codes}
                    color={USERS_HUE}
                    total={data.acquisition.attributed_users || t.total_users}
                  />
                </Card>
                <Card
                  title="Top creator code trials"
                  table={{
                    columns: ["Code", "Users"],
                    rows: data.acquisition.creator_code_trials.map((row) => [
                      row.key,
                      fmt(row.count),
                    ]),
                  }}
                >
                  <BarRows
                    rows={data.acquisition.creator_code_trials}
                    color={USERS_HUE}
                    total={t.total_users}
                  />
                </Card>
                <Card
                  title="Top creator passes"
                  table={{
                    columns: ["Code", "Users"],
                    rows: data.acquisition.creator_passes.map((row) => [
                      row.key,
                      fmt(row.count),
                    ]),
                  }}
                >
                  <BarRows
                    rows={data.acquisition.creator_passes}
                    color={USERS_HUE}
                    total={t.total_users}
                  />
                </Card>
              </div>
            </section>
          ) : null}

          {/* Growth trends */}
          <section className="grid gap-4 lg:grid-cols-2">
            <Card
              title="Signups per week"
              hint="last 12 weeks"
              table={{
                columns: ["Week of", "Signups"],
                rows: data.signups_by_week.map((p) => [weekLabel(p.week_start), fmt(p.count)]),
              }}
            >
              <AreaTrend series={data.signups_by_week} color={USERS_HUE} unit="signups" />
            </Card>
            <Card
              title="Workouts per week"
              hint="last 12 weeks"
              table={{
                columns: ["Week of", "Workouts"],
                rows: data.workouts_by_week.map((p) => [weekLabel(p.week_start), fmt(p.count)]),
              }}
            >
              <AreaTrend series={data.workouts_by_week} color={WORKOUTS_HUE} unit="workouts" />
            </Card>
          </section>

          {/* Who they are */}
          <section>
            <h2 className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
              Who they are
            </h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Card
                title="Goals"
                hint={`${fmt(t.onboarded_users)} onboarded`}
                table={{
                  columns: ["Goal", "Users"],
                  rows: data.goals.map((r) => [GOAL_LABELS[r.key] ?? titleCase(r.key), fmt(r.count)]),
                }}
              >
                <BarRows rows={data.goals} labels={GOAL_LABELS} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
              <Card
                title="Experience level"
                table={{
                  columns: ["Level", "Users"],
                  rows: data.experience_levels.map((r) => [EXPERIENCE_LABELS[r.key] ?? titleCase(r.key), fmt(r.count)]),
                }}
              >
                <BarRows rows={data.experience_levels} labels={EXPERIENCE_LABELS} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
              <Card
                title="Age"
                table={{
                  columns: ["Age", "Users"],
                  rows: data.age_brackets.map((r) => [r.key, fmt(r.count)]),
                }}
              >
                <BarRows rows={data.age_brackets} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
              <Card
                title="Planned training days"
                hint="days per week"
                table={{
                  columns: ["Days / week", "Users"],
                  rows: data.days_per_week.map((r) => [r.key, fmt(r.count)]),
                }}
              >
                <BarRows rows={data.days_per_week} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
              <Card
                title="Training split"
                table={{
                  columns: ["Split", "Users"],
                  rows: data.training_splits.map((r) => [SPLIT_LABELS[r.key] ?? titleCase(r.key), fmt(r.count)]),
                }}
              >
                <BarRows rows={data.training_splits} labels={SPLIT_LABELS} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
              <Card
                title="Sex"
                table={{
                  columns: ["Sex", "Users"],
                  rows: data.sex.map((r) => [SEX_LABELS[r.key] ?? titleCase(r.key), fmt(r.count)]),
                }}
              >
                <BarRows rows={data.sex} labels={SEX_LABELS} color={USERS_HUE} total={t.onboarded_users} />
              </Card>
            </div>
          </section>

          {/* When they train */}
          <section>
            <h2 className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
              When they train
            </h2>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card
                title="Workouts by day"
                hint={`all time · ${data.timezone_label}`}
                table={{
                  columns: ["Day", "Workouts"],
                  rows: data.workouts_by_day.map((r) => [DAY_FULL[r.key] ?? r.key, fmt(r.count)]),
                }}
              >
                <Columns
                  rows={data.workouts_by_day}
                  color={WORKOUTS_HUE}
                  formatLabel={(key) => key}
                  tooltipTitle={(key) => `${DAY_FULL[key] ?? key} (${data.timezone_label})`}
                />
              </Card>
              <Card
                title="Workouts by hour"
                hint={`all time · ${data.timezone_label}`}
                table={{
                  columns: ["Hour", "Workouts"],
                  rows: data.workouts_by_hour.map((r) => [hourLabel(r.key), fmt(r.count)]),
                }}
              >
                <Columns
                  rows={data.workouts_by_hour}
                  color={WORKOUTS_HUE}
                  formatLabel={hourLabel}
                  labelEvery={4}
                  tooltipTitle={(key) => `${hourLabel(key)} (${data.timezone_label})`}
                />
              </Card>
            </div>
          </section>

          {/* Engagement & revenue */}
          <section>
            <h2 className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
              Engagement & revenue
            </h2>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card
                title="Engagement tiers"
                hint="by lifetime workouts"
                table={{
                  columns: ["Tier", "Users"],
                  rows: tierSegments.map((s) => [s.label, fmt(s.count)]),
                }}
              >
                <StackedBar segments={tierSegments} total={t.total_users} />
              </Card>
              <Card
                title="Subscription mix"
                hint="resolved like /admin/users"
                table={{
                  columns: ["Status", "Users"],
                  rows: subscriptionSegments.filter((s) => s.count > 0).map((s) => [s.label, fmt(s.count)]),
                }}
              >
                <StackedBar segments={subscriptionSegments} total={t.total_users} />
              </Card>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
