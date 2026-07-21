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
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DEMO_FIXTURE, type DemoDashboard } from "@/lib/demoDashboard";
import type { DemoHistoryEntry } from "@/lib/demoCommunity";
import {
  CUSTOM_BUILD_MINUTES,
  SPLITS,
  WEEKDAYS,
  planWeek,
  type DemoConfig,
  type PlannedDay,
} from "@/lib/demoProgram";
import {
  SLOT_KEYS,
  computeConsumed,
  filterPools,
  type CustomFood,
  type SlotState,
} from "@/lib/demoMeals";

import { COLORS, COACH_GRADIENT } from "./demoTheme";
import { ScreenHeader, coachInitials } from "./demoShared";
import { CommunityScreen } from "./CommunityScreen";
import { ProfileScreen } from "./ProfileScreen";
import { ProgramEditor } from "./ProgramEditor";
import { QuizFlow } from "./QuizFlow";
import { WorkoutSession } from "./WorkoutSession";
import { CardioScreen, CheckinScreen, NutritionScreen } from "./SectionScreens";

/**
 * Web replica of the FitFo community-tier client app.
 *
 * Flow: intake quiz (Jacob's / Nuno's / custom program + nutrition questions)
 * -> three tabs. Home is the daily checklist plus the week-availability
 * planner (unavailable days reshape the split); Community holds the chats,
 * challenge and video requests; Profile holds trends + history. Everything
 * lives in browser state only.
 */

type Tab = "home" | "community" | "profile";
type Detail = "workout" | "checkin" | "nutrition" | "cardio" | "program";

// One flat accent everywhere — per-tab accent colors read as template output.
const TABS: { key: Tab; label: string; Icon: typeof House }[] = [
  { key: "home", label: "Home", Icon: House },
  { key: "community", label: "Community", Icon: Users },
  { key: "profile", label: "Profile", Icon: CircleUserRound },
];

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

type LoggedCardio = { type: string; minutes: string; intensity: string };

export function DemoApp() {
  const [config, setConfig] = useState<DemoConfig | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [data, setData] = useState<DemoDashboard | null>(null);
  // The member's own copy of the program: editable, swappable, rebuildable.
  const [program, setProgram] = useState<PlannedDay[] | null>(null);
  // Custom builds go to the coaches first; presets land instantly.
  const [planReady, setPlanReady] = useState(true);
  // Session name picked by hand on a rest day, resolved against the live
  // program so later edits to that day are picked up.
  const [extraDay, setExtraDay] = useState<string | null>(null);

  // Week availability: Mon..Sun. The planner reshapes the split when days drop.
  const [available, setAvailable] = useState<boolean[]>([
    true, true, true, true, true, true, true,
  ]);

  // Checklist progress for the session.
  const [workoutDone, setWorkoutDone] = useState(false);
  const [checkinDone, setCheckinDone] = useState(false);
  // High-soreness check-ins flag a deload; the planner then programs the
  // deload week instead of reshuffling days (engine rule R4).
  const [deloadFlagged, setDeloadFlagged] = useState(false);
  const [slots, setSlots] = useState<SlotState[]>(SLOT_KEYS.map(() => ({ idx: 0, logged: false })));
  const [custom, setCustom] = useState<CustomFood[]>([]);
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
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dashboard = data ?? DEMO_FIXTURE;
  const goHome = useCallback(() => setDetail(null), []);

  const week = useMemo(
    () =>
      config && program
        ? planWeek(available, config.preferredDays, deloadFlagged, program.map((d) => d.name))
        : null,
    [available, config, deloadFlagged, program],
  );

  // Today's session comes from the member's own program, matched to whatever
  // the planner assigned today. No assignment means a genuine rest day.
  const todayDay: PlannedDay | null = useMemo(() => {
    if (!config || !week || !program) return null;
    const jsDay = new Date().getDay(); // Sun=0
    const todayIdx = (jsDay + 6) % 7; // Mon=0
    const name = week.assignments[todayIdx];
    if (!name) return null;
    return program.find((d) => d.name === name) ?? program[0] ?? null;
  }, [config, week, program]);

  /** What the workout row actually runs: today's session, or one you picked. */
  const picked = extraDay ? (program?.find((d) => d.name === extraDay) ?? null) : null;
  const candidate = todayDay ?? picked;
  const sessionDay = candidate && candidate.exercises.length > 0 ? candidate : null;

  const checkinInfo = dashboard.weekly_progress?.checkin ?? null;
  const weeklyDueLabel =
    checkinInfo?.days_left != null
      ? `due in ${checkinInfo.days_left}d`
      : checkinInfo?.due
        ? "due now"
        : "up to date";

  const pools = useMemo(
    () => (config ? filterPools(config.dietary) : null),
    [config],
  );
  const consumed = computeConsumed(slots, custom, pools ?? undefined);
  // "Done" means the day is genuinely covered, not one shake logged.
  const nutritionDone = config ? consumed.kcal >= config.targets.kcal * 0.8 : false;

  const todayEntries = useMemo<DemoHistoryEntry[]>(() => {
    const entries: DemoHistoryEntry[] = [];
    if (workoutDone && sessionDay) {
      entries.push({
        id: "today-workout",
        date: "Today",
        kind: "workout",
        title: sessionDay.name,
        meta: `${sessionDay.exercises.length} exercises · just now`,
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
    if (nutritionDone) {
      entries.push({
        id: "today-nutrition",
        date: "Today",
        kind: "nutrition",
        title: "Nutrition log",
        meta: `${consumed.kcal.toLocaleString()} cal · ${Math.round(consumed.p)}g protein`,
      });
    }
    if (cardio) {
      entries.push({
        id: "today-cardio",
        date: "Today",
        kind: "cardio",
        title: "Cardio",
        meta: `${cardio.minutes} min · ${cardio.intensity.toLowerCase()} · just now`,
      });
    }
    return entries;
  }, [workoutDone, checkinDone, nutritionDone, consumed, cardio, sessionDay]);

  /* Quiz gate */
  if (!config || !program) {
    return (
      <Shell>
        <QuizFlow
          onDone={(next) => {
            setConfig(next);
            setProgram(SPLITS[next.splitKey].map((d) => ({ ...d, exercises: [...d.exercises] })));
            setPlanReady(!next.pending);
          }}
        />
      </Shell>
    );
  }

  /* Custom builds wait on the coaches before the plan unlocks. */
  if (!planReady) {
    return (
      <Shell>
        <PlanBuilding config={config} onSkip={() => setPlanReady(true)} />
      </Shell>
    );
  }

  const detailView =
    detail === "workout" && sessionDay ? (
      <WorkoutSession
        day={sessionDay}
        onFinish={() => {
          setWorkoutDone(true);
          setExtraDay(null);
          goHome();
        }}
        onExit={() => {
          setExtraDay(null);
          goHome();
        }}
        loadMultiplier={week?.loadMultiplier ?? 1}
      />
    ) : detail === "workout" ? (
      <Scroll>
        <RestDayScreen
          program={program}
          onPick={(day) => setExtraDay(day.name)}
          onCardio={() => setDetail("cardio")}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "program" ? (
      <Scroll>
        <ProgramEditor
          programName={config.programName}
          days={program}
          onChange={setProgram}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "checkin" ? (
      <Scroll>
        <CheckinScreen
          weeklyDueLabel={weeklyDueLabel}
          goal={config.goal}
          submitted={checkinDone}
          onSubmit={(input) => {
            setCheckinDone(true);
            setDeloadFlagged(input.soreness >= 7 && !input.pain);
          }}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "nutrition" ? (
      <Scroll>
        <NutritionScreen
          targets={config.targets}
          pools={pools ?? undefined}
          slots={slots}
          custom={custom}
          onSetIdx={(si, i) =>
            setSlots((prev) => prev.map((s, j) => (j === si ? { ...s, idx: i } : s)))
          }
          onSetLogged={(si, v) =>
            setSlots((prev) => prev.map((s, j) => (j === si ? { ...s, logged: v } : s)))
          }
          onAddCustom={(food) => setCustom((prev) => [...prev, food])}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "cardio" ? (
      <Scroll>
        <CardioScreen logged={cardio} onLog={setCardio} onBack={goHome} />
      </Scroll>
    ) : null;

  return (
    <Shell>
      {detailView ?? (
        <>
          <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tab === "home" ? (
              <HomeScreen
                dashboard={dashboard}
                config={config}
                week={week!}
                available={available}
                onToggleDay={(i) =>
                  setAvailable((prev) => prev.map((v, j) => (j === i ? !v : v)))
                }
                todayDay={sessionDay}
                workoutDone={workoutDone}
                checkinDone={checkinDone}
                nutritionDone={nutritionDone}
                consumedKcal={consumed.kcal}
                cardio={cardio}
                onOpen={setDetail}
              />
            ) : null}
            {tab === "community" ? <CommunityScreen /> : null}
            {tab === "profile" ? (
              <ProfileScreen dashboard={dashboard} todayEntries={todayEntries} />
            ) : null}
          </div>
          <BottomNav tab={tab} onChange={setTab} />
        </>
      )}
    </Shell>
  );
}

function Scroll({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex w-full flex-col items-center gap-6">
      <PhoneFrame>{children}</PhoneFrame>
      <p className="max-w-md text-center text-xs leading-relaxed text-text-muted">
        The community-tier client app, rendered on the web. Run the quiz, the checklist, the
        community rooms and the profile. Anything you do here stays in your browser and is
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
        new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }),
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

/* ─── Home ───────────────────────────────────────────────────────────────── */

function HomeScreen({
  dashboard,
  config,
  week,
  available,
  onToggleDay,
  todayDay,
  workoutDone,
  checkinDone,
  nutritionDone,
  consumedKcal,
  cardio,
  onOpen,
}: {
  dashboard: DemoDashboard;
  config: DemoConfig;
  week: ReturnType<typeof planWeek>;
  available: boolean[];
  onToggleDay: (i: number) => void;
  todayDay: PlannedDay | null;
  workoutDone: boolean;
  checkinDone: boolean;
  nutritionDone: boolean;
  consumedKcal: number;
  cardio: LoggedCardio | null;
  onOpen: (detail: Detail) => void;
}) {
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
      subtitle: workoutDone
        ? "Completed · nice work"
        : todayDay
          ? `${todayDay.name} · ${todayDay.exercises.length} exercises`
          : "Rest day · tap to train anyway or log cardio",
      done: workoutDone,
      Icon: Dumbbell,
      accent: COLORS.primary,
    },
    {
      key: "checkin",
      title: "Check-in",
      subtitle: checkinDone
        ? "Submitted · feeds tonight's adjustments"
        : "Daily · 30 seconds, this drives your plan",
      done: checkinDone,
      Icon: CheckCheck,
      accent: COLORS.primary,
    },
    {
      key: "nutrition",
      title: "Nutrition",
      subtitle: `${consumedKcal.toLocaleString()} / ${config.targets.kcal.toLocaleString()} cal logged`,
      done: nutritionDone,
      Icon: Flame,
      accent: COLORS.primary,
    },
    {
      key: "cardio",
      title: "Cardio",
      subtitle: cardio
        ? `${cardio.minutes} min · ${cardio.intensity.toLowerCase()} · target hit`
        : "Zone 2 · 30 min target",
      done: cardio != null,
      Icon: HeartPulse,
      accent: COLORS.primary,
    },
  ];

  const doneCount = rows.filter((row) => row.done).length;
  const jsDay = new Date().getDay();
  const todayIdx = (jsDay + 6) % 7;

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      <div className="pt-0.5">
        <h1
          className="truncate text-[24px] font-bold leading-[30px] tracking-[-0.6px]"
          style={{ color: COLORS.textPrimary }}
        >
          {greetingForNow()}
        </h1>
        <p className="mt-0.5 truncate text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textMuted }}>
          {config.programName} · {week.splitLabel}
        </p>
      </div>

      <CoachHeader dashboard={dashboard} />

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
            style={{ width: `${(doneCount / rows.length) * 100}%`, background: COLORS.primary }}
          />
        </div>

        <div className="flex flex-col gap-2">
          {rows.map(({ key, title, subtitle, done, Icon, accent }) => (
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
                <span className="block text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {title}
                </span>
                <span
                  className="block truncate text-[12px] font-medium"
                  style={{ color: done ? COLORS.success : COLORS.textMuted }}
                >
                  {subtitle}
                </span>
              </span>
              <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
            </button>
          ))}
        </div>
      </div>

      {/* Week overview + availability planner */}
      <div
        className="flex flex-col gap-2.5 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
            Your week
          </h2>
          <span
            className="text-[10px] font-bold uppercase tracking-[1px]"
            style={{ color: COLORS.textMuted }}
          >
            Tap days you can&apos;t train
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((label, i) => {
            const on = available[i];
            const assignment = week.assignments[i];
            const isToday = i === todayIdx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onToggleDay(i)}
                className="flex flex-col items-center gap-1 rounded-xl px-0.5 py-2.5 transition-colors"
                style={{
                  background: !on
                    ? "rgba(255,255,255,0.03)"
                    : assignment
                      ? "rgba(255,111,34,0.12)"
                      : COLORS.surfaceMuted,
                  border: `1px solid ${
                    isToday ? "rgba(255,111,34,0.6)" : on ? COLORS.borderSoft : "transparent"
                  }`,
                  opacity: on ? 1 : 0.45,
                }}
              >
                <span
                  className="text-[10px] font-black uppercase"
                  style={{ color: isToday ? COLORS.primaryBright : COLORS.textMuted }}
                >
                  {label[0]}
                </span>
                <span
                  className="text-[9px] font-bold leading-[11px] text-center"
                  style={{ color: on && assignment ? COLORS.textSecondary : COLORS.textMuted }}
                >
                  {!on ? "Away" : assignment ? assignment.split(" ")[0] : "Rest"}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.textMuted }}>
          {week.changed ? (
            <span className="font-bold" style={{ color: COLORS.primaryBright }}>
              {week.mode === "deload"
                ? "Deload programmed: "
                : week.mode === "travel"
                  ? "Travel week: "
                  : "Plan adjusted: "}
            </span>
          ) : null}
          {week.note}
        </p>
      </div>

      {/* Program management */}
      <button
        type="button"
        onClick={() => onOpen("program")}
        className="flex items-center gap-3 rounded-2xl p-3.5 text-left transition-opacity active:opacity-90"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
          style={{ background: "rgba(255,111,34,0.14)" }}
        >
          <Dumbbell size={18} style={{ color: COLORS.primary }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
            Your program
          </span>
          <span className="block truncate text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            Edit sessions, swap exercises, or build your own
          </span>
        </span>
        <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
      </button>

      {doneCount === rows.length ? (
        <div
          className="flex flex-col items-center gap-2 rounded-2xl px-4 py-5 text-center"
          style={{ background: COLORS.successSoft, border: "1px solid rgba(49,196,141,0.35)" }}
        >
          <span
            className="flex h-11 w-11 items-center justify-center rounded-full"
            style={{ background: COLORS.success }}
          >
            <Check size={24} strokeWidth={3} style={{ color: "#08130E" }} />
          </span>
          <p className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
            Day complete
          </p>
          <p className="text-[12px] font-medium" style={{ color: COLORS.textSecondary }}>
            Go post it in the Wins chat.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function CoachHeader({ dashboard }: { dashboard: DemoDashboard }) {
  const coach = dashboard.header?.coach ?? null;
  if (!coach) return null;

  const name = coach.display_name?.trim() || "Your coach";
  // Duo identities ("Jacob & Nuno") get the plural eyebrow, as in the app.
  const isDuo = /\s&\s|\band\b/i.test(name);

  return (
    <div className="flex items-center gap-3 rounded-[14px] px-3 py-2.5" style={{ background: COACH_GRADIENT }}>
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
          style={{ background: "rgba(255,255,255,0.18)", border: "2px solid rgba(255,255,255,0.28)" }}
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
    </div>
  );
}

/* ─── Plan building (custom path) ────────────────────────────────────────── */

/**
 * Custom programs go to Jacob and Nuno before they land, so the wait is real
 * and the app says so instead of faking instant delivery. Presets skip this
 * screen entirely. The demo can jump the queue, clearly labelled as such.
 */
function PlanBuilding({ config, onSkip }: { config: DemoConfig; onSkip: () => void }) {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, (config.readyAt ?? Date.now()) - Date.now()),
  );

  useEffect(() => {
    const id = setInterval(
      () => setRemaining(Math.max(0, (config.readyAt ?? Date.now()) - Date.now())),
      1000,
    );
    return () => clearInterval(id);
  }, [config.readyAt]);

  const mins = Math.floor(remaining / 60000);
  const secs = Math.floor((remaining % 60000) / 1000);

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className="flex h-14 w-14 items-center justify-center rounded-full"
          style={{ background: "rgba(255,111,34,0.16)", border: "1px solid rgba(255,111,34,0.45)" }}
        >
          <Dumbbell size={24} style={{ color: COLORS.primaryBright }} />
        </span>
        <h1 className="text-[22px] font-black tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
          Your coaches are building it
        </h1>
        <p className="max-w-[280px] text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
          Custom programs get written by Jacob and Nuno, not generated on the spot. Yours usually
          lands inside {CUSTOM_BUILD_MINUTES} minutes and we push you the second it does.
        </p>
        <span
          className="rounded-full px-4 py-2 text-[15px] font-black tabular-nums"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}`, color: COLORS.primaryBright }}
        >
          {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
        </span>
      </div>

      <div
        className="flex flex-col gap-2 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
          Meanwhile, your nutrition is already live
        </p>
        <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
          {config.targets.kcal.toLocaleString()} calories and {config.targets.p}g protein a day,
          with your meal plan ready to log against. Start eating to the plan today.
        </p>
      </div>

      <div
        className="flex flex-col gap-2 rounded-2xl p-3.5"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
          Want to train right now?
        </p>
        <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
          Take Jacob&apos;s or Nuno&apos;s program instead and it unlocks instantly. You can switch
          to your custom plan the moment it arrives.
        </p>
      </div>

      <button
        type="button"
        onClick={onSkip}
        className="rounded-xl py-3 text-[13px] font-bold"
        style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
      >
        Demo: skip the wait
      </button>
    </div>
  );
}

/* ─── Rest day ───────────────────────────────────────────────────────────── */

/** Nothing scheduled today is not a dead end: train anyway, or log cardio. */
function RestDayScreen({
  program,
  onPick,
  onCardio,
  onBack,
}: {
  program: PlannedDay[];
  onPick: (day: PlannedDay) => void;
  onCardio: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Today" title="Rest day" onBack={onBack} />

      <div className="flex flex-col gap-2.5 px-4">
        <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
          Nothing is scheduled today, and rest is part of the plan. If you want to move anyway,
          pick a session or log your own cardio. Either one still counts.
        </p>

        <button
          type="button"
          onClick={onCardio}
          className="flex items-center gap-3 rounded-xl p-3 text-left"
          style={{ background: COLORS.surface, border: "1px solid rgba(255,111,34,0.4)" }}
        >
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: "rgba(255,111,34,0.14)" }}
          >
            <HeartPulse size={18} style={{ color: COLORS.primaryBright }} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
              Add your own cardio
            </span>
            <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
              Pick the type, minutes and intensity
            </span>
          </span>
          <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
        </button>

        <p
          className="px-1 pt-1 text-[10px] font-bold uppercase tracking-[1px]"
          style={{ color: COLORS.textMuted }}
        >
          Or run a session from your program
        </p>

        {program.map((day, i) => (
          <button
            key={`${day.name}-${i}`}
            type="button"
            onClick={() => onPick(day)}
            className="flex items-center gap-3 rounded-xl p-3 text-left"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[13px] font-black"
              style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
            >
              D{i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
                {day.name}
              </span>
              <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                {day.exercises.length} exercises
              </span>
            </span>
            <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}

/* ─── Bottom nav ─────────────────────────────────────────────────────────── */

function BottomNav({ tab, onChange }: { tab: Tab; onChange: (next: Tab) => void }) {
  return (
    <nav
      role="tablist"
      className="flex shrink-0 items-start px-2 pb-3 pt-1.5"
      style={{ background: "rgba(12,12,12,0.98)", borderTop: "1px solid rgba(255,255,255,0.08)" }}
    >
      {TABS.map(({ key, label, Icon }) => {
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
              style={{ background: active ? "rgba(255,111,34,0.14)" : "transparent" }}
            >
              <Icon
                size={22}
                style={{ color: active ? COLORS.primary : "rgba(255,255,255,0.34)" }}
                strokeWidth={active ? 2.25 : 2}
              />
            </span>
            <span
              className="text-[10px] font-bold"
              style={{ color: active ? COLORS.primary : "rgba(255,255,255,0.34)" }}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
