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
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DEMO_FIXTURE, type DemoDashboard } from "@/lib/demoDashboard";
import type { DemoHistoryEntry } from "@/lib/demoCommunity";
import {
  DEFAULT_CONFIG,
  PROGRAM_BUILDING_LINE,
  PROGRAM_BUILDING_SHORT,
  SPLITS,
  WEEKDAYS,
  proposeWeek,
  type DemoConfig,
  type PlannedDay,
  type WeekChoice,
  type WeekPlan,
} from "@/lib/demoProgram";
import {
  SLOT_KEYS,
  computeConsumed,
  filterPools,
  type CustomFood,
  type SlotState,
} from "@/lib/demoMeals";

import { COLORS, COACH_GRADIENT } from "./demoTheme";
import {
  isDemoOffer,
  readDemoSession,
  writeDemoSession,
  type ActiveWorkout,
  type DemoOffer,
  type LoggedCardio,
  type WorkoutSummary,
} from "./demoSession";
import { ScreenHeader, coachInitials } from "./demoShared";
import { CommunityScreen } from "./CommunityScreen";
import { ProfileScreen } from "./ProfileScreen";
import { ProgramEditor } from "./ProgramEditor";
import { QuizFlow } from "./QuizFlow";
import { WorkoutSession } from "./WorkoutSession";
import { CardioScreen, CheckinScreen, NutritionScreen } from "./SectionScreens";

/**
 * The FitFo community-tier member app.
 *
 * Intake first, then three tabs. Home is the daily checklist plus the week
 * planner, where marking a day unavailable reshapes the split; Community holds
 * the chats and video requests; Profile holds trends and history.
 */

type Tab = "home" | "community" | "profile";
type Detail = "workout" | "checkin" | "nutrition" | "cardio" | "program" | "todayOptions";

// One flat accent everywhere. Per-tab accent colors read as template output.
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

/**
 * How long a change sits with the coaches before it lands in the app.
 *
 * A rebuilt week really would take Jacob and Nuno part of an afternoon, and the
 * meal plan is written by hand off the member's targets. Neither is instant, so
 * neither pretends to be: the app shows the request going out and the answer
 * coming back. The wait is compressed here so the flow can actually be walked
 * end to end in one sitting.
 */
const COACH_TURNAROUND_MS = 9_000;

/**
 * When a custom build lands: a random point between 30 and 90 minutes out,
 * fixed at the moment the build is ordered and kept across reloads. The spread
 * is what makes it read like a person's turnaround; a flat "one hour" reads
 * like a machine's.
 */
const buildDeliveryAt = () => Date.now() + (30 + Math.random() * 60) * 60_000;

export function DemoApp() {
  const router = useRouter();

  /**
   * Whatever this tab was already in the middle of, read once before the first
   * render so a member coming back from the add-on page lands on their home
   * screen rather than watching the intake flash past. Nothing stored, or
   * anything stored badly, simply starts the intake the way it always did.
   */
  const [restored] = useState(readDemoSession);

  const [config, setConfig] = useState<DemoConfig | null>(restored?.config ?? null);
  // Which membership the member tapped on the offer page. Null on direct visits.
  const [offer, setOffer] = useState<DemoOffer | null>(restored?.offer ?? null);
  // 2:1 Coaching includes the written nutrition; the meal plan is never an
  // upsell on those memberships, so a restored coaching session always has it.
  const restoredCoaching =
    restored?.offer === "coaching-3mo" || restored?.offer === "coaching-monthly";
  const [tab, setTab] = useState<Tab>("home");
  // A reload mid-workout lands back inside the workout, not on home.
  const [detail, setDetail] = useState<Detail | null>(
    restored?.activeWorkout ? "workout" : null,
  );
  const [data, setData] = useState<DemoDashboard | null>(null);
  // The member's own copy of the program: editable, swappable, rebuildable.
  const [program, setProgram] = useState<PlannedDay[] | null>(restored?.program ?? null);
  // Custom builds go to the coaches first; presets land instantly.
  const [planReady, setPlanReady] = useState(restored?.planReady ?? true);
  // When the coaches' build lands. Set once when the build is ordered, kept
  // across reloads, so the wait reads like a person's turnaround, not a timer
  // that restarts every visit.
  const [planDueAt, setPlanDueAt] = useState<number | null>(restored?.planDueAt ?? null);
  const [mealDueAt, setMealDueAt] = useState<number | null>(restored?.mealDueAt ?? null);
  // Session name picked by hand on a rest day, resolved against the live
  // program so later edits to that day are picked up.
  const [extraDay, setExtraDay] = useState<string | null>(
    restored?.activeWorkout?.dayName ?? null,
  );
  // The workout in flight, saved set by set so a reload never loses a rep.
  const [activeWorkout, setActiveWorkout] = useState<ActiveWorkout | null>(
    restored?.activeWorkout ?? null,
  );
  // What finished workouts left behind: the profile's real history.
  const [completedWorkouts, setCompletedWorkouts] = useState<WorkoutSummary[]>(
    restored?.completedWorkouts ?? [],
  );

  // Week availability: Mon..Sun. Losing days doesn't silently reshuffle the
  // split any more. The planner explains what breaks and offers two ways out.
  const [available, setAvailable] = useState<boolean[]>(
    restored?.available ?? [true, true, true, true, true, true, true],
  );
  // The option the member picked, tied to the availability it was picked for so
  // toggling another day puts the decision back in front of them.
  const [weekChoice, setWeekChoice] = useState<{ key: string; id: string } | null>(
    restored?.weekChoice ?? null,
  );
  // A rebuilt week goes to the coaches first; a reorder lands immediately.
  const [weekWithCoaches, setWeekWithCoaches] = useState(false);
  // The meal plan is the paid add-on on The Community; tracking is not. Off
  // until the member adds it, then written by hand around their targets before
  // it lands. On 2:1 Coaching the written nutrition is part of the membership,
  // so it is on and ready from the start, never sold back to the member.
  const [mealPlanOn, setMealPlanOn] = useState(restoredCoaching || (restored?.mealPlanOn ?? false));
  const [mealPlanReady, setMealPlanReady] = useState(
    restoredCoaching || (restored?.mealPlanReady ?? false),
  );

  // Checklist progress for the session.
  const [workoutDone, setWorkoutDone] = useState(restored?.workoutDone ?? false);
  const [checkinDone, setCheckinDone] = useState(restored?.checkinDone ?? false);
  // High-soreness check-ins flag a deload; the planner then programs the
  // deload week instead of reshuffling days (engine rule R4).
  const [deloadFlagged, setDeloadFlagged] = useState(restored?.deloadFlagged ?? false);
  const [slots, setSlots] = useState<SlotState[]>(
    restored?.slots ?? SLOT_KEYS.map(() => ({ idx: 0, logged: false })),
  );
  const [custom, setCustom] = useState<CustomFood[]>(restored?.custom ?? []);
  const [cardio, setCardio] = useState<LoggedCardio | null>(restored?.cardio ?? null);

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

  // True for either 2:1 Coaching offer: the meal plan is included, so no
  // surface in the app may sell it back to this member.
  const coaching = offer === "coaching-3mo" || offer === "coaching-monthly";

  const availabilityKey = available.map((v) => (v ? "1" : "0")).join("");
  const proposal = useMemo(
    () => (program ? proposeWeek(available, program, deloadFlagged) : null),
    [available, deloadFlagged, program],
  );

  // A choice only counts for the availability it was made against.
  const chosen: WeekChoice | null =
    proposal && weekChoice?.key === availabilityKey
      ? (proposal.choices.find((c) => c.id === weekChoice.id) ?? null)
      : null;
  // While it's with the coaches the member still sees the week they have now,
  // not the one they're waiting on.
  const applied = chosen && !weekWithCoaches ? chosen : null;
  const week: WeekPlan | null = applied?.plan ?? proposal?.plan ?? null;
  const weekSessions = applied?.sessions ?? proposal?.sessions ?? program;
  const decisionOpen = Boolean(proposal?.kind === "structural" && !chosen);

  // Today's session comes from whatever the week is actually running, matched
  // to the planner's assignment. No assignment means a genuine rest day.
  const todayDay: PlannedDay | null = useMemo(() => {
    if (!week || !weekSessions) return null;
    const jsDay = new Date().getDay(); // Sun=0
    const todayIdx = (jsDay + 6) % 7; // Mon=0
    const name = week.assignments[todayIdx];
    if (!name) return null;
    return weekSessions.find((d) => d.name === name) ?? weekSessions[0] ?? null;
  }, [week, weekSessions]);

  /**
   * On 2:1 Coaching the written meals are part of what was bought. The moment
   * the offer is known, the plan is on and ready: no wait, no upsell, and a
   * session restored mid-flight is corrected the same way.
   */
  useEffect(() => {
    if (!coaching) return;
    const id = setTimeout(() => {
      setMealPlanOn(true);
      setMealPlanReady(true);
    }, 0);
    return () => clearTimeout(id);
  }, [coaching]);

  /** Adding the meal plan: it goes to the coaches to write, then it lands. */
  const addMealPlan = useCallback(() => {
    setMealPlanOn(true);
    setMealDueAt(Date.now() + COACH_TURNAROUND_MS);
  }, []);

  /**
   * Delivery. Anything owed to the member resolves against its due time, not a
   * timer that only exists while one tab stays open: a reload, or coming back
   * later, lands whatever fell due in between and re-arms whatever has not.
   */
  useEffect(() => {
    if (planReady || planDueAt == null) return;
    // Anything already past due lands on the next tick; the rest waits it out.
    const id = setTimeout(
      () => {
        setPlanReady(true);
        setPlanDueAt(null);
      },
      Math.max(0, planDueAt - Date.now()),
    );
    return () => clearTimeout(id);
  }, [planReady, planDueAt]);

  useEffect(() => {
    if (!mealPlanOn || mealPlanReady) return;
    // A session restored owing the meals but missing its due time (written
    // before due times existed) gets one now instead of waiting forever.
    if (mealDueAt == null) {
      const id = setTimeout(() => setMealDueAt(Date.now() + COACH_TURNAROUND_MS), 0);
      return () => clearTimeout(id);
    }
    const id = setTimeout(
      () => {
        setMealPlanReady(true);
        setMealDueAt(null);
      },
      Math.max(0, mealDueAt - Date.now()),
    );
    return () => clearTimeout(id);
  }, [mealPlanOn, mealPlanReady, mealDueAt]);

  /**
   * The add-on is bought on its own page, so coming back with mealplan=on is
   * what switches it on here. Same call as before, same wait on the coaches.
   *
   * Only when it is newly on, though: a member whose plan was already written
   * before they left does not get put back behind the write a second time.
   */
  const mealPlanAlreadyWritten = restored?.mealPlanReady ?? false;
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (mealPlanAlreadyWritten) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("mealplan") !== "on") return;
    const id = setTimeout(addMealPlan, 0);
    return () => clearTimeout(id);
  }, [addMealPlan, mealPlanAlreadyWritten]);

  /**
   * The offer arrives on the URL from whichever button was tapped on the offer
   * page. It can share the URL with mealplan=on: each effect reads only its own
   * param, so neither clobbers the other.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("offer");
    if (!isDemoOffer(fromUrl)) return;
    const id = setTimeout(() => setOffer(fromUrl), 0);
    return () => clearTimeout(id);
  }, []);

  /**
   * Everything the member has done, saved as they do it, so leaving for the
   * add-on page and coming back costs them nothing. Nothing is written until
   * the intake is answered: an empty session is just a fresh start.
   */
  useEffect(() => {
    if (!config || !program) return;
    writeDemoSession({
      offer: offer ?? undefined,
      config,
      program,
      planReady,
      planDueAt: planDueAt ?? undefined,
      available,
      weekChoice,
      mealPlanOn,
      mealPlanReady,
      mealDueAt: mealDueAt ?? undefined,
      workoutDone,
      checkinDone,
      deloadFlagged,
      slots,
      custom,
      cardio,
      activeWorkout,
      completedWorkouts,
    });
  }, [
    offer,
    config,
    program,
    planReady,
    planDueAt,
    mealDueAt,
    available,
    weekChoice,
    mealPlanOn,
    mealPlanReady,
    workoutDone,
    checkinDone,
    deloadFlagged,
    slots,
    custom,
    cardio,
    activeWorkout,
    completedWorkouts,
  ]);

  /**
   * Screenshot capture and deep links: ?screen= jumps straight to a seeded
   * screen (standard program, one workout done, breakfast logged) so the
   * showcase can photograph the real product; &capture=1 strips the bezel.
   */
  const [captureMode, setCaptureMode] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const screen = params.get("screen");
    if (!screen) return;
    const id = setTimeout(() => {
      setCaptureMode(params.get("capture") === "1");
      setConfig(DEFAULT_CONFIG);
      const seeded = SPLITS[DEFAULT_CONFIG.splitKey].map((d) => ({ ...d, exercises: [...d.exercises] }));
      setProgram(seeded);
      setPlanReady(true);
      setWorkoutDone(true);
      setCustom([{ id: "cap-b1", nm: "Greek yogurt & berries", kcal: 320, p: 31, c: 38, f: 4, at: "8:05 AM", day: 0 }]);
      if (screen === "community") setTab("community");
      else if (screen === "program") setDetail("program");
      else if (screen === "checkin") setDetail("checkin");
      else if (screen === "fuel") setDetail("nutrition");
      else if (screen === "workout") {
        setWorkoutDone(false);
        setExtraDay(seeded[0].name);
        setDetail("workout");
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  /** Upgrade opens the add-on offer; nothing is switched on until it is taken. */
  const openMealPlanOffer = useCallback(() => router.push("/meal-plan"), [router]);

  /** Picking an option: a reorder lands now, a rebuild goes to the coaches. */
  const chooseWeek = useCallback(
    (choice: WeekChoice) => {
      setWeekChoice({ key: availabilityKey, id: choice.id });
      if (!choice.needsCoach) return;
      setWeekWithCoaches(true);
      setTimeout(() => setWeekWithCoaches(false), COACH_TURNAROUND_MS);
    },
    [availabilityKey],
  );

  /** What the workout row actually runs: the session already in flight wins,
   * then an explicit hand pick, then today's scheduled session. The pick has
   * to beat the schedule or "Run a different session" is a no-op on any
   * training day. */
  const picked = extraDay ? (weekSessions?.find((d) => d.name === extraDay) ?? null) : null;
  const inFlight = activeWorkout
    ? (weekSessions?.find((d) => d.name === activeWorkout.dayName) ?? null)
    : null;
  const candidate = inFlight ?? picked ?? todayDay;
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
    // Every workout actually finished today, with the numbers that were logged.
    completedWorkouts.forEach((summary, i) => {
      const minutes = Math.max(1, Math.round(summary.durationSec / 60));
      entries.push({
        id: `today-workout-${i}`,
        date: "Today",
        kind: "workout",
        title: summary.name,
        meta: `${summary.setsLogged} ${summary.setsLogged === 1 ? "set" : "sets"} · ${summary.totalVolume.toLocaleString()} lb · ${minutes} min`,
      });
    });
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
  }, [completedWorkouts, checkinDone, nutritionDone, consumed, cardio]);

  /* Quiz gate */
  if (!config || !program) {
    return (
      <Shell capture={captureMode}>
        <QuizFlow
          offer={offer}
          onDone={(next) => {
            setConfig(next);
            setProgram(SPLITS[next.splitKey].map((d) => ({ ...d, exercises: [...d.exercises] })));
            setPlanReady(!next.pending);
            setPlanDueAt(next.pending ? buildDeliveryAt() : null);
          }}
        />
      </Shell>
    );
  }

  const detailView =
    detail === "todayOptions" ? (
      <Scroll>
        <TodayOptions
          session={sessionDay}
          pending={config.pending && !planReady}
          program={weekSessions ?? program}
          onStart={() => setDetail("workout")}
          onEdit={() => setDetail("program")}
          onPick={(day) => setExtraDay(day.name)}
          onCardio={() => setDetail("cardio")}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "workout" && sessionDay ? (
      <WorkoutSession
        day={sessionDay}
        initial={activeWorkout}
        onProgress={setActiveWorkout}
        onFinish={(summary) => {
          // Only a workout with at least one real set earns a history entry.
          if (summary.setsLogged > 0) {
            setCompletedWorkouts((prev) => [...prev, summary]);
          }
          setWorkoutDone(true);
          setActiveWorkout(null);
          setExtraDay(null);
          goHome();
        }}
        onExit={() => {
          setActiveWorkout(null);
          setExtraDay(null);
          goHome();
        }}
        loadMultiplier={week?.loadMultiplier ?? 1}
      />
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
          coaching={coaching}
          mealPlanOn={mealPlanOn}
          mealsReady={mealPlanReady}
          onAddMealPlan={openMealPlanOffer}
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
          onRemoveCustom={(id) => setCustom((prev) => prev.filter((f) => f.id !== id))}
          onBack={goHome}
        />
      </Scroll>
    ) : detail === "cardio" ? (
      <Scroll>
        <CardioScreen logged={cardio} onLog={setCardio} onBack={goHome} />
      </Scroll>
    ) : null;

  return (
    <Shell capture={captureMode}>
      {detailView ?? (
        <>
          <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tab === "home" ? (
              <HomeScreen
                dashboard={dashboard}
                config={config}
                week={week!}
                available={available}
                onToggleDay={(i) => {
                  // Changing the week withdraws whatever was with the coaches:
                  // they'd be rewriting against days that no longer apply.
                  setWeekWithCoaches(false);
                  setAvailable((prev) => prev.map((v, j) => (j === i ? !v : v)));
                }}
                reason={proposal?.reason ?? ""}
                choices={decisionOpen ? (proposal?.choices ?? []) : []}
                onChoose={chooseWeek}
                withCoaches={weekWithCoaches}
                chosenTitle={applied?.title ?? null}
                todayDay={sessionDay}
                workoutDone={workoutDone}
                checkinDone={checkinDone}
                nutritionDone={nutritionDone}
                mealPlanOn={mealPlanOn}
                mealsReady={mealPlanReady}
                consumedKcal={consumed.kcal}
                cardio={cardio}
                onOpen={setDetail}
                planPending={config.pending && !planReady}
              />
            ) : null}
            {tab === "community" ? <CommunityScreen /> : null}
            {tab === "profile" ? (
              <ProfileScreen
                coaching={coaching}
                weightLb={config.weightLb}
                plannedWorkouts={weekSessions?.length ?? program.length}
                todayEntries={todayEntries}
              />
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

function Shell({ children, capture = false }: { children: React.ReactNode; capture?: boolean }) {
  if (capture) {
    // Bezel-free, exact-viewport render for headless screenshots.
    return (
      <div
        className="flex flex-col overflow-hidden"
        style={{ width: 390, height: 771, background: COLORS.background }}
      >
        <style>{"nextjs-portal{display:none!important}"}</style>
        <StatusBar />
        {children}
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col items-center gap-6">
      <PhoneFrame>{children}</PhoneFrame>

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

/** iOS status bar: chrome only, so the frame reads as a device rather than a card. */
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
  reason,
  choices,
  onChoose,
  withCoaches,
  chosenTitle,
  todayDay,
  workoutDone,
  checkinDone,
  nutritionDone,
  mealPlanOn,
  mealsReady,
  consumedKcal,
  cardio,
  onOpen,
  planPending,
}: {
  dashboard: DemoDashboard;
  config: DemoConfig;
  week: WeekPlan;
  available: boolean[];
  onToggleDay: (i: number) => void;
  reason: string;
  choices: WeekChoice[];
  onChoose: (choice: WeekChoice) => void;
  withCoaches: boolean;
  chosenTitle: string | null;
  todayDay: PlannedDay | null;
  workoutDone: boolean;
  checkinDone: boolean;
  nutritionDone: boolean;
  mealPlanOn: boolean;
  mealsReady: boolean;
  consumedKcal: number;
  cardio: LoggedCardio | null;
  onOpen: (detail: Detail) => void;
  planPending: boolean;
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
        : planPending
          ? PROGRAM_BUILDING_SHORT
          : todayDay
            ? `${todayDay.name} · ${todayDay.exercises.length} exercises`
            : "Nothing scheduled · tap to train anyway",
      done: workoutDone,
      Icon: Dumbbell,
      accent: COLORS.primary,
    },
    {
      key: "checkin",
      title: "Check-in",
      subtitle: checkinDone
        ? "Submitted · this is what next week gets written from"
        : "Daily · 30 seconds, this drives your plan",
      done: checkinDone,
      Icon: CheckCheck,
      accent: COLORS.primary,
    },
    {
      key: "nutrition",
      title: "Nutrition",
      subtitle: !mealPlanOn
        ? `${consumedKcal.toLocaleString()} / ${config.targets.kcal.toLocaleString()} cal logged`
        : mealsReady
          ? `${consumedKcal.toLocaleString()} / ${config.targets.kcal.toLocaleString()} cal logged`
          : `${config.targets.kcal.toLocaleString()} cal target set · meal plan being written`,
      done: nutritionDone,
      Icon: Flame,
      accent: COLORS.primary,
    },
    {
      key: "cardio",
      title: "Cardio",
      subtitle: cardio
        ? `${cardio.minutes} min · ${cardio.intensity.toLowerCase()} · logged`
        : "Log type, minutes and intensity",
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
              onClick={() => onOpen(key === "workout" ? "todayOptions" : key)}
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
                  className="block text-[12px] font-medium leading-[16px] line-clamp-2"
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
            Tap a day to switch it
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          {WEEKDAYS.map((label, i) => {
            const on = available[i];
            const assignment = week.assignments[i];
            const isToday = i === todayIdx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onToggleDay(i)}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                style={{
                  background: COLORS.surfaceMuted,
                  border: `1px solid ${isToday ? "rgba(255,111,34,0.5)" : "transparent"}`,
                }}
              >
                <span
                  className="w-10 shrink-0 text-[12px] font-bold"
                  style={{ color: isToday ? COLORS.primaryBright : COLORS.textSecondary }}
                >
                  {label}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-[13px] font-medium"
                  style={{ color: on && assignment ? COLORS.textPrimary : COLORS.textMuted }}
                >
                  {!on ? "No session" : assignment ? assignment : "Rest"}
                </span>
                <span
                  className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold"
                  style={{
                    background: on ? "rgba(49,196,141,0.12)" : COLORS.surfaceStrong,
                    color: on ? COLORS.success : COLORS.textMuted,
                  }}
                >
                  {on ? "Available" : "Not available"}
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

        {withCoaches ? (
          <div
            className="flex items-center gap-2.5 rounded-xl p-3"
            style={{
              background: "rgba(255,111,34,0.10)",
              border: "1px solid rgba(255,111,34,0.35)",
            }}
          >
            <span
              className="h-2 w-2 shrink-0 animate-pulse rounded-full"
              style={{ background: COLORS.primary }}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-bold" style={{ color: COLORS.textPrimary }}>
                With the team
              </span>
              <span
                className="block text-[11px] font-medium leading-[15px]"
                style={{ color: COLORS.textSecondary }}
              >
                Your current sessions stay live until the new week lands.
              </span>
            </span>
          </div>
        ) : chosenTitle ? (
          <p className="text-[11px] font-bold" style={{ color: COLORS.success }}>
            Applied: {chosenTitle}
          </p>
        ) : null}

        {choices.length ? (
          <WeekDecision reason={reason} choices={choices} onChoose={onChoose} />
        ) : null}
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
          <span
            className="block text-[12px] font-medium leading-[16px] line-clamp-2"
            style={{ color: COLORS.textMuted }}
          >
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

/**
 * What happens when the week no longer fits the program.
 *
 * The member is told what actually breaks in their own session names, then
 * picks between keeping the sessions untouched and keeping the week balanced.
 * Nothing is changed behind their back, and neither option is presented as the
 * only right answer.
 */
function WeekDecision({
  reason,
  choices,
  onChoose,
}: {
  reason: string;
  choices: WeekChoice[];
  onChoose: (choice: WeekChoice) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{ background: COLORS.surfaceMuted, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <div className="flex flex-col gap-1">
        <span
          className="text-[10px] font-bold uppercase tracking-[1px]"
          style={{ color: COLORS.primaryBright }}
        >
          This week needs a decision
        </span>
        <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textSecondary }}>
          {reason}
        </p>
      </div>

      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          onClick={() => onChoose(choice)}
          className="flex items-center gap-2 rounded-xl p-3 text-left transition-opacity active:opacity-90"
          style={{
            background: choice.recommended ? "rgba(255,111,34,0.10)" : COLORS.surface,
            border: `1px solid ${choice.recommended ? "rgba(255,111,34,0.45)" : COLORS.borderSoft}`,
          }}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            {choice.recommended ? (
              <span
                className="self-start rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.6px]"
                style={{ background: "rgba(255,111,34,0.18)", color: COLORS.primaryBright }}
              >
                Coaches suggest
              </span>
            ) : null}
            <span
              className="text-[13.5px] font-bold"
              style={{ color: choice.recommended ? COLORS.primaryBright : COLORS.textPrimary }}
            >
              {choice.title}
            </span>
            <span
              className="text-[12px] font-medium leading-[16px]"
              style={{ color: COLORS.textSecondary }}
            >
              {choice.detail}
            </span>
            <span
              className="text-[12px] font-medium leading-[16px]"
              style={{ color: COLORS.textSecondary }}
            >
              {choice.tradeoff}
            </span>
            <span className="text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
              {choice.needsCoach
                ? "Rewritten by the team before it lands"
                : "Applies straight away"}
            </span>
          </span>
          <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
        </button>
      ))}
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

/* ─── Today's options ────────────────────────────────────────────────────── */

/**
 * Tapping the workout row opens the day rather than launching straight into a
 * session: run what's programmed, edit it first, swap in another session, or
 * add your own when the day is clear.
 */
function TodayOptions({
  session,
  pending,
  program,
  onStart,
  onEdit,
  onPick,
  onCardio,
  onBack,
}: {
  session: PlannedDay | null;
  pending: boolean;
  program: PlannedDay[];
  onStart: () => void;
  onEdit: () => void;
  onPick: (day: PlannedDay) => void;
  onCardio: () => void;
  onBack: () => void;
}) {
  const [picking, setPicking] = useState(false);

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader
        eyebrow="Today"
        title={session ? session.name : "No workout scheduled"}
        onBack={onBack}
      />

      <div className="flex flex-col gap-2.5 px-4">
        {pending ? (
          <div
            className="flex flex-col gap-1.5 rounded-2xl p-3.5"
            style={{ background: "rgba(255,111,34,0.10)", border: "1px solid rgba(255,111,34,0.35)" }}
          >
            <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
              {PROGRAM_BUILDING_LINE}
            </p>
            <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textSecondary }}>
              Jacob and Nuno write every program by hand. Your targets are already live, and you
              can train from any session below in the meantime.
            </p>
          </div>
        ) : null}

        {session ? (
          <>
            <ActionRow
              title="Start this workout"
              sub={`${session.exercises.length} exercises, logged set by set`}
              accent
              onClick={onStart}
            />
            <ActionRow
              title="Edit this workout"
              sub="Swap exercises, change sets and reps in your program"
              onClick={onEdit}
            />
          </>
        ) : (
          <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
            Nothing is scheduled today. Rest is part of the plan, but if you want to train you can
            pick a session, build your own, or log cardio instead.
          </p>
        )}

        <ActionRow
          title={session ? "Run a different session" : "Add a workout"}
          sub="Pick any session from your program"
          onClick={() => setPicking((v) => !v)}
        />

        {picking ? (
          <div className="flex flex-col gap-1.5">
            {program.map((day, i) => (
              <button
                key={`${day.name}-${i}`}
                type="button"
                onClick={() => {
                  onPick(day);
                  setPicking(false);
                }}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left"
                style={{ background: COLORS.surfaceMuted, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                    {day.name}
                  </span>
                  <span className="block text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                    {day.exercises.length} exercises
                  </span>
                </span>
                <ChevronRight size={16} style={{ color: COLORS.textMuted }} className="shrink-0" />
              </button>
            ))}
          </div>
        ) : null}

        <ActionRow
          title="Build your own workout"
          sub="Start from an empty session and add what you want"
          onClick={onEdit}
        />

        <ActionRow title="Log cardio instead" sub="Type, minutes and intensity" onClick={onCardio} />
      </div>
    </div>
  );
}

function ActionRow({
  title,
  sub,
  accent = false,
  onClick,
}: {
  title: string;
  sub: string;
  accent?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-3 rounded-xl p-3 text-left transition-opacity active:opacity-90"
      style={{
        background: accent ? "rgba(255,111,34,0.12)" : COLORS.surface,
        border: `1px solid ${accent ? "rgba(255,111,34,0.45)" : COLORS.borderSoft}`,
      }}
    >
      <span className="min-w-0 flex-1">
        <span
          className="block text-[15px] font-bold"
          style={{ color: accent ? COLORS.primaryBright : COLORS.textPrimary }}
        >
          {title}
        </span>
        <span
          className="block text-[12px] font-medium leading-[16px] line-clamp-2"
          style={{ color: COLORS.textMuted }}
        >
          {sub}
        </span>
      </span>
      <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
    </button>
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
