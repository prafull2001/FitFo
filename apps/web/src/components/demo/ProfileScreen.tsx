"use client";

import { Check, Dumbbell, HeartPulse, X } from "lucide-react";
import { useMemo, useState } from "react";

import type { DemoDashboard } from "@/lib/demoDashboard";
import {
  DEMO_CHECKIN_SERIES,
  DEMO_HISTORY,
  DEMO_NUTRITION_DAYS,
  type DemoHistoryEntry,
} from "@/lib/demoCommunity";

import { COLORS } from "./demoTheme";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "workout", label: "Workouts" },
  { key: "checkin", label: "Check-ins" },
  { key: "nutrition", label: "Nutrition" },
  { key: "cardio", label: "Cardio" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

/**
 * Member profile. This week at a glance with a real weight trend line, then
 * history organized per kind: workouts/cardio as entries, check-ins as trend
 * graphs (weight, mood, satiation, workout quality, sleep), nutrition as
 * per-day hit/miss checkmarks.
 */
export function ProfileScreen({
  dashboard,
  todayEntries,
}: {
  dashboard: DemoDashboard;
  todayEntries: DemoHistoryEntry[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const weekly = dashboard.weekly_progress;
  const doneToday = (kind: DemoHistoryEntry["kind"]) =>
    todayEntries.some((entry) => entry.kind === kind);

  const stats = [
    { label: "Workouts", value: `${4 + (doneToday("workout") ? 1 : 0)} / 5`, accent: COLORS.primary },
    { label: "Check-ins", value: `${6 + (doneToday("checkin") ? 1 : 0)} / 7`, accent: COLORS.success },
    { label: "Nutrition", value: `${weekly?.nutrition_adherence_pct ?? 82}%`, accent: "#FF4D6A" },
    { label: "Cardio", value: `${2 + (doneToday("cardio") ? 1 : 0)} / 3`, accent: "#5B8CFF" },
  ];

  const weights = DEMO_CHECKIN_SERIES.map((p) => p.weight);
  const weightNow = weights[weights.length - 1];
  const weightDelta = Math.round((weightNow - weights[0]) * 10) / 10;

  const feed = useMemo(() => {
    const all = [...todayEntries, ...DEMO_HISTORY];
    if (filter === "all") return all.filter((e) => e.kind !== "checkin" && e.kind !== "nutrition");
    return all.filter((entry) => entry.kind === filter);
  }, [todayEntries, filter]);

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      {/* Identity */}
      <div className="flex items-center gap-3 pt-0.5">
        <span
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-[19px] font-black"
          style={{
            background: "rgba(255,111,34,0.16)",
            border: "1px solid rgba(255,111,34,0.4)",
            color: COLORS.primaryBright,
          }}
        >
          SR
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[22px] font-bold tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
            Sam Rivera
          </h1>
          <p className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            Member since May · 11-week streak
          </p>
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide"
          style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
        >
          Community
        </span>
      </div>

      {/* Weekly overview + weight trend */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
            This week
          </h2>
          <span className="text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
            {weightNow} lb
            <span style={{ color: weightDelta < 0 ? COLORS.success : COLORS.textMuted }}>
              {" "}
              {weightDelta > 0 ? "+" : ""}
              {weightDelta} / 2wk
            </span>
          </span>
        </div>

        <Sparkline
          values={weights}
          color={COLORS.primary}
          height={54}
          firstLabel={DEMO_CHECKIN_SERIES[0].day}
          lastLabel="Today"
        />

        <div className="grid grid-cols-4 gap-2">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="flex flex-col items-center gap-1 rounded-xl px-1 py-2.5"
              style={{ background: COLORS.surfaceMuted }}
            >
              <span className="text-[15px] font-black" style={{ color: stat.accent }}>
                {stat.value}
              </span>
              <span className="text-[10px] font-bold" style={{ color: COLORS.textMuted }}>
                {stat.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* History */}
      <div className="flex flex-col gap-2.5">
        <h2 className="px-0.5 text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
          History
        </h2>

        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {FILTERS.map(({ key, label }) => {
            const active = key === filter;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className="shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors"
                style={{
                  background: active ? "rgba(255,111,34,0.16)" : COLORS.surface,
                  border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                  color: active ? COLORS.primaryBright : COLORS.textSecondary,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        {filter === "checkin" ? (
          <CheckinTrends />
        ) : filter === "nutrition" ? (
          <NutritionDays />
        ) : (
          <div className="flex flex-col gap-2">
            {feed.map((entry) => (
              <HistoryRow key={entry.id} entry={entry} />
            ))}
            {feed.length === 0 ? (
              <p className="py-4 text-center text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                Nothing here yet.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** Check-in history = the trends, not a list: what's moving over the weeks. */
function CheckinTrends() {
  const series = DEMO_CHECKIN_SERIES;
  const graphs = [
    {
      label: "Weigh-ins",
      unit: "lb",
      color: COLORS.primary,
      values: series.map((p) => p.weight),
      fmt: (v: number) => v.toFixed(1),
      betterDown: true,
    },
    {
      label: "Mood",
      unit: "/10",
      color: "#3DDC97",
      values: series.map((p) => p.mood),
      fmt: (v: number) => String(Math.round(v)),
      betterDown: false,
    },
    {
      label: "Satiation (hunger)",
      unit: "/10",
      color: "#FBBF24",
      values: series.map((p) => p.hunger),
      fmt: (v: number) => String(Math.round(v)),
      betterDown: true,
    },
    {
      label: "Workout quality",
      unit: "/10",
      color: "#5B8CFF",
      values: series.map((p) => p.quality),
      fmt: (v: number) => String(Math.round(v)),
      betterDown: false,
    },
    {
      label: "Sleep",
      unit: "h",
      color: "#C084FC",
      values: series.map((p) => p.sleep),
      fmt: (v: number) => v.toFixed(1).replace(/\.0$/, ""),
      betterDown: false,
    },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      {graphs.map((graph) => {
        const latest = graph.values[graph.values.length - 1];
        const delta = latest - graph.values[0];
        const improving = graph.betterDown ? delta < 0 : delta > 0;
        return (
          <div
            key={graph.label}
            className="flex flex-col gap-2 rounded-2xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                {graph.label}
              </span>
              <span className="text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
                {graph.fmt(latest)}
                {graph.unit}
                <span style={{ color: improving ? COLORS.success : COLORS.textMuted }}>
                  {" "}
                  {delta > 0 ? "+" : ""}
                  {graph.fmt(delta)} / 2wk
                </span>
              </span>
            </div>
            <Sparkline
              values={graph.values}
              color={graph.color}
              height={46}
              firstLabel={DEMO_CHECKIN_SERIES[0].day}
              lastLabel="Today"
            />
          </div>
        );
      })}
    </div>
  );
}

/** Nutrition history: per-day hit/miss checkmarks on the numbers. */
function NutritionDays() {
  return (
    <div className="flex flex-col gap-2">
      {DEMO_NUTRITION_DAYS.map((day) => {
        const kcalHit = Math.abs(day.kcal - day.kcalTarget) <= day.kcalTarget * 0.05;
        const proteinHit = day.protein >= day.proteinTarget * 0.95;
        return (
          <div
            key={day.date}
            className="flex items-center gap-3 rounded-[14px] p-3"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span className="w-[86px] shrink-0 text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
              {day.date}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <MetricMark
                hit={kcalHit}
                text={`${day.kcal.toLocaleString()} cal · target ${day.kcalTarget.toLocaleString()}`}
              />
              <MetricMark hit={proteinHit} text={`${day.protein}g protein · target ${day.proteinTarget}g`} />
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-1 text-[10px] font-black"
              style={{
                background: kcalHit && proteinHit ? "rgba(49,196,141,0.14)" : COLORS.surfaceStrong,
                color: kcalHit && proteinHit ? COLORS.success : COLORS.textMuted,
              }}
            >
              {kcalHit && proteinHit ? "On plan" : "Partial"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MetricMark({ hit, text }: { hit: boolean; text: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {hit ? (
        <Check size={12} strokeWidth={3.5} style={{ color: COLORS.success }} className="shrink-0" />
      ) : (
        <X size={12} strokeWidth={3.5} style={{ color: "#8A5050" }} className="shrink-0" />
      )}
      <span className="truncate text-[12px] font-medium" style={{ color: COLORS.textSecondary }}>
        {text}
      </span>
    </span>
  );
}

function HistoryRow({ entry }: { entry: DemoHistoryEntry }) {
  const Icon = entry.kind === "cardio" ? HeartPulse : Dumbbell;
  const accent = entry.kind === "cardio" ? "#5B8CFF" : COLORS.primary;
  return (
    <div
      className="flex items-center gap-3 rounded-[14px] p-3"
      style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
        style={{ background: `${accent}1F` }}
      >
        <Icon size={17} style={{ color: accent }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
          {entry.title}
        </span>
        <span className="block truncate text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
          {entry.meta}
        </span>
      </span>
      <span className="shrink-0 text-right text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
        {entry.date}
      </span>
    </div>
  );
}

/** Smooth area sparkline with end-dot — the "better trend line". */
function Sparkline({
  values,
  color,
  height,
  firstLabel,
  lastLabel,
}: {
  values: number[];
  color: string;
  height: number;
  firstLabel: string;
  lastLabel: string;
}) {
  const width = 300;
  const pad = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (v - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  const [lastX, lastY] = points[points.length - 1];

  return (
    <div className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        preserveAspectRatio="none"
        aria-hidden
      >
        <polygon points={area} fill={color} opacity={0.12} />
        <polyline
          points={line}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={lastX} cy={lastY} r={3.5} fill={color} />
      </svg>
      <div className="flex justify-between">
        <span className="text-[9px] font-bold" style={{ color: "#524B45" }}>
          {firstLabel}
        </span>
        <span className="text-[9px] font-bold" style={{ color: "#524B45" }}>
          {lastLabel}
        </span>
      </div>
    </div>
  );
}
