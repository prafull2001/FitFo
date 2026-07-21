"use client";

import { CheckCheck, Dumbbell, Flame, HeartPulse } from "lucide-react";
import { useMemo, useState } from "react";

import type { DemoDashboard } from "@/lib/demoDashboard";
import { DEMO_HISTORY, type DemoHistoryEntry } from "@/lib/demoCommunity";

import { COLORS } from "./demoTheme";

const KIND_META: Record<
  DemoHistoryEntry["kind"],
  { label: string; Icon: typeof Dumbbell; accent: string }
> = {
  workout: { label: "Workout", Icon: Dumbbell, accent: COLORS.primary },
  checkin: { label: "Check-in", Icon: CheckCheck, accent: COLORS.success },
  nutrition: { label: "Nutrition", Icon: Flame, accent: "#FF4D6A" },
  cardio: { label: "Cardio", Icon: HeartPulse, accent: "#5B8CFF" },
};

const FILTERS: { key: "all" | DemoHistoryEntry["kind"]; label: string }[] = [
  { key: "all", label: "All" },
  { key: "workout", label: "Workouts" },
  { key: "checkin", label: "Check-ins" },
  { key: "nutrition", label: "Nutrition" },
  { key: "cardio", label: "Cardio" },
];

/**
 * Member profile: this week at a glance, then the full history feed with
 * per-kind filters. Today's completions (from the Home checklist) prepend to
 * the seeded feed so the demo feels alive after you finish something.
 */
export function ProfileScreen({
  dashboard,
  todayEntries,
}: {
  dashboard: DemoDashboard;
  todayEntries: DemoHistoryEntry[];
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");

  const weekly = dashboard.weekly_progress;
  const doneToday = (kind: DemoHistoryEntry["kind"]) =>
    todayEntries.some((entry) => entry.kind === kind);

  // Seeded "last 7 days" numbers plus whatever was completed in this session.
  const stats = [
    {
      label: "Workouts",
      value: `${4 + (doneToday("workout") ? 1 : 0)} / 5`,
      accent: COLORS.primary,
    },
    {
      label: "Check-ins",
      value: `${6 + (doneToday("checkin") ? 1 : 0)} / 7`,
      accent: COLORS.success,
    },
    {
      label: "Nutrition",
      value: `${weekly?.nutrition_adherence_pct ?? 82}%`,
      accent: "#FF4D6A",
    },
    {
      label: "Cardio",
      value: `${2 + (doneToday("cardio") ? 1 : 0)} / 3`,
      accent: "#5B8CFF",
    },
  ];

  const weight = weekly?.latest_weight_lbs ?? null;
  const delta = weekly?.weight_trend?.delta_lbs ?? null;

  const feed = useMemo(() => {
    const all = [...todayEntries, ...DEMO_HISTORY];
    return filter === "all" ? all : all.filter((entry) => entry.kind === filter);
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
          <h1
            className="truncate text-[22px] font-bold tracking-[-0.5px]"
            style={{ color: COLORS.textPrimary }}
          >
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
          Community · $30/mo
        </span>
      </div>

      {/* Weekly overview */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
            This week
          </h2>
          {weight != null ? (
            <span className="text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
              {weight} lb
              {delta != null && delta !== 0 ? (
                <span style={{ color: delta < 0 ? COLORS.success : COLORS.textMuted }}>
                  {" "}
                  {delta > 0 ? "+" : ""}
                  {delta}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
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

        <div className="flex flex-col gap-2">
          {feed.map((entry) => {
            const meta = KIND_META[entry.kind];
            return (
              <div
                key={entry.id}
                className="flex items-center gap-3 rounded-[14px] p-3"
                style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
                  style={{ background: `${meta.accent}1F` }}
                >
                  <meta.Icon size={17} style={{ color: meta.accent }} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span
                      className="truncate text-[14px] font-bold"
                      style={{ color: COLORS.textPrimary }}
                    >
                      {entry.title}
                    </span>
                  </span>
                  <span
                    className="block truncate text-[12px] font-medium"
                    style={{ color: COLORS.textMuted }}
                  >
                    {entry.meta}
                  </span>
                </span>
                <span
                  className="shrink-0 text-right text-[11px] font-bold"
                  style={{ color: COLORS.textMuted }}
                >
                  {entry.date}
                </span>
              </div>
            );
          })}
          {feed.length === 0 ? (
            <p className="py-4 text-center text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
              Nothing here yet.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
