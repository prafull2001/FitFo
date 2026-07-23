"use client";

import { CircleUserRound, Dumbbell, HeartPulse, CheckCheck, Flame } from "lucide-react";
import { useMemo, useState } from "react";

import type { DemoHistoryEntry } from "@/lib/demoCommunity";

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
 * Member profile, built only from what this member has actually done.
 *
 * A brand-new member has no history, so nothing here pretends otherwise: the
 * weekly overview counts today's real activity, the weight is the intake
 * weight as a starting point, and history is today's entries plus an honest
 * note that the rest builds as they train.
 */
export function ProfileScreen({
  coaching = false,
  weightLb,
  plannedWorkouts,
  todayEntries,
}: {
  /** True when this member joined on a 2:1 Coaching offer. */
  coaching?: boolean;
  /** The member's intake weight (lb): the first point of their trend. */
  weightLb: number;
  /** Sessions in this week's plan, the denominator of the workouts stat. */
  plannedWorkouts: number;
  todayEntries: DemoHistoryEntry[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const countOf = (kind: DemoHistoryEntry["kind"]) =>
    todayEntries.filter((entry) => entry.kind === kind).length;
  const workoutsDone = countOf("workout");
  const checkinsDone = Math.min(1, countOf("checkin"));
  const nutritionDays = Math.min(1, countOf("nutrition"));
  const cardioDone = countOf("cardio");
  const anythingToday = todayEntries.length > 0;

  // Values stay ink-colored; only deltas get color (the Whoop register).
  // Denominators are only ever real ones: sessions actually planned, days in
  // the week. Cardio has no invented target, so it is a plain count.
  const stats = [
    { label: "Workouts", value: `${workoutsDone} / ${Math.max(1, plannedWorkouts)}` },
    { label: "Check-ins", value: `${checkinsDone} / 7` },
    { label: "Nutrition", value: `${nutritionDays} / 7` },
    { label: "Cardio", value: `${cardioDone}` },
  ];

  const feed = useMemo(() => {
    if (filter === "all") return todayEntries;
    return todayEntries.filter((entry) => entry.kind === filter);
  }, [todayEntries, filter]);

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      {/* Identity: the member's own account, week one. */}
      <div className="flex items-center gap-3 pt-0.5">
        <span
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full"
          style={{
            background: "rgba(255,111,34,0.16)",
            border: "1px solid rgba(255,111,34,0.4)",
          }}
        >
          <CircleUserRound size={26} style={{ color: COLORS.primaryBright }} />
        </span>
        <div className="min-w-0 flex-1">
          <h1
            className="truncate text-[22px] font-bold tracking-[-0.5px]"
            style={{ color: COLORS.textPrimary }}
          >
            Your profile
          </h1>
          <p className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            Week 1 · {anythingToday ? "streak started today" : "your streak starts today"}
          </p>
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide"
          style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
        >
          {coaching ? "VIP Community" : "The Community"}
        </span>
      </div>

      {/* Weekly overview: counted from what has actually been done. */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
            This week
          </h2>
          <span className="text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
            {weightLb} lb
            <span style={{ color: COLORS.textMuted }}> · starting point</span>
          </span>
        </div>

        <p className="text-[11.5px] font-medium leading-[16px]" style={{ color: COLORS.textMuted }}>
          {weightLb} lb is the weight from your intake. Your trend line draws itself from your
          daily weigh-ins as they come in.
        </p>

        <div className="grid grid-cols-4 gap-2">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="flex flex-col items-center gap-1 rounded-xl px-1 py-2.5"
              style={{ background: COLORS.surfaceMuted }}
            >
              <span className="text-[15px] font-black" style={{ color: COLORS.textPrimary }}>
                {stat.value}
              </span>
              <span className="text-[10px] font-bold" style={{ color: COLORS.textMuted }}>
                {stat.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* History: today's real entries; the rest builds as they train. */}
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
          {feed.map((entry) => (
            <HistoryRow key={entry.id} entry={entry} />
          ))}
          {feed.length === 0 ? (
            <div
              className="flex flex-col items-center gap-1.5 rounded-2xl px-4 py-7 text-center"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <p className="text-[13.5px] font-bold" style={{ color: COLORS.textPrimary }}>
                Your history builds here as you train
              </p>
              <p
                className="text-[12px] font-medium leading-[17px]"
                style={{ color: COLORS.textMuted }}
              >
                {filter === "all"
                  ? "Finish a workout, a check-in, your food log or a cardio session and it lands here the moment it happens."
                  : "Nothing logged in this category yet. It shows up here the moment you log it."}
              </p>
            </div>
          ) : filter === "checkin" || filter === "nutrition" || filter === "all" ? (
            <p
              className="px-1 py-1 text-center text-[11.5px] font-medium leading-[16px]"
              style={{ color: COLORS.textMuted }}
            >
              {filter === "checkin"
                ? "Trend graphs for weight, mood, sleep and workout quality build as your check-ins come in."
                : filter === "nutrition"
                  ? "Day-by-day target checkmarks build as your food logs come in."
                  : "This is week 1. Everything you log builds the history your coaches read."}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const KIND_ICON = {
  workout: Dumbbell,
  cardio: HeartPulse,
  checkin: CheckCheck,
  nutrition: Flame,
} as const;

function HistoryRow({ entry }: { entry: DemoHistoryEntry }) {
  const Icon = KIND_ICON[entry.kind] ?? Dumbbell;
  const accent = COLORS.primary;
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
        <span
          className="block text-[12px] font-medium leading-[16px] line-clamp-2"
          style={{ color: COLORS.textMuted }}
        >
          {entry.meta}
        </span>
      </span>
      <span className="shrink-0 text-right text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
        {entry.date}
      </span>
    </div>
  );
}
