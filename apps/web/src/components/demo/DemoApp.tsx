"use client";

import {
  Check,
  CheckCheck,
  ChevronRight,
  CircleUserRound,
  Dumbbell,
  Flame,
  HeartPulse,
  House,
  MessageCircle,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DEMO_FIXTURE, formatSetsReps, type DemoDashboard } from "@/lib/demoDashboard";
import type { DemoHistoryEntry } from "@/lib/demoCommunity";

import { COLORS, COACH_GRADIENT } from "./demoTheme";
import { coachInitials } from "./demoShared";
import { CommunityScreen } from "./CommunityScreen";
import { ProfileScreen } from "./ProfileScreen";
import { CardioScreen, CheckinScreen, NutritionScreen } from "./SectionScreens";

/**
 * Web replica of the FitFo community-tier ($30/mo) client app.
 *
 * Three tabs:
 *   - Home: today as a simple checklist (workout, check-in, nutrition, cardio),
 *     each row opens its section.
 *   - Community: wins / main room / form-check chats, the running challenge +
 *     giveaway, and content prompts.
 *   - Profile: weekly overview + full history.
 *
 * Colors are the app's dark palette verbatim (see demoTheme.ts). Everything
 * you do here lives in component state only — nothing is persisted.
 */

type Tab = "home" | "community" | "profile";
type Detail = "workout" | "checkin" | "nutrition" | "cardio";

const TABS: { key: Tab; label: string; Icon: typeof House; accent: string }[] = [
  { key: "home", label: "Home", Icon: House, accent: "#FF6F22" },
  { key: "community", label: "Community", Icon: Users, accent: "#5B8CFF" },
  { key: "profile", label: "Profile", Icon: CircleUserRound, accent: "#3DDC97" },
];

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

type LoggedMeal = { name: string; calories: number; protein: number };
type LoggedCardio = { type: string; minutes: string };

export function DemoApp() {
  const [tab, setTab] = useState<Tab>("home");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [data, setData] = useState<DemoDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  // Checklist progress for the session. Workout completion comes from the
  // session view; the rest from their section screens.
  const [workoutDone, setWorkoutDone] = useState(false);
  const [checkinDone, setCheckinDone] = useState(false);
  const [meals, setMeals] = useState<LoggedMeal[]>([]);
  const [cardio, setCardio] = useState<LoggedCardio | null>(null);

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

  const goHome = useCallback(() => setDetail(null), []);

  const checkinInfo = dashboard.weekly_progress?.checkin ?? null;
  const weeklyDueLabel =
    checkinInfo?.days_left != null
      ? `due in ${checkinInfo.days_left}d`
      : checkinInfo?.due
        ? "due now"
        : "up to date";

  // Today's completions feed the profile history so finishing something shows
  // up immediately.
  const todayEntries = useMemo<DemoHistoryEntry[]>(() => {
    const entries: DemoHistoryEntry[] = [];
    if (workoutDone && workout) {
      entries.push({
        id: "today-workout",
        date: "Today",
        kind: "workout",
        title: workout.name,
        meta: `${workout.exercises.length} exercises · just now`,
      });
    }
    if (checkinDone) {
      entries.push({
        id: "today-checkin",
        date: "Today",
        kind: "checkin",
        title: "Daily check-in",
        meta: "Submitted · just now",
      });
    }
    if (meals.length) {
      const calories = meals.reduce((sum, meal) => sum + meal.calories, 0);
      entries.push({
        id: "today-nutrition",
        date: "Today",
        kind: "nutrition",
        title: "Nutrition log",
        meta: `${meals.length} meal${meals.length === 1 ? "" : "s"} · ${calories.toLocaleString()} cal added`,
      });
    }
    if (cardio) {
      entries.push({
        id: "today-cardio",
        date: "Today",
        kind: "cardio",
        title: "Cardio",
        meta: `${cardio.minutes} min · just now`,
      });
    }
    return entries;
  }, [workoutDone, checkinDone, meals, cardio, workout]);

  const detailView =
    detail === "workout" && workout ? (
      <SessionView
        workout={workout}
        done={workoutDone}
        onFinish={() => {
          setWorkoutDone(true);
          goHome();
        }}
        onExit={goHome}
      />
    ) : detail === "checkin" ? (
      <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <CheckinScreen
          weeklyDueLabel={weeklyDueLabel}
          submitted={checkinDone}
          onSubmit={() => setCheckinDone(true)}
          onBack={goHome}
        />
      </div>
    ) : detail === "nutrition" ? (
      <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <NutritionScreen
          dashboard={dashboard}
          loggedMeals={meals}
          onLogMeal={(meal) => setMeals((prev) => [...prev, meal])}
          onBack={goHome}
        />
      </div>
    ) : detail === "cardio" ? (
      <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <CardioScreen logged={cardio} onLog={setCardio} onBack={goHome} />
      </div>
    ) : null;

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <PhoneFrame>
        {detailView ?? (
          <>
            <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {tab === "home" ? (
                <HomeScreen
                  dashboard={dashboard}
                  loading={loading}
                  workoutDone={workoutDone}
                  checkinDone={checkinDone}
                  meals={meals}
                  cardio={cardio}
                  onOpen={setDetail}
                  onOpenCommunity={() => setTab("community")}
                />
              ) : null}
              {tab === "community" ? <CommunityScreen /> : null}
              {tab === "profile" ? (
                <ProfileScreen dashboard={dashboard} todayEntries={todayEntries} />
              ) : null}
            </div>
            <BottomNav tab={tab} onChange={(next) => setTab(next)} />
          </>
        )}
      </PhoneFrame>

      <p className="max-w-md text-center text-xs leading-relaxed text-text-muted">
        The community-tier client app, rendered on the web. Tap through the checklist, the
        community rooms, and the profile. Anything you do here stays in your browser and is
        never saved.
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

/* ─── Home: the checklist ────────────────────────────────────────────────── */

function HomeScreen({
  dashboard,
  loading,
  workoutDone,
  checkinDone,
  meals,
  cardio,
  onOpen,
  onOpenCommunity,
}: {
  dashboard: DemoDashboard;
  loading: boolean;
  workoutDone: boolean;
  checkinDone: boolean;
  meals: LoggedMeal[];
  cardio: LoggedCardio | null;
  onOpen: (detail: Detail) => void;
  onOpenCommunity: () => void;
}) {
  const header = dashboard.header;
  const workout = dashboard.today_workout?.workout ?? null;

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

  const items = dashboard.daily_targets?.available ? dashboard.daily_targets.items : [];
  const calorieItem = items.find((item) => item.key === "calories");
  const extraCalories = meals.reduce((sum, meal) => sum + meal.calories, 0);
  const calorieText = calorieItem
    ? `${Math.round(calorieItem.current + extraCalories).toLocaleString()} / ${Math.round(calorieItem.target).toLocaleString()} cal logged`
    : "Log your meals";

  const nutritionDone = meals.length > 0;
  const cardioDone = cardio != null;

  const rows: {
    key: Detail;
    title: string;
    subtitle: string;
    done: boolean;
    Icon: typeof Dumbbell;
    accent: string;
  }[] = [
    {
      key: "workout",
      title: "Workout",
      subtitle: loading
        ? "Loading…"
        : workoutDone
          ? "Completed · nice work"
          : workout
            ? `${workout.name} · ${workout.exercises.length} exercises`
            : "Rest day · recover well",
      done: workoutDone,
      Icon: Dumbbell,
      accent: COLORS.primary,
    },
    {
      key: "checkin",
      title: "Check-in",
      subtitle: checkinDone
        ? "Submitted · coach will see it today"
        : "Daily · 20 seconds, weekly photos on Sunday",
      done: checkinDone,
      Icon: CheckCheck,
      accent: COLORS.success,
    },
    {
      key: "nutrition",
      title: "Nutrition",
      subtitle: calorieText,
      done: nutritionDone,
      Icon: Flame,
      accent: "#FF4D6A",
    },
    {
      key: "cardio",
      title: "Cardio",
      subtitle: cardioDone
        ? `${cardio?.minutes} min logged · target hit`
        : "Zone 2 · 25 min target",
      done: cardioDone,
      Icon: HeartPulse,
      accent: "#5B8CFF",
    },
  ];

  const doneCount = rows.filter((row) => row.done).length;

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

      <CoachHeader dashboard={dashboard} onPress={onOpenCommunity} />

      {/* Today's checklist */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
            Today&apos;s checklist
          </h2>
          <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
            {doneCount} of {rows.length} done
          </span>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full" style={{ background: COLORS.track }}>
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{
              width: `${(doneCount / rows.length) * 100}%`,
              background: COLORS.primary,
            }}
          />
        </div>

        <div className="flex flex-col gap-2">
          {rows.map(({ key, title, subtitle: rowSubtitle, done, Icon, accent }) => (
            <button
              key={key}
              type="button"
              onClick={() => onOpen(key)}
              className="flex items-center gap-3 rounded-[14px] p-3 text-left transition-colors active:opacity-90"
              style={{
                background: done ? "rgba(49,196,141,0.08)" : COLORS.surfaceMuted,
                border: `1px solid ${done ? "rgba(49,196,141,0.38)" : "transparent"}`,
              }}
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
                style={{ background: done ? "rgba(49,196,141,0.16)" : `${accent}1F` }}
              >
                {done ? (
                  <Check size={18} strokeWidth={3} style={{ color: COLORS.success }} />
                ) : (
                  <Icon size={18} style={{ color: accent }} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className="block text-[15px] font-bold"
                  style={{ color: COLORS.textPrimary }}
                >
                  {title}
                </span>
                <span
                  className="block truncate text-[12px] font-medium"
                  style={{ color: done ? COLORS.success : COLORS.textMuted }}
                >
                  {rowSubtitle}
                </span>
              </span>
              <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
            </button>
          ))}
        </div>
      </div>

      {doneCount === rows.length ? (
        <div
          className="rounded-xl px-3 py-2.5 text-center text-[12px] font-bold"
          style={{ background: COLORS.successSoft, color: COLORS.success }}
        >
          Day complete. Go post it in the Wins chat.
        </div>
      ) : null}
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
        aria-label="Open community"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white transition-opacity active:opacity-90"
      >
        <MessageCircle size={20} style={{ color: COLORS.primary }} />
      </button>
    </div>
  );
}

/* ─── Workout session ────────────────────────────────────────────────────── */

/** Local-only workout session. Nothing here is persisted — see /demo route docs. */
function SessionView({
  workout,
  done: alreadyDone,
  onFinish,
  onExit,
}: {
  workout: NonNullable<NonNullable<DemoDashboard["today_workout"]>["workout"]>;
  done: boolean;
  onFinish: () => void;
  onExit: () => void;
}) {
  const exercises = workout.exercises;
  const [done, setDone] = useState<Set<number>>(() =>
    alreadyDone ? new Set(exercises.map((_, i) => i)) : new Set(),
  );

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
            {alreadyDone ? "Completed today" : "In progress"}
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
        {complete ? (
          <button
            type="button"
            onClick={onFinish}
            className="w-full rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
            style={{ background: COLORS.success, color: "#08130E" }}
          >
            Finish workout
          </button>
        ) : (
          <div
            className="rounded-xl px-3 py-2.5 text-center text-[12px] font-medium"
            style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
          >
            Demo mode: progress stays in your browser and is not saved.
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Bottom nav ─────────────────────────────────────────────────────────── */

/** Icon-only tab bar with per-tab accents, matching CoachingBottomNav. */
function BottomNav({ tab, onChange }: { tab: Tab; onChange: (next: Tab) => void }) {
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
        const active = key === tab;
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
              className="text-[10px] font-bold"
              style={{ color: active ? accent : "rgba(255,255,255,0.34)" }}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
