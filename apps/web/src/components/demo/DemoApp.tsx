"use client";

import {
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Flame,
  MessageCircle,
  Moon,
  Play,
  Plus,
  Radio,
  Sun,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  DEMO_FIXTURE,
  formatSetsReps,
  type DemoDashboard,
  type DemoExercise,
  type DemoTargetItem,
} from "@/lib/demoDashboard";

/**
 * Web replica of the native client app's coaching tabs.
 *
 * Layout, spacing, type scale and color are ported 1:1 from the app so this
 * page reads as the product rather than a marketing mock:
 *   - `apps/mobile/src/theme.ts` (darkColors)                     → COLORS
 *   - `apps/mobile/src/components/coachhub/TodayScreen.tsx`       → TodayScreen
 *   - `apps/mobile/src/components/coachhub/HubCoachHeader.tsx`    → CoachHeader
 *   - `apps/mobile/src/components/coachhub/HubPlanScreen.tsx`     → PlanScreen
 *   - `apps/mobile/src/components/coachhub/HubNutritionScreen.tsx`→ FuelScreen
 *   - `apps/mobile/src/components/coaching/CoachingBottomNav.tsx` → BottomNav
 *
 * The app renders these tabs in dark mode, so the colors below are the dark
 * palette verbatim — deliberately not the marketing site's tokens, which are a
 * near-but-not-equal orange.
 */

/** `darkColors` from apps/mobile/src/theme.ts. */
const COLORS = {
  background: "#080808",
  surface: "#151515",
  surfaceMuted: "#1E1E1E",
  surfaceStrong: "#262626",
  border: "#3A362F",
  borderSoft: "#2D2824",
  track: "#322A23",
  textPrimary: "#FFF8F5",
  textSecondary: "#C4B8B2",
  textMuted: "#8A8078",
  primary: "#FF6F22",
  primaryBright: "#FF8238",
  primaryLight: "#FFA05C",
  success: "#31C48D",
  successSoft: "#12271E",
} as const;

/** Hero + coach-header gradients (dark mode) from TodayScreen / coachingTabStyles. */
const HERO_GRADIENT = "linear-gradient(135deg, #FF8A42 0%, #FF6F22 50%, #DD5310 100%)";
const COACH_GRADIENT = "linear-gradient(135deg, #FF853D 0%, #FF6F22 50%, #E05612 100%)";

/** MACRO_RING_COLORS from HubNutritionScreen. */
const MACRO_COLORS = { protein: "#F87171", carbs: "#60A5FA", fat: "#FBBF24" } as const;

type Section = "today" | "plan" | "fuel" | "coach";

/** The four coaching destinations, matching CoachingBottomNav's TABS. */
const TABS: {
  key: Section;
  label: string;
  Icon: typeof Sun;
  accent: string;
}[] = [
  { key: "today", label: "Today", Icon: Sun, accent: "#FF6F22" },
  { key: "plan", label: "Plan", Icon: CalendarDays, accent: "#5B8CFF" },
  { key: "fuel", label: "Fuel", Icon: Flame, accent: "#FF4D6A" },
  { key: "coach", label: "Coach", Icon: Users, accent: "#3DDC97" },
];

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** `targetLabel` in TodayScreen. */
const TARGET_LABELS: Record<string, string> = {
  calories: "Calories",
  protein: "Protein",
  steps: "Steps",
  water: "Water",
  cardio: "Cardio",
};

/** `formatTargetValue` in TodayScreen — steps abbreviate to "5.4k", kcal drops its unit. */
function formatTargetValue(item: DemoTargetItem): string {
  const fmt = (n: number) =>
    item.key === "steps" && n >= 1000
      ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
      : `${Math.round(n)}`;
  const unit = item.key === "steps" || item.key === "calories" ? "" : item.unit;
  return `${fmt(item.current)}/${fmt(item.target)}${unit}`;
}

/** `ringColor` in TodayScreen. */
function ringColor(key: string): string {
  if (key === "protein") return COLORS.success;
  if (key === "steps") return COLORS.primaryLight;
  return COLORS.primary;
}

function coachInitials(name: string | null | undefined): string {
  // Skip connector tokens so duo names ("Jacob & Nuno") initial as JN, not J&.
  const parts = (name ?? "Coach")
    .trim()
    .split(/\s+/)
    .filter((part) => /[a-z0-9]/i.test(part));
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

export function DemoApp() {
  const [section, setSection] = useState<Section>("today");
  const [data, setData] = useState<DemoDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/demo/dashboard", { cache: "no-store" })
      .then((r) => r.json())
      .then((payload: DemoDashboard) => {
        if (!cancelled) setData(payload);
      })
      .catch(() => {
        if (!cancelled) setData(DEMO_FIXTURE);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dashboard = data ?? DEMO_FIXTURE;
  const workout = dashboard.today_workout?.workout ?? null;

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <PhoneFrame>
        {session && workout ? (
          <SessionView workout={workout} onExit={() => setSession(false)} />
        ) : (
          <>
            <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {section === "today" ? (
                <TodayScreen
                  dashboard={dashboard}
                  loading={loading}
                  onStart={() => setSession(true)}
                  onOpenPlan={() => setSection("plan")}
                  onOpenFuel={() => setSection("fuel")}
                  onOpenCoach={() => setSection("coach")}
                />
              ) : null}
              {section === "plan" ? (
                <PlanScreen dashboard={dashboard} onStart={() => setSession(true)} />
              ) : null}
              {section === "fuel" ? <FuelScreen dashboard={dashboard} /> : null}
              {section === "coach" ? <CoachScreen dashboard={dashboard} /> : null}
            </div>
            <BottomNav section={section} onChange={setSection} />
          </>
        )}
      </PhoneFrame>

      <p className="max-w-md text-center text-xs leading-relaxed text-text-muted">
        The client app, rendered on the web. Training and nutrition data is read from the
        real coaching backend; anything you tap here stays in your browser and is never saved.
      </p>
    </div>
  );
}

function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="relative w-full max-w-[390px] rounded-[3rem] p-2.5 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]"
      style={{ background: "#1c1c1e", border: `1px solid ${COLORS.border}` }}
    >
      <div
        className="flex h-[812px] max-h-[82vh] flex-col overflow-hidden rounded-[2.5rem]"
        style={{ background: COLORS.background }}
      >
        <StatusBar />
        {children}
      </div>
    </div>
  );
}

/** iOS status bar — chrome only, so the frame reads as a device rather than a card. */
function StatusBar() {
  const [time, setTime] = useState("");

  useEffect(() => {
    const tick = () =>
      setTime(
        new Date().toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        }),
      );
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="relative flex shrink-0 items-center justify-between px-7 pb-1 pt-3">
      <span
        className="text-[14px] font-bold tabular-nums"
        style={{ color: COLORS.textPrimary }}
        suppressHydrationWarning
      >
        {time.replace(/\s?[AP]M$/i, "")}
      </span>
      <div
        className="absolute left-1/2 top-1.5 h-[26px] w-[92px] -translate-x-1/2 rounded-full"
        style={{ background: "#000" }}
      />
      <div className="flex items-center gap-1.5" style={{ color: COLORS.textPrimary }}>
        <svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <rect
              key={i}
              x={i * 4.4}
              y={8 - i * 2.4}
              width="3"
              height={3 + i * 2.4}
              rx="0.8"
              opacity={i === 3 ? 0.4 : 1}
            />
          ))}
        </svg>
        <svg width="16" height="11" viewBox="0 0 16 11" fill="currentColor" aria-hidden>
          <path d="M8 9.6 5.8 7.3a3.2 3.2 0 0 1 4.4 0L8 9.6Zm0-4.3a5.9 5.9 0 0 0-4.2 1.7L2.4 5.6a7.9 7.9 0 0 1 11.2 0l-1.4 1.4A5.9 5.9 0 0 0 8 5.3Z" />
        </svg>
        <div
          className="flex h-[11px] w-[23px] items-center rounded-[3px] px-[2px]"
          style={{ border: `1px solid ${COLORS.textMuted}` }}
        >
          <div className="h-[6px] w-[13px] rounded-[1px]" style={{ background: COLORS.textPrimary }} />
        </div>
      </div>
    </div>
  );
}

/* ─── Today ──────────────────────────────────────────────────────────────── */

/** Preferred ring order from TodayScreen's TARGET_ORDER. */
const TARGET_ORDER = ["calories", "protein", "steps"];

function TodayScreen({
  dashboard,
  loading,
  onStart,
  onOpenPlan,
  onOpenFuel,
  onOpenCoach,
}: {
  dashboard: DemoDashboard;
  loading: boolean;
  onStart: () => void;
  onOpenPlan: () => void;
  onOpenFuel: () => void;
  onOpenCoach: () => void;
}) {
  const header = dashboard.header;
  const today = dashboard.today_workout;
  const weekly = dashboard.weekly_progress;

  const subtitle = useMemo(() => {
    if (!header) return null;
    const parts: string[] = [];
    if (header.current_week != null) {
      parts.push(
        header.total_weeks
          ? `Week ${header.current_week} of ${header.total_weeks}`
          : `Week ${header.current_week}`,
      );
    }
    if (header.program_name) parts.push(header.program_name);
    else if (header.primary_goal) parts.push(header.primary_goal);
    return parts.length ? parts.join(" · ") : null;
  }, [header]);

  const rings = useMemo(() => {
    const items = dashboard.daily_targets?.available ? dashboard.daily_targets.items : [];
    const byKey = new Map(items.map((item) => [item.key, item]));
    const ordered = TARGET_ORDER.map((key) => byKey.get(key)).filter(
      (item): item is DemoTargetItem => Boolean(item),
    );
    return (ordered.length ? ordered : items.slice(0, 3)).slice(0, 3);
  }, [dashboard]);

  const checkin = weekly?.checkin ?? null;
  const checkinLabel = checkin?.submitted
    ? "Submitted"
    : checkin?.days_left != null
      ? `Due in ${checkin.days_left} day${checkin.days_left === 1 ? "" : "s"}`
      : checkin?.due
        ? "Due now"
        : checkin?.label || "Up to date";

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      {/* Greeting */}
      <div className="pt-0.5">
        <h1
          className="truncate text-[24px] font-bold leading-[30px] tracking-[-0.6px]"
          style={{ color: COLORS.textPrimary }}
        >
          {greetingForNow()}
        </h1>
        {subtitle ? (
          <p
            className="mt-0.5 truncate text-[13px] font-medium leading-[18px]"
            style={{ color: COLORS.textMuted }}
          >
            {subtitle}
          </p>
        ) : null}
      </div>

      <CoachHeader dashboard={dashboard} onPress={onOpenCoach} />

      <HeroCard
        today={today}
        loading={loading && !dashboard.today_workout}
        onStart={onStart}
        onOpenPlan={onOpenPlan}
      />

      {/* Macro rings */}
      {rings.length ? (
        <button
          type="button"
          onClick={onOpenFuel}
          className="flex gap-2.5 text-left"
          aria-label="Open Fuel"
        >
          {rings.map((item) => (
            <div
              key={item.key}
              className="flex flex-1 flex-col items-center gap-2 rounded-2xl px-2 py-3.5"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <ProgressRing
                progress={item.progress}
                color={ringColor(item.key)}
                size={74}
                stroke={7}
                track={COLORS.track}
              >
                <span className="text-[16px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {Math.round(Math.max(0, Math.min(1, item.progress)) * 100)}%
                </span>
              </ProgressRing>
              <div className="flex flex-col items-center">
                <span className="text-[12px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {TARGET_LABELS[item.key] ?? item.key}
                </span>
                <span
                  className="truncate text-[11px] font-medium"
                  style={{ color: COLORS.textMuted }}
                >
                  {formatTargetValue(item)}
                </span>
              </div>
            </div>
          ))}
        </button>
      ) : null}

      {/* Week snapshot + check-in */}
      <div className="flex gap-2.5">
        <div
          className="flex flex-[1.4] flex-col gap-3 rounded-2xl p-3.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <h3 className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
            This week
          </h3>
          <WeekStat
            label="Workouts"
            value={
              weekly?.workouts?.available
                ? `${weekly.workouts.completed ?? 0} / ${weekly.workouts.planned ?? 0}`
                : "None yet"
            }
            empty={!weekly?.workouts?.available}
          />
          <WeekStat
            label="Nutrition"
            value={
              weekly?.nutrition_adherence_pct != null
                ? `${weekly.nutrition_adherence_pct}%`
                : "No logs"
            }
            empty={weekly?.nutrition_adherence_pct == null}
            valueColor={weekly?.nutrition_adherence_pct != null ? COLORS.success : undefined}
          />
          <WeekStat
            label="Weight"
            value={weekly?.latest_weight_lbs != null ? `${weekly.latest_weight_lbs}` : "Not logged"}
            empty={weekly?.latest_weight_lbs == null}
            trend={weekly?.weight_trend?.delta_lbs ?? null}
          />
        </div>

        <button
          type="button"
          onClick={onOpenCoach}
          className="flex flex-1 flex-col justify-between rounded-2xl p-3.5 text-left transition-opacity active:opacity-85"
          style={{
            background: "rgba(255,111,34,0.12)",
            border: "1px solid rgba(255,111,34,0.42)",
          }}
        >
          <span
            className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px]"
            style={{ background: "rgba(255,111,34,0.2)" }}
          >
            <CheckCheck size={18} style={{ color: COLORS.primary }} />
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
              Check-in
            </span>
            <span
              className="truncate text-[12px] font-bold"
              style={{ color: COLORS.primaryBright }}
            >
              {checkinLabel}
            </span>
          </span>
        </button>
      </div>
    </div>
  );
}

function WeekStat({
  label,
  value,
  valueColor,
  trend,
  empty = false,
}: {
  label: string;
  value: string;
  valueColor?: string;
  trend?: number | null;
  empty?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
        {label}
      </span>
      <span
        className={`truncate ${empty ? "text-[12px] font-medium" : "text-[13px] font-bold"}`}
        style={{ color: empty ? COLORS.textMuted : (valueColor ?? COLORS.textPrimary) }}
      >
        {value}
        {!empty && trend != null && trend !== 0 ? (
          <span style={{ color: trend < 0 ? COLORS.success : COLORS.textSecondary }}>
            {"  "}
            {trend > 0 ? "+" : ""}
            {trend}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function CoachHeader({
  dashboard,
  onPress,
}: {
  dashboard: DemoDashboard;
  onPress: () => void;
}) {
  const coach = dashboard.header?.coach ?? null;
  if (!coach) return null;

  const name = coach.display_name?.trim() || "Your coach";
  // Duo identities ("Jacob & Nuno") get the plural eyebrow, as in the app.
  const isDuo = /\s&\s|\band\b/i.test(name);

  return (
    <div
      className="flex items-center gap-3 rounded-[14px] px-3 py-2.5"
      style={{ background: COACH_GRADIENT }}
    >
      {coach.profile_photo_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote coach avatar, no loader configured
        <img
          src={coach.profile_photo_url}
          alt=""
          className="h-[52px] w-[52px] shrink-0 rounded-full object-cover"
          style={{ border: "2px solid rgba(255,255,255,0.28)" }}
        />
      ) : (
        <span
          className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-[18px] font-bold text-white"
          style={{
            background: "rgba(255,255,255,0.18)",
            border: "2px solid rgba(255,255,255,0.28)",
          }}
        >
          {coachInitials(name)}
        </span>
      )}

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className="text-[10px] font-bold uppercase tracking-[1.1px]"
          style={{ color: "rgba(255,255,255,0.82)" }}
        >
          {isDuo ? "Your coaches" : "Your coach"}
        </span>
        <span className="truncate text-[16px] font-bold leading-5 tracking-[-0.3px] text-white">
          {name}
        </span>
      </span>

      <button
        type="button"
        onClick={onPress}
        aria-label="Message coach"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white transition-opacity active:opacity-90"
      >
        <MessageCircle size={20} style={{ color: COLORS.primary }} />
      </button>
    </div>
  );
}

function HeroCard({
  today,
  loading,
  onStart,
  onOpenPlan,
}: {
  today: DemoDashboard["today_workout"];
  loading: boolean;
  onStart: () => void;
  onOpenPlan: () => void;
}) {
  const state = today?.state;
  const name = today?.workout?.name?.trim();
  const exerciseCount = today?.workout?.exercises?.length ?? null;

  const isRest = state === "rest";
  const isDone = state === "completed";
  const isUnavailable = state === "unavailable" || (!today && !loading);

  const title = loading
    ? "Loading…"
    : isUnavailable
      ? "No plan yet"
      : name || (isRest ? "Rest & recover" : "Your workout");

  const subtitle = isUnavailable
    ? "Your coach is preparing your plan"
    : isRest
      ? "Recover today — log food and stay active"
      : exerciseCount != null
        ? `${exerciseCount} exercises`
        : "Tap to begin";

  return (
    <div className="relative overflow-hidden rounded-[20px] p-[18px]" style={{ background: HERO_GRADIENT }}>
      <div
        className="pointer-events-none absolute -right-[30px] -top-[30px] h-[150px] w-[150px] rounded-full"
        style={{ background: "rgba(255,255,255,0.10)" }}
      />
      <p
        className="text-[11px] font-bold uppercase tracking-[1.4px]"
        style={{ color: "rgba(255,255,255,0.85)" }}
      >
        {isDone ? "Completed today" : isRest ? "Recovery" : "Do this now"}
      </p>
      <h2 className="mb-[3px] mt-1.5 truncate text-[27px] font-black tracking-[-0.6px] text-white">
        {title}
      </h2>
      <p className="mb-3 truncate text-[13px] font-medium" style={{ color: "rgba(255,255,255,0.9)" }}>
        {subtitle}
      </p>

      {isDone ? (
        <div className="mt-0.5 flex items-center gap-2">
          <Check size={20} className="text-white" />
          <span className="text-[14px] font-bold text-white">Nice work — see you tomorrow</span>
        </div>
      ) : (
        <div className="relative flex items-center gap-2.5">
          <button
            type="button"
            onClick={isUnavailable || isRest ? onOpenPlan : onStart}
            className="flex-1 rounded-xl bg-white py-[13px] text-[15px] font-bold transition-opacity active:opacity-85"
            style={{ color: "#DD5310" }}
          >
            {isUnavailable ? "Open plan" : isRest ? "View plan" : "Start workout"}
          </button>
          <button
            type="button"
            onClick={onOpenPlan}
            aria-label="Open plan"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl transition-opacity active:opacity-85"
            style={{ background: "rgba(255,255,255,0.2)" }}
          >
            <ArrowRight size={22} className="text-white" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ─── Plan ───────────────────────────────────────────────────────────────── */

function PlanScreen({ dashboard, onStart }: { dashboard: DemoDashboard; onStart: () => void }) {
  const [open, setOpen] = useState(true);
  const weekly = dashboard.weekly_progress?.workouts ?? null;
  const workout = dashboard.today_workout?.workout ?? null;
  const weekNumber = dashboard.today_workout?.week_number ?? dashboard.header?.current_week ?? 1;
  const planned = weekly?.planned ?? (workout ? 1 : 0);
  const completed = weekly?.completed ?? 0;
  const exCount = workout?.exercises.length ?? 0;
  const minutes = 20 + exCount * 6;

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      <div className="flex flex-col gap-1.5">
        <span
          className="text-[11px] font-bold uppercase tracking-[1.4px]"
          style={{ color: COLORS.primary }}
        >
          Your coaching
        </span>
        <h1
          className="text-[28px] font-bold leading-8 tracking-[-0.8px]"
          style={{ color: COLORS.textPrimary }}
        >
          Training plan
        </h1>
        <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textMuted }}>
          Week {weekNumber}
          {dashboard.header?.total_weeks ? ` of ${dashboard.header.total_weeks}` : ""}
          {dashboard.header?.program_name ? ` · ${dashboard.header.program_name}` : ""}
        </p>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
          This week · {planned} {planned === 1 ? "day" : "days"}
        </span>
        <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
          {completed} of {planned} done
        </span>
      </div>

      <div className="flex flex-col gap-2.5">
        {workout ? (
          <div
            className="overflow-hidden rounded-[14px]"
            style={{
              background: COLORS.surface,
              border: "1px solid rgba(255,111,34,0.40)",
            }}
          >
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="flex w-full items-center gap-3 p-3 text-left"
            >
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold"
                style={{ background: COLORS.primary, color: "#1A0A02" }}
              >
                D{workout.day ?? 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span
                    className="truncate text-[15px] font-bold"
                    style={{ color: COLORS.textPrimary }}
                  >
                    {workout.name}
                  </span>
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
                    style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
                  >
                    Up next
                  </span>
                </span>
                <span
                  className="mt-0.5 block truncate text-[12px] font-medium"
                  style={{ color: COLORS.textMuted }}
                >
                  {exCount} exercise{exCount === 1 ? "" : "s"} · ~{minutes} min
                </span>
              </span>
              {open ? (
                <ChevronUp size={20} style={{ color: COLORS.primary }} />
              ) : (
                <ChevronDown size={20} style={{ color: COLORS.textMuted }} />
              )}
            </button>

            {open ? (
              <div className="flex flex-col gap-2 px-3 pb-3">
                {workout.note ? (
                  <p
                    className="rounded-xl px-3 py-2 text-[12px] font-medium leading-[17px]"
                    style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
                  >
                    {workout.note}
                  </p>
                ) : null}

                {workout.exercises.map((exercise, i) => (
                  <ExerciseRow key={`${exercise.name}-${i}`} exercise={exercise} index={i} />
                ))}

                <button
                  type="button"
                  onClick={onStart}
                  className="mt-1 flex items-center justify-center gap-2 rounded-xl py-3 transition-opacity active:opacity-90"
                  style={{ background: COLORS.primary }}
                >
                  <Play size={17} fill="#1A0A02" style={{ color: "#1A0A02" }} />
                  <span className="text-[15px] font-bold" style={{ color: "#1A0A02" }}>
                    Start workout
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Remaining days: the dashboard feed only carries today's prescription. */}
        {Array.from({ length: Math.max(0, planned - (workout ? 1 : 0)) }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-[14px] p-3"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              style={{ background: "rgba(255,111,34,0.10)" }}
            >
              <Moon size={18} style={{ color: COLORS.textMuted }} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
                Day {i + 2}
              </span>
              <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                Unlocks on the day
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The `exCard` row from HubPlanScreen — zero-padded index, name, prescription. */
function ExerciseRow({ exercise, index }: { exercise: DemoExercise; index: number }) {
  const prescription = formatSetsReps(exercise);
  return (
    <div
      className="flex items-center gap-3 rounded-xl px-3 py-2.5"
      style={{ background: COLORS.surfaceMuted }}
    >
      <span className="text-[13px] font-bold tabular-nums" style={{ color: COLORS.textMuted }}>
        {String(index + 1).padStart(2, "0")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
          {exercise.name}
        </span>
        {prescription ? (
          <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            {prescription}
          </span>
        ) : null}
      </span>
      {exercise.notes?.trim() ? (
        <span
          className="shrink-0 rounded-full px-2 py-1 text-[10px] font-bold"
          style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
        >
          {exercise.notes.trim()}
        </span>
      ) : null}
    </div>
  );
}

/* ─── Fuel ───────────────────────────────────────────────────────────────── */

function FuelScreen({ dashboard }: { dashboard: DemoDashboard }) {
  const items = dashboard.daily_targets?.available ? dashboard.daily_targets.items : [];
  const byKey = new Map(items.map((item) => [item.key, item]));
  const calories = byKey.get("calories");
  // The dashboard feed carries protein; carbs/fat render only when a coach sets them.
  const macros = (["protein", "carbs", "fat"] as const)
    .map((key) => ({ key, item: byKey.get(key) }))
    .filter((entry): entry is { key: keyof typeof MACRO_COLORS; item: DemoTargetItem } =>
      Boolean(entry.item),
    );

  const logged = Math.round(calories?.current ?? 0);
  const target = Math.round(calories?.target ?? 0);
  const remaining = Math.max(0, target - logged);

  return (
    <div className="relative flex h-full flex-col gap-3 px-4 pb-6 pt-1">
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-[26px] font-black tracking-[-0.6px]" style={{ color: COLORS.textPrimary }}>
            Today
          </h1>
          <p className="mt-1 text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
            {new Date().toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </p>
        </div>
      </div>

      {calories ? (
        <div
          className="flex flex-col items-center gap-3 rounded-3xl p-5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <div className="flex flex-col items-center py-0.5">
            <ProgressRing
              progress={calories.progress}
              color={COLORS.primary}
              size={172}
              stroke={14}
              track="rgba(255,255,255,0.08)"
            >
              <span
                className="text-[38px] font-black leading-[42px] tracking-[-1px]"
                style={{ color: COLORS.textPrimary }}
              >
                {remaining.toLocaleString()}
              </span>
              <span className="mt-px text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                cal left
              </span>
            </ProgressRing>
            <p className="mt-2 text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
              {logged.toLocaleString()} of {target.toLocaleString()} eaten
            </p>
          </div>

          {macros.length ? (
            <div className="flex justify-center gap-[22px] pt-1">
              {macros.map(({ key, item }) => (
                <div key={key} className="flex flex-col items-center gap-1.5">
                  <ProgressRing
                    progress={item.progress}
                    color={MACRO_COLORS[key]}
                    size={60}
                    stroke={6}
                    track="rgba(255,255,255,0.08)"
                  >
                    <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                      {key[0].toUpperCase()}
                    </span>
                  </ProgressRing>
                  <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                    {Math.round(item.current)}
                    <span style={{ color: "#524B45" }}>/{Math.round(item.target)}g</span>
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className="flex flex-col gap-3 rounded-[14px] p-3"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <h3 className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
          Today&apos;s log
        </h3>
        <p
          className="py-2 text-center text-[13px] font-medium"
          style={{ color: COLORS.textMuted }}
        >
          Nothing logged yet — tap + to add your first meal.
        </p>
      </div>

      <div
        className="pointer-events-none absolute bottom-5 right-5 flex h-[60px] w-[60px] items-center justify-center rounded-full"
        style={{ background: COLORS.primary, boxShadow: "0 10px 18px rgba(255,111,34,0.28)" }}
      >
        <Plus size={28} strokeWidth={2.5} style={{ color: "#1A0A02" }} />
      </div>
    </div>
  );
}

/* ─── Coach ──────────────────────────────────────────────────────────────── */

function CoachScreen({ dashboard }: { dashboard: DemoDashboard }) {
  const checkin = dashboard.weekly_progress?.checkin ?? null;
  const checkinLabel = checkin?.submitted
    ? "Submitted"
    : checkin?.days_left != null
      ? `Due in ${checkin.days_left} day${checkin.days_left === 1 ? "" : "s"}`
      : "Up to date";

  const rows: { Icon: typeof MessageCircle; title: string; meta: string; accent: string }[] = [
    {
      Icon: MessageCircle,
      title: "Messages",
      meta: "Direct thread with your coach",
      accent: COLORS.primary,
    },
    { Icon: Users, title: "Group room", meta: "Everyone your coach trains", accent: "#5B8CFF" },
    { Icon: Radio, title: "Live sessions", meta: "Group calls and 1:1 video", accent: "#EF4444" },
    { Icon: CheckCheck, title: "Weekly check-in", meta: checkinLabel, accent: COLORS.success },
  ];

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      <CoachHeader dashboard={dashboard} onPress={() => {}} />

      <div className="flex flex-col gap-2.5">
        {rows.map(({ Icon, title, meta, accent }) => (
          <div
            key={title}
            className="flex items-center gap-3 rounded-[14px] p-3"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
              style={{ background: `${accent}22` }}
            >
              <Icon size={18} style={{ color: accent }} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
                {title}
              </span>
              <span
                className="block truncate text-[12px] font-medium"
                style={{ color: COLORS.textMuted }}
              >
                {meta}
              </span>
            </span>
          </div>
        ))}
      </div>

      <p
        className="px-1 pt-1 text-[12px] font-medium leading-[17px]"
        style={{ color: COLORS.textMuted }}
      >
        Messaging, group rooms and live calls are read-only in this demo — they run against real
        coaches in the app.
      </p>
    </div>
  );
}

/* ─── Session ────────────────────────────────────────────────────────────── */

/** Local-only workout session. Nothing here is persisted — see /demo route docs. */
function SessionView({
  workout,
  onExit,
}: {
  workout: NonNullable<NonNullable<DemoDashboard["today_workout"]>["workout"]>;
  onExit: () => void;
}) {
  const exercises = workout.exercises;
  const [done, setDone] = useState<Set<number>>(() => new Set());

  const toggle = useCallback((i: number) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }, []);

  const complete = exercises.length > 0 && done.size === exercises.length;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-1">
        <div className="min-w-0">
          <p
            className="text-[11px] font-bold uppercase tracking-[1.4px]"
            style={{ color: COLORS.primary }}
          >
            In progress
          </p>
          <h1
            className="truncate text-[22px] font-black tracking-[-0.5px]"
            style={{ color: COLORS.textPrimary }}
          >
            {workout.name}
          </h1>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 rounded-full px-4 py-2 text-[13px] font-bold"
          style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
        >
          Exit
        </button>
      </div>

      <div className="px-4">
        <div className="h-1.5 overflow-hidden rounded-full" style={{ background: COLORS.track }}>
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{
              width: exercises.length ? `${(done.size / exercises.length) * 100}%` : "0%",
              background: COLORS.primary,
            }}
          />
        </div>
        <p className="mt-1.5 text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
          {done.size} of {exercises.length} complete
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex flex-col gap-2">
          {exercises.map((exercise, i) => {
            const checked = done.has(i);
            const prescription = formatSetsReps(exercise);
            return (
              <button
                key={`${exercise.name}-${i}`}
                type="button"
                onClick={() => toggle(i)}
                className="flex items-center gap-3 rounded-[14px] p-3 text-left transition-colors"
                style={{
                  background: checked ? "rgba(49,196,141,0.10)" : COLORS.surface,
                  border: `1px solid ${checked ? "rgba(49,196,141,0.42)" : COLORS.borderSoft}`,
                }}
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  style={{
                    background: checked ? COLORS.success : COLORS.surfaceStrong,
                    color: checked ? "#08130E" : "transparent",
                  }}
                >
                  <Check size={18} strokeWidth={3} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate text-[14px] font-bold"
                    style={{
                      color: COLORS.textPrimary,
                      textDecoration: checked ? "line-through" : undefined,
                      textDecorationColor: checked ? COLORS.success : undefined,
                    }}
                  >
                    {exercise.name}
                  </span>
                  {prescription ? (
                    <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                      {prescription}
                      {exercise.notes?.trim() ? ` · ${exercise.notes.trim()}` : ""}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-4 pb-4">
        <div
          className="rounded-xl px-3 py-2.5 text-center text-[12px] font-medium"
          style={{
            background: complete ? COLORS.successSoft : COLORS.surfaceMuted,
            color: complete ? COLORS.success : COLORS.textMuted,
          }}
        >
          {complete
            ? "Session complete — in the app this posts straight to your coach."
            : "Demo mode: progress stays in your browser and is not saved."}
        </div>
      </div>
    </div>
  );
}

/* ─── Shared ─────────────────────────────────────────────────────────────── */

function ProgressRing({
  progress,
  color,
  size,
  stroke,
  track,
  children,
}: {
  progress: number;
  color: string;
  size: number;
  stroke: number;
  track: string;
  children?: React.ReactNode;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const center = size / 2;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={center} cy={center} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={center}
          cy={center}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${center} ${center})`}
          style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  );
}

/** Icon-only tab bar with per-tab accents, matching CoachingBottomNav. */
function BottomNav({
  section,
  onChange,
}: {
  section: Section;
  onChange: (next: Section) => void;
}) {
  return (
    <nav
      role="tablist"
      className="flex shrink-0 items-start px-2 pb-3 pt-1.5"
      style={{
        background: "rgba(12,12,12,0.98)",
        borderTop: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      {TABS.map(({ key, label, Icon, accent }) => {
        const active = key === section;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={label}
            onClick={() => onChange(key)}
            className="flex flex-1 flex-col items-center justify-center gap-1 py-1 transition-opacity active:opacity-65"
          >
            <span
              className="flex h-9 w-12 items-center justify-center rounded-xl transition-colors"
              style={{ background: active ? `${accent}22` : "transparent" }}
            >
              <Icon
                size={22}
                style={{ color: active ? accent : "rgba(255,255,255,0.34)" }}
                strokeWidth={active ? 2.25 : 2}
              />
            </span>
            <span
              className="h-[5px] w-[5px] rounded-full transition-opacity"
              style={{ background: accent, opacity: active ? 1 : 0 }}
            />
          </button>
        );
      })}
    </nav>
  );
}
