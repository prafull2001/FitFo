"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  CalendarClock,
  ChevronRight,
  Flame,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
  Users,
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
  activation_intel?: ActivationIntel;
  activity?: Record<AudienceTimeRange, ActivitySnapshot>;
  icp?: IcpProfile;
}

interface ActivityDayPoint {
  key: string;
  label: string;
  count: number;
}

interface ActivitySnapshot {
  workouts: number;
  workouts_prev_period: number;
  active_users: number;
  active_users_prev_period: number;
  signups: number;
  signups_prev_period: number;
  by_hour: KeyCount[];
  by_day: ActivityDayPoint[];
}

interface IcpBestSegment {
  dimension: string;
  key: string;
  label: string;
  activation_rate: number;
  users: number;
}

interface IcpProfile {
  headline: string;
  sample_size: number;
  share_of_users_pct: number;
  share_of_workouts_pct: number;
  avg_workouts: number;
  top_goals: KeyCount[];
  top_experience: KeyCount[];
  top_splits: KeyCount[];
  top_planned_days: KeyCount[];
  top_channels: KeyCount[];
  best_activation_segments: IcpBestSegment[];
  not_icp: ProfileTraits;
  optimize_for: string[];
}

type AudienceTimeRange = "today" | "d7" | "d30" | "all";
type AudienceSection =
  | "overview"
  | "activation"
  | "icp"
  | "activity"
  | "demographics"
  | "acquisition";

const TIME_RANGE_OPTIONS: { key: AudienceTimeRange; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "d7", label: "7D" },
  { key: "d30", label: "30D" },
  { key: "all", label: "All" },
];

const SECTION_NAV: {
  key: Exclude<AudienceSection, "overview">;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: string;
  description: string;
  iconClass: string;
  iconBg: string;
}[] = [
  {
    key: "activation",
    icon: Zap,
    title: "Activation",
    description: "Signup → first workout, leaks, and best segments",
    iconClass: "text-[#5598e7]",
    iconBg: "bg-[#5598e7]/15",
  },
  {
    key: "icp",
    icon: Target,
    title: "Ideal customer profile",
    description: "Who power users are and how to find more",
    iconClass: "text-[#86b6ef]",
    iconBg: "bg-[#86b6ef]/15",
  },
  {
    key: "activity",
    icon: Activity,
    title: "Live activity",
    description: "Workouts today, hourly patterns, and trends",
    iconClass: "text-[#d95926]",
    iconBg: "bg-[#d95926]/15",
  },
  {
    key: "demographics",
    icon: Users,
    title: "Demographics",
    description: "Goals, experience, age, and training split",
    iconClass: "text-[#3987e5]",
    iconBg: "bg-[#3987e5]/15",
  },
  {
    key: "acquisition",
    icon: TrendingUp,
    title: "Acquisition",
    description: "Funnel, referrals, creators, and revenue mix",
    iconClass: "text-[#199e70]",
    iconBg: "bg-[#199e70]/15",
  },
];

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

interface ActivationSegmentRow {
  key: string;
  users: number;
  activated: number;
  activation_rate: number;
}

interface ActivationLeak {
  key: string;
  label: string;
  entered: number;
  converted: number;
  lost: number;
  conversion_rate: number;
}

interface TimeToFirstRow {
  key: string;
  label: string;
  count: number;
}

interface CohortActivationRow {
  week_start: string;
  signups: number;
  activated_within_7d: number;
  activation_rate: number;
}

interface ProfileTraits {
  count: number;
  onboarded_count?: number;
  share_of_users_pct?: number;
  share_of_workouts_pct?: number;
  avg_workouts?: number;
  median_workouts?: number;
  top_goals: KeyCount[];
  top_splits?: KeyCount[];
  top_experience: KeyCount[];
}

interface ActivationIntel {
  north_star: {
    activation_rate: number;
    activated_users: number;
    total_users: number;
    onboarding_rate: number;
    onboarded_users: number;
    onboarded_never_worked_out: number;
    never_onboarded: number;
    median_hours_to_first_workout: number | null;
    pct_first_workout_within_24h: number;
    pct_first_workout_within_7d: number;
    second_workout_rate: number;
  };
  leaks: ActivationLeak[];
  time_to_first_workout: TimeToFirstRow[];
  activation_by_segment: {
    experience: ActivationSegmentRow[];
    goals: ActivationSegmentRow[];
    training_split: ActivationSegmentRow[];
    planned_days: ActivationSegmentRow[];
    acquisition_channel: ActivationSegmentRow[];
  };
  power_users: ProfileTraits;
  never_started: ProfileTraits;
  cohort_activation: CohortActivationRow[];
  engagement_depth: {
    avg_workouts_per_activated_user: number;
    median_workouts_per_activated_user: number;
    workouts_from_power_users: number;
    workouts_from_others: number;
  };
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

function formatHoursToActivate(hours: number | null | undefined): string {
  if (hours == null || hours <= 0) return "—";
  if (hours < 24) return `${Math.round(hours)}h`;
  if (hours < 168) return `${(hours / 24).toFixed(1)}d`;
  return `${Math.round(hours / 24)}d`;
}

function segmentLabel(
  key: string,
  labels?: Record<string, string>,
): string {
  if (labels?.[key]) return labels[key];
  if (/^\d+$/.test(key)) return `${key} days / week`;
  return titleCase(key);
}

function activityPeriodLabel(range: AudienceTimeRange): string {
  switch (range) {
    case "today":
      return "Today";
    case "d7":
      return "Last 7 days";
    case "d30":
      return "Last 30 days";
    default:
      return "All time";
  }
}

function activityDeltaLabel(range: AudienceTimeRange): string {
  switch (range) {
    case "today":
      return "vs yesterday";
    case "d7":
      return "vs prior 7 days";
    case "d30":
      return "vs prior 30 days";
    default:
      return "vs prior 30 days";
  }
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

// ── Activation intelligence ───────────────────────────────────────────────

function ActivationRateBars({
  rows,
  labels,
  minUsers = 0,
}: {
  rows: ActivationSegmentRow[];
  labels?: Record<string, string>;
  minUsers?: number;
}) {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const visible = rows.filter((row) => row.users >= minUsers);
  if (visible.length === 0) return <EmptyNote />;

  return (
    <div className="relative space-y-2.5">
      <ChartTooltip tip={tip} />
      {visible.map((row) => {
        const label = segmentLabel(row.key, labels);
        return (
          <div
            key={row.key}
            tabIndex={0}
            aria-label={`${label}: ${row.activation_rate}% activation (${fmt(row.activated)} of ${fmt(row.users)})`}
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
                value: `${row.activation_rate}% · ${fmt(row.activated)}/${fmt(row.users)}`,
                swatch: FUNNEL_HUE,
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
                value: `${row.activation_rate}% · ${fmt(row.activated)}/${fmt(row.users)}`,
                swatch: FUNNEL_HUE,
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
                  width: `${Math.max(row.activation_rate, row.activated > 0 ? 1.5 : 0)}%`,
                  backgroundColor: FUNNEL_HUE,
                }}
              />
            </span>
            <span className="w-14 shrink-0 text-right text-xs tabular-nums text-text-primary">
              {row.activation_rate}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

function LeakTable({ leaks }: { leaks: ActivationLeak[] }) {
  if (leaks.length === 0) return <EmptyNote />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[11px] text-text-muted">
            <th className="pb-2 font-medium">Step</th>
            <th className="pb-2 text-right font-medium">Entered</th>
            <th className="pb-2 text-right font-medium">Converted</th>
            <th className="pb-2 text-right font-medium">Lost</th>
            <th className="pb-2 text-right font-medium">Rate</th>
          </tr>
        </thead>
        <tbody>
          {leaks.map((leak) => (
            <tr key={leak.key} className="border-t border-border-soft/60">
              <td className="py-2 text-text-secondary">{leak.label}</td>
              <td className="py-2 text-right tabular-nums text-text-primary">
                {fmt(leak.entered)}
              </td>
              <td className="py-2 text-right tabular-nums text-text-primary">
                {fmt(leak.converted)}
              </td>
              <td className="py-2 text-right tabular-nums text-red-300">
                {fmt(leak.lost)}
              </td>
              <td className="py-2 text-right tabular-nums text-text-primary">
                {leak.conversion_rate}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProfileTraitsCard({
  profile,
  accent,
  goalLabels,
  splitLabels,
  experienceLabels,
}: {
  profile: ProfileTraits;
  accent: string;
  goalLabels: Record<string, string>;
  splitLabels: Record<string, string>;
  experienceLabels: Record<string, string>;
}) {
  if (profile.count <= 0) return <EmptyNote />;

  const statLine = [
    profile.share_of_users_pct != null
      ? `${profile.share_of_users_pct}% of users`
      : null,
    profile.share_of_workouts_pct != null
      ? `${profile.share_of_workouts_pct}% of workouts`
      : null,
    profile.avg_workouts != null ? `avg ${profile.avg_workouts} workouts` : null,
    profile.onboarded_count != null
      ? `${fmt(profile.onboarded_count)} onboarded`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const traitList = (
    items: KeyCount[],
    labels?: Record<string, string>,
  ) =>
    items.length > 0 ? (
      <ul className="mt-2 space-y-1">
        {items.map((row) => (
          <li
            key={row.key}
            className="flex items-center justify-between gap-2 text-xs text-text-secondary"
          >
            <span>{labels?.[row.key] ?? titleCase(row.key)}</span>
            <span className="tabular-nums text-text-primary">{fmt(row.count)}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="mt-2 text-xs text-text-muted">No onboarding data yet.</p>
    );

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
          Total users
        </p>
        <p className="text-lg font-semibold tabular-nums" style={{ color: accent }}>
          {fmt(profile.count)}
        </p>
      </div>
      {statLine ? <p className="mt-1 text-[11px] text-text-muted">{statLine}</p> : null}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
            Top goals
          </p>
          {traitList(profile.top_goals, goalLabels)}
        </div>
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
            Experience
          </p>
          {traitList(profile.top_experience, experienceLabels)}
        </div>
      </div>
      {profile.top_splits && profile.top_splits.length > 0 ? (
        <div className="mt-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
            Top splits
          </p>
          {traitList(profile.top_splits, splitLabels)}
        </div>
      ) : null}
    </div>
  );
}

function CohortActivationChart({ rows }: { rows: CohortActivationRow[] }) {
  const { ref, width } = useMeasuredWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const visible = rows.filter((row) => row.signups > 0);
  const H = 190;
  const PAD = { top: 12, right: 16, bottom: 24, left: 34 };
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = H - PAD.top - PAD.bottom;
  const max = 100;

  const x = (i: number) =>
    PAD.left +
    (visible.length > 1 ? (i / (visible.length - 1)) * plotW : plotW / 2);
  const y = (rate: number) => PAD.top + plotH - (rate / max) * plotH;

  const linePath = visible
    .map((row, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(row.activation_rate).toFixed(1)}`)
    .join(" ");

  const handleMove = useCallback(
    (event: React.PointerEvent<SVGRectElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const idx =
        visible.length > 1
          ? Math.round((px / Math.max(plotW, 1)) * (visible.length - 1))
          : 0;
      setHover(Math.max(0, Math.min(visible.length - 1, idx)));
    },
    [plotW, visible.length],
  );

  const tip: TooltipState | null =
    hover !== null && visible[hover]
      ? {
          left: x(hover),
          top: y(visible[hover].activation_rate),
          title: `Week of ${weekLabel(visible[hover].week_start)}`,
          value: `${visible[hover].activation_rate}% · ${fmt(visible[hover].activated_within_7d)}/${fmt(visible[hover].signups)} in 7d`,
          swatch: FUNNEL_HUE,
        }
      : null;

  if (visible.length === 0) return <EmptyNote />;

  return (
    <div ref={ref} className="relative">
      <ChartTooltip tip={tip} />
      {width > 0 ? (
        <svg width={width} height={H} role="img" aria-label="7-day activation rate by signup week">
          {[0, 25, 50, 75, 100].map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? INK.axis : INK.grid}
                strokeWidth={1}
              />
              <text
                x={PAD.left - 6}
                y={y(tick) + 3}
                textAnchor="end"
                fontSize={10}
                fill={INK.muted}
              >
                {tick}%
              </text>
            </g>
          ))}
          {visible.map((row, i) =>
            i % 2 === 0 ? (
              <text
                key={row.week_start}
                x={x(i)}
                y={H - 8}
                textAnchor="middle"
                fontSize={10}
                fill={INK.muted}
              >
                {weekLabel(row.week_start)}
              </text>
            ) : null,
          )}
          <path
            d={linePath}
            fill="none"
            stroke={FUNNEL_HUE}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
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
                cy={y(visible[hover].activation_rate)}
                r={4}
                fill={FUNNEL_HUE}
                stroke={INK.surface}
                strokeWidth={2}
              />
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

// ── Highlights (auto-written insights) ───────────────────────────────────

interface Highlight {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  text: React.ReactNode;
}

function buildHighlights(data: AudienceInsights): Highlight[] {
  const t = data.totals;
  const intel = data.activation_intel;
  const items: Highlight[] = [];

  if (t.total_users > 0) {
    items.push({
      icon: Zap,
      text: (
        <>
          <strong>{pct(t.activated_users, t.total_users)}%</strong> of all users have
          logged at least one workout ({fmt(t.activated_users)} of{" "}
          {fmt(t.total_users)}). This is the north-star activation metric — optimize
          everything for this.
        </>
      ),
    });
  }

  if (intel) {
    const topLeak = intel.leaks[0];
    if (topLeak && topLeak.lost > 0) {
      items.push({
        icon: Target,
        text: (
          <>
            Biggest leak: <strong>{topLeak.label}</strong> — {fmt(topLeak.lost)} users
            lost ({topLeak.conversion_rate}% convert). Fix this step first.
          </>
        ),
      });
    }

    if (intel.north_star.onboarded_never_worked_out > 0) {
      items.push({
        icon: Activity,
        text: (
          <>
            <strong>{fmt(intel.north_star.onboarded_never_worked_out)}</strong> users
            finished onboarding but never logged a workout — the plan → first session
            handoff is broken.
          </>
        ),
      });
    }

    if (intel.north_star.never_onboarded > 0) {
      items.push({
        icon: Users,
        text: (
          <>
            <strong>{fmt(intel.north_star.never_onboarded)}</strong> signed up but never
            finished onboarding ({intel.north_star.onboarding_rate}% onboarding rate).
          </>
        ),
      });
    }

    const expRows = intel.activation_by_segment.experience.filter(
      (row) => row.users >= 50,
    );
    if (expRows.length >= 2) {
      const best = expRows[0];
      const worst = expRows[expRows.length - 1];
      if (best.activation_rate !== worst.activation_rate) {
        items.push({
          icon: TrendingUp,
          text: (
            <>
              <strong>
                {EXPERIENCE_LABELS[best.key] ?? titleCase(best.key)}
              </strong>{" "}
              activates at {best.activation_rate}% vs{" "}
              <strong>
                {EXPERIENCE_LABELS[worst.key] ?? titleCase(worst.key)}
              </strong>{" "}
              at {worst.activation_rate}% — tailor onboarding and first workout for
              the weaker segment.
            </>
          ),
        });
      }
    }

    const channelRows = intel.activation_by_segment.acquisition_channel.filter(
      (row) => row.users >= 50,
    );
    if (channelRows.length >= 2) {
      const best = channelRows[0];
      const worst = channelRows[channelRows.length - 1];
      if (best.activation_rate !== worst.activation_rate) {
        items.push({
          icon: Target,
          text: (
            <>
              Best channel:{" "}
              <strong>
                {ACQUISITION_LABELS[best.key] ?? titleCase(best.key)}
              </strong>{" "}
              ({best.activation_rate}% activation). Weakest:{" "}
              <strong>
                {ACQUISITION_LABELS[worst.key] ?? titleCase(worst.key)}
              </strong>{" "}
              ({worst.activation_rate}%).
            </>
          ),
        });
      }
    }

    if (intel.power_users.count > 0) {
      items.push({
        icon: Flame,
        text: (
          <>
            <strong>{intel.power_users.share_of_users_pct}%</strong> are power users
            (10+ workouts) but log{" "}
            <strong>{intel.power_users.share_of_workouts_pct}%</strong> of all workouts
            — a tiny core drives most training volume.
          </>
        ),
      });
    }

    if (intel.north_star.median_hours_to_first_workout != null) {
      items.push({
        icon: CalendarClock,
        text: (
          <>
            Median time to first workout:{" "}
            <strong>
              {formatHoursToActivate(intel.north_star.median_hours_to_first_workout)}
            </strong>
            . <strong>{intel.north_star.pct_first_workout_within_24h}%</strong> of all
            signups activate within 24h;{" "}
            <strong>{intel.north_star.pct_first_workout_within_7d}%</strong> within 7
            days.
          </>
        ),
      });
    }

    const cohorts = intel.cohort_activation.filter((row) => row.signups >= 20);
    if (cohorts.length >= 2) {
      const latest = cohorts[cohorts.length - 1];
      const prev = cohorts[cohorts.length - 2];
      const delta = latest.activation_rate - prev.activation_rate;
      items.push({
        icon: TrendingUp,
        text: (
          <>
            Latest signup cohort ({weekLabel(latest.week_start)}):{" "}
            <strong>{latest.activation_rate}%</strong> activated within 7 days
            {delta !== 0 ? (
              <>
                {" "}
                (
                <strong className={delta >= 0 ? "text-emerald-300" : "text-red-300"}>
                  {delta >= 0 ? "+" : ""}
                  {delta} pts
                </strong>{" "}
                vs prior week)
              </>
            ) : null}
            .
          </>
        ),
      });
    }

    if (intel.north_star.second_workout_rate > 0 && t.activated_users > 0) {
      items.push({
        icon: TrendingUp,
        text: (
          <>
            Of activated users, <strong>{intel.north_star.second_workout_rate}%</strong>{" "}
            log a second workout — retention after activation matters too.
          </>
        ),
      });
    }
  } else {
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
  }

  return items.slice(0, 8);
}

function AudienceSectionHeader({
  title,
  onBack,
  timeRange,
  onTimeRangeChange,
  showTimeRange = false,
}: {
  title: string;
  onBack: () => void;
  timeRange?: AudienceTimeRange;
  onTimeRangeChange?: (range: AudienceTimeRange) => void;
  showTimeRange?: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
        >
          <ArrowLeft size={16} />
          Audience
        </button>
        <h2 className="text-base font-semibold text-text-primary">{title}</h2>
      </div>
      {showTimeRange && timeRange && onTimeRangeChange ? (
        <div className="flex gap-0.5 rounded-xl border border-border-soft bg-surface/60 p-1">
          {TIME_RANGE_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => onTimeRangeChange(option.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                timeRange === option.key
                  ? "bg-surface-raised text-text-primary shadow-sm"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AudienceHub({
  totals,
  todaySnap,
  activationRate,
  onOpenSection,
}: {
  totals: AudienceTotals;
  todaySnap?: ActivitySnapshot;
  activationRate: number;
  onOpenSection: (section: Exclude<AudienceSection, "overview">) => void;
}) {
  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label="Total users"
          value={compact(totals.total_users)}
          delta={totals.new_users_7d}
          deltaLabel="new this week"
          accent={USERS_HUE}
        />
        <StatTile
          label="Workouts today"
          value={compact(todaySnap?.workouts ?? 0)}
          delta={
            todaySnap
              ? todaySnap.workouts - todaySnap.workouts_prev_period
              : undefined
          }
          deltaLabel="vs yesterday"
          accent={WORKOUTS_HUE}
        />
        <StatTile
          label="Active today"
          value={compact(todaySnap?.active_users ?? 0)}
          sub="logged a workout"
        />
        <StatTile
          label="Activation"
          value={`${activationRate}%`}
          sub="signup → first workout"
          accent={FUNNEL_HUE}
        />
      </section>

      <section className="grid gap-2">
        {SECTION_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onOpenSection(item.key)}
              className="flex w-full items-center gap-3 rounded-2xl border border-border-soft bg-surface/60 p-4 text-left transition hover:bg-surface-muted"
            >
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.iconBg}`}
              >
                <Icon size={20} className={item.iconClass} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-text-muted">
                  {item.description}
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-text-muted" />
            </button>
          );
        })}
      </section>
    </div>
  );
}

function IcpPanel({
  icp,
  totalUsers,
}: {
  icp: IcpProfile;
  totalUsers: number;
}) {
  return (
    <div className="space-y-6">
      <p className="text-sm leading-relaxed text-text-secondary">{icp.headline}</p>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label="Power users"
          value={compact(icp.sample_size)}
          sub={`${icp.share_of_users_pct}% of ${fmt(totalUsers)} users`}
          accent={TIER_COLORS.power}
        />
        <StatTile
          label="Share of workouts"
          value={`${icp.share_of_workouts_pct}%`}
          sub="logged by power users"
          accent={WORKOUTS_HUE}
        />
        <StatTile
          label="Avg workouts"
          value={String(icp.avg_workouts)}
          sub="per power user"
        />
        <StatTile
          label="Best segments"
          value={String(icp.best_activation_segments.length)}
          sub="50+ users, ranked by activation"
        />
      </section>

      {icp.optimize_for.length > 0 ? (
        <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
          <h3 className="text-sm font-medium text-text-primary">Optimize for</h3>
          <ul className="mt-3 grid gap-2 md:grid-cols-2">
            {icp.optimize_for.map((line) => (
              <li
                key={line}
                className="flex items-start gap-2 text-sm leading-relaxed text-text-secondary"
              >
                <Sparkles size={14} className="mt-0.5 shrink-0 text-primary" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-4 lg:grid-cols-2">
        <Card title="ICP traits" hint="power users (10+ workouts)">
          <ProfileTraitsCard
            profile={{
              count: icp.sample_size,
              share_of_users_pct: icp.share_of_users_pct,
              share_of_workouts_pct: icp.share_of_workouts_pct,
              avg_workouts: icp.avg_workouts,
              top_goals: icp.top_goals,
              top_splits: icp.top_splits,
              top_experience: icp.top_experience,
            }}
            accent={TIER_COLORS.power}
            goalLabels={GOAL_LABELS}
            splitLabels={SPLIT_LABELS}
            experienceLabels={EXPERIENCE_LABELS}
          />
          {icp.top_planned_days.length > 0 ? (
            <div className="mt-4 border-t border-border-soft pt-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
                Planned days / week
              </p>
              <BarRows
                rows={icp.top_planned_days}
                color={TIER_COLORS.power}
                total={icp.sample_size}
              />
            </div>
          ) : null}
          {icp.top_channels.length > 0 ? (
            <div className="mt-4 border-t border-border-soft pt-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
                Acquisition channels
              </p>
              <BarRows
                rows={icp.top_channels}
                labels={ACQUISITION_LABELS}
                color={USERS_HUE}
                total={icp.sample_size}
              />
            </div>
          ) : null}
        </Card>
        <Card title="Not ICP" hint="never started (0 workouts)">
          <ProfileTraitsCard
            profile={icp.not_icp}
            accent={TIER_COLORS.never_started}
            goalLabels={GOAL_LABELS}
            splitLabels={SPLIT_LABELS}
            experienceLabels={EXPERIENCE_LABELS}
          />
        </Card>
      </section>

      {icp.best_activation_segments.length > 0 ? (
        <section>
          <Card
            title="Best activation segments"
            hint="segments with 50+ users"
            table={{
              columns: ["Segment", "Activation"],
              rows: icp.best_activation_segments.map((row) => [
                row.label,
                `${row.activation_rate}% (${fmt(row.users)} users)`,
              ]),
            }}
          >
            <ActivationRateBars
              rows={icp.best_activation_segments.map((row) => ({
                key: row.key,
                users: row.users,
                activated: Math.round((row.activation_rate / 100) * row.users),
                activation_rate: row.activation_rate,
              }))}
            />
          </Card>
        </section>
      ) : null}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────

export default function AdminAudiencePage() {
  const [data, setData] = useState<AudienceInsights | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState<AudienceTimeRange>("today");
  const [section, setSection] = useState<AudienceSection>("overview");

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

  const activitySnap = useMemo(
    () => data?.activity?.[timeRange],
    [data, timeRange],
  );

  const todaySnap = useMemo(() => data?.activity?.today, [data]);

  const activityDayLabels = useMemo(() => {
    if (!activitySnap?.by_day?.length) return {};
    return Object.fromEntries(
      activitySnap.by_day.map((row) => [row.key, row.label]),
    );
  }, [activitySnap]);

  const t = data?.totals;

  const activationRate =
    data?.activation_intel?.north_star.activation_rate ??
    (t ? pct(t.activated_users, t.total_users) : 0);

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
        description="Who activates, who sticks, and what's happening today."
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
          {section === "overview" ? (
            <AudienceHub
              totals={t}
              todaySnap={todaySnap}
              activationRate={activationRate}
              onOpenSection={setSection}
            />
          ) : null}

          {section === "activation" && data.activation_intel ? (
            <>
              <AudienceSectionHeader
                title="Activation"
                onBack={() => setSection("overview")}
              />
              {highlights.length > 0 ? (
                <section className="mb-8 rounded-2xl border border-border-soft bg-surface/60 p-5">
                  <div className="mb-3 flex items-center gap-2">
                    <Sparkles size={15} className="text-primary" />
                    <h3 className="text-sm font-medium text-text-primary">Highlights</h3>
                  </div>
                  <ul className="space-y-2">
                    {highlights.slice(0, 4).map((item, index) => {
                      const Icon = item.icon;
                      return (
                        <li
                          key={index}
                          className="flex items-start gap-2.5 text-sm leading-relaxed text-text-secondary"
                        >
                          <Icon size={15} className="mt-0.5 shrink-0 text-text-muted" />
                          <span>{item.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
              <section>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                  <StatTile
                    label="Activation rate"
                    value={`${data.activation_intel.north_star.activation_rate}%`}
                    sub={`${fmt(data.activation_intel.north_star.activated_users)} of ${fmt(data.activation_intel.north_star.total_users)}`}
                    accent={FUNNEL_HUE}
                  />
                  <StatTile
                    label="Onboarding rate"
                    value={`${data.activation_intel.north_star.onboarding_rate}%`}
                    sub={`${fmt(data.activation_intel.north_star.onboarded_users)} onboarded`}
                  />
                  <StatTile
                    label="Onboarded, no workout"
                    value={compact(data.activation_intel.north_star.onboarded_never_worked_out)}
                    sub="finished onboarding, 0 workouts"
                  />
                  <StatTile
                    label="Median time to activate"
                    value={formatHoursToActivate(
                      data.activation_intel.north_star.median_hours_to_first_workout,
                    )}
                    sub="signup → first workout"
                  />
                  <StatTile
                    label="Activate in 7 days"
                    value={`${data.activation_intel.north_star.pct_first_workout_within_7d}%`}
                    sub={`${data.activation_intel.north_star.pct_first_workout_within_24h}% within 24h`}
                  />
                  <StatTile
                    label="Second workout rate"
                    value={`${data.activation_intel.north_star.second_workout_rate}%`}
                    sub="of activated users"
                  />
                </div>
              </section>

              <section className="grid gap-4 lg:grid-cols-2">
                <Card
                  title="Where users leak"
                  hint="sorted by users lost"
                  table={{
                    columns: ["Step", "Lost"],
                    rows: data.activation_intel.leaks.map((leak) => [
                      leak.label,
                      `${fmt(leak.lost)} (${leak.conversion_rate}% convert)`,
                    ]),
                  }}
                >
                  <LeakTable leaks={data.activation_intel.leaks} />
                </Card>
                <Card
                  title="Time to first workout"
                  hint="from signup"
                  table={{
                    columns: ["Window", "Users"],
                    rows: data.activation_intel.time_to_first_workout.map((row) => [
                      row.label,
                      fmt(row.count),
                    ]),
                  }}
                >
                  <BarRows
                    rows={data.activation_intel.time_to_first_workout.map((row) => ({
                      key: row.key,
                      count: row.count,
                    }))}
                    labels={Object.fromEntries(
                      data.activation_intel.time_to_first_workout.map((row) => [
                        row.key,
                        row.label,
                      ]),
                    )}
                    color={FUNNEL_HUE}
                    total={t.total_users}
                  />
                </Card>
              </section>

              <section className="grid gap-4 lg:grid-cols-2">
                <Card title="Power users" hint="10+ lifetime workouts">
                  <ProfileTraitsCard
                    profile={data.activation_intel.power_users}
                    accent={TIER_COLORS.power}
                    goalLabels={GOAL_LABELS}
                    splitLabels={SPLIT_LABELS}
                    experienceLabels={EXPERIENCE_LABELS}
                  />
                </Card>
                <Card title="Never started" hint="0 lifetime workouts">
                  <ProfileTraitsCard
                    profile={data.activation_intel.never_started}
                    accent={TIER_COLORS.never_started}
                    goalLabels={GOAL_LABELS}
                    splitLabels={SPLIT_LABELS}
                    experienceLabels={EXPERIENCE_LABELS}
                  />
                </Card>
              </section>

              <section className="grid gap-4 lg:grid-cols-2">
                <Card
                  title="7-day activation by signup week"
                  hint="last 8 cohorts"
                  table={{
                    columns: ["Week", "7d activation"],
                    rows: data.activation_intel.cohort_activation.map((row) => [
                      weekLabel(row.week_start),
                      `${row.activation_rate}% (${fmt(row.activated_within_7d)}/${fmt(row.signups)})`,
                    ]),
                  }}
                >
                  <CohortActivationChart rows={data.activation_intel.cohort_activation} />
                </Card>
                <Card
                  title="Engagement depth"
                  hint="among activated users"
                  table={{
                    columns: ["Metric", "Value"],
                    rows: [
                      [
                        "Avg workouts / activated user",
                        String(data.activation_intel.engagement_depth.avg_workouts_per_activated_user),
                      ],
                      [
                        "Median workouts / activated user",
                        String(data.activation_intel.engagement_depth.median_workouts_per_activated_user),
                      ],
                      [
                        "Workouts from power users",
                        fmt(data.activation_intel.engagement_depth.workouts_from_power_users),
                      ],
                      [
                        "Workouts from everyone else",
                        fmt(data.activation_intel.engagement_depth.workouts_from_others),
                      ],
                    ],
                  }}
                >
                  <StackedBar
                    segments={[
                      {
                        key: "power",
                        label: "Power users (10+)",
                        count: data.activation_intel.engagement_depth.workouts_from_power_users,
                        color: TIER_COLORS.power,
                      },
                      {
                        key: "others",
                        label: "Everyone else",
                        count: data.activation_intel.engagement_depth.workouts_from_others,
                        color: TIER_COLORS.sampled,
                      },
                    ]}
                    total={
                      data.activation_intel.engagement_depth.workouts_from_power_users +
                      data.activation_intel.engagement_depth.workouts_from_others
                    }
                  />
                </Card>
              </section>

              <section>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  <Card
                    title="By experience"
                    hint="activation rate"
                    table={{
                      columns: ["Segment", "Rate"],
                      rows: data.activation_intel.activation_by_segment.experience.map(
                        (row) => [
                          EXPERIENCE_LABELS[row.key] ?? titleCase(row.key),
                          `${row.activation_rate}% (${fmt(row.activated)}/${fmt(row.users)})`,
                        ],
                      ),
                    }}
                  >
                    <ActivationRateBars
                      rows={data.activation_intel.activation_by_segment.experience}
                      labels={EXPERIENCE_LABELS}
                    />
                  </Card>
                  <Card
                    title="By acquisition channel"
                    table={{
                      columns: ["Channel", "Rate"],
                      rows: data.activation_intel.activation_by_segment.acquisition_channel.map(
                        (row) => [
                          ACQUISITION_LABELS[row.key] ?? titleCase(row.key),
                          `${row.activation_rate}% (${fmt(row.activated)}/${fmt(row.users)})`,
                        ],
                      ),
                    }}
                  >
                    <ActivationRateBars
                      rows={data.activation_intel.activation_by_segment.acquisition_channel}
                      labels={ACQUISITION_LABELS}
                    />
                  </Card>
                  <Card
                    title="By goal"
                    table={{
                      columns: ["Goal", "Rate"],
                      rows: data.activation_intel.activation_by_segment.goals.map((row) => [
                        GOAL_LABELS[row.key] ?? titleCase(row.key),
                        `${row.activation_rate}% (${fmt(row.activated)}/${fmt(row.users)})`,
                      ]),
                    }}
                  >
                    <ActivationRateBars
                      rows={data.activation_intel.activation_by_segment.goals}
                      labels={GOAL_LABELS}
                    />
                  </Card>
                  <Card
                    title="By training split"
                    table={{
                      columns: ["Split", "Rate"],
                      rows: data.activation_intel.activation_by_segment.training_split.map(
                        (row) => [
                          SPLIT_LABELS[row.key] ?? titleCase(row.key),
                          `${row.activation_rate}% (${fmt(row.activated)}/${fmt(row.users)})`,
                        ],
                      ),
                    }}
                  >
                    <ActivationRateBars
                      rows={data.activation_intel.activation_by_segment.training_split}
                      labels={SPLIT_LABELS}
                    />
                  </Card>
                  <Card
                    title="By planned days / week"
                    table={{
                      columns: ["Days", "Rate"],
                      rows: data.activation_intel.activation_by_segment.planned_days.map(
                        (row) => [
                          `${row.key} days`,
                          `${row.activation_rate}% (${fmt(row.activated)}/${fmt(row.users)})`,
                        ],
                      ),
                    }}
                  >
                    <ActivationRateBars
                      rows={data.activation_intel.activation_by_segment.planned_days}
                    />
                  </Card>
                </div>
              </section>
            </>
          ) : null}

          {section === "icp" && data.icp ? (
            <>
              <AudienceSectionHeader
                title="Ideal customer profile"
                onBack={() => setSection("overview")}
              />
              <IcpPanel icp={data.icp} totalUsers={t.total_users} />
            </>
          ) : null}

          {section === "activity" && activitySnap ? (
            <section className="space-y-6">
              <AudienceSectionHeader
                title="Live activity"
                onBack={() => setSection("overview")}
                timeRange={timeRange}
                onTimeRangeChange={setTimeRange}
                showTimeRange
              />
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <StatTile
                  label="Workouts"
                  value={compact(activitySnap.workouts)}
                  delta={activitySnap.workouts - activitySnap.workouts_prev_period}
                  deltaLabel={activityDeltaLabel(timeRange)}
                  accent={WORKOUTS_HUE}
                />
                <StatTile
                  label="Active users"
                  value={compact(activitySnap.active_users)}
                  delta={activitySnap.active_users - activitySnap.active_users_prev_period}
                  deltaLabel={activityDeltaLabel(timeRange)}
                />
                <StatTile
                  label="Signups"
                  value={compact(activitySnap.signups)}
                  delta={activitySnap.signups - activitySnap.signups_prev_period}
                  deltaLabel={activityDeltaLabel(timeRange)}
                  accent={USERS_HUE}
                />
                <StatTile
                  label="Timezone"
                  value={data.timezone_label}
                  sub="charts use Eastern wall clock"
                />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card
                  title={
                    timeRange === "today"
                      ? "Workouts by hour"
                      : timeRange === "all"
                        ? "Workouts per week"
                        : "Workouts by day"
                  }
                  hint={data.timezone_label}
                  table={{
                    columns: ["Period", "Workouts"],
                    rows:
                      timeRange === "today"
                        ? activitySnap.by_hour.map((row) => [
                            hourLabel(row.key),
                            fmt(row.count),
                          ])
                        : timeRange === "all"
                          ? data.workouts_by_week.map((row) => [
                              weekLabel(row.week_start),
                              fmt(row.count),
                            ])
                          : activitySnap.by_day.map((row) => [row.label, fmt(row.count)]),
                  }}
                >
                  {timeRange === "today" ? (
                    <Columns
                      rows={activitySnap.by_hour}
                      color={WORKOUTS_HUE}
                      formatLabel={hourLabel}
                      labelEvery={2}
                      tooltipTitle={(key) => `${hourLabel(key)} (${data.timezone_label})`}
                    />
                  ) : timeRange === "all" ? (
                    <AreaTrend
                      series={data.workouts_by_week}
                      color={WORKOUTS_HUE}
                      unit="workouts"
                    />
                  ) : (
                    <Columns
                      rows={activitySnap.by_day.map((row) => ({
                        key: row.key,
                        count: row.count,
                      }))}
                      color={WORKOUTS_HUE}
                      formatLabel={(key) => activityDayLabels[key] ?? key}
                      labelEvery={timeRange === "d30" ? 4 : 1}
                      tooltipTitle={(key) =>
                        `${activityDayLabels[key] ?? key} (${data.timezone_label})`
                      }
                    />
                  )}
                </Card>
                {timeRange === "all" ? (
                  <Card
                    title="Workouts by hour"
                    hint={`all time · ${data.timezone_label}`}
                    table={{
                      columns: ["Hour", "Workouts"],
                      rows: activitySnap.by_hour.map((row) => [
                        hourLabel(row.key),
                        fmt(row.count),
                      ]),
                    }}
                  >
                    <Columns
                      rows={activitySnap.by_hour}
                      color={WORKOUTS_HUE}
                      formatLabel={hourLabel}
                      labelEvery={4}
                      tooltipTitle={(key) => `${hourLabel(key)} (${data.timezone_label})`}
                    />
                  </Card>
                ) : timeRange === "today" ? (
                  <Card
                    title="Signups today"
                    hint="new accounts"
                    table={{
                      columns: ["Metric", "Count"],
                      rows: [["Signups", fmt(activitySnap.signups)]],
                    }}
                  >
                    <p className="py-8 text-center text-3xl font-semibold tabular-nums text-text-primary">
                      {fmt(activitySnap.signups)}
                    </p>
                  </Card>
                ) : (
                  <Card
                    title="Workouts by hour"
                    hint={`${activityPeriodLabel(timeRange)} · ${data.timezone_label}`}
                    table={{
                      columns: ["Hour", "Workouts"],
                      rows: activitySnap.by_hour.map((row) => [
                        hourLabel(row.key),
                        fmt(row.count),
                      ]),
                    }}
                  >
                    <Columns
                      rows={activitySnap.by_hour}
                      color={WORKOUTS_HUE}
                      formatLabel={hourLabel}
                      labelEvery={4}
                      tooltipTitle={(key) => `${hourLabel(key)} (${data.timezone_label})`}
                    />
                  </Card>
                )}
              </div>
              <section className="grid gap-4 lg:grid-cols-2">
                <Card
                  title="Signups per week"
                  hint="last 12 weeks"
                  table={{
                    columns: ["Week of", "Signups"],
                    rows: data.signups_by_week.map((p) => [
                      weekLabel(p.week_start),
                      fmt(p.count),
                    ]),
                  }}
                >
                  <AreaTrend series={data.signups_by_week} color={USERS_HUE} unit="signups" />
                </Card>
                <Card
                  title="Workouts per week"
                  hint="last 12 weeks"
                  table={{
                    columns: ["Week of", "Workouts"],
                    rows: data.workouts_by_week.map((p) => [
                      weekLabel(p.week_start),
                      fmt(p.count),
                    ]),
                  }}
                >
                  <AreaTrend series={data.workouts_by_week} color={WORKOUTS_HUE} unit="workouts" />
                </Card>
              </section>
            </section>
          ) : null}

          {section === "acquisition" ? (
          <>
              <AudienceSectionHeader
                title="Acquisition"
                onBack={() => setSection("overview")}
              />
          {/* Activation funnel + acquisition */}
          {data.activation_funnel?.length ? (
            <section>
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

          <section>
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
          </>
          ) : null}

          {section === "demographics" ? (
          <>
              <AudienceSectionHeader
                title="Demographics"
                onBack={() => setSection("overview")}
              />
          {/* Who they are */}
          <section>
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
          </>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
