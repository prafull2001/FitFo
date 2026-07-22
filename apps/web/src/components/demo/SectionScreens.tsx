"use client";

import {
  Barcode,
  Bike,
  Bookmark,
  Calculator,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Footprints,
  Minus,
  Mountain,
  PencilLine,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  UtensilsCrossed,
  Waves,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  MEAL_PLAN_PRICE,
  checkinReactions,
  type CheckinInput,
  type HungerLevel,
  type StressLevel,
} from "@/lib/demoProgram";
import {
  MEAL_DB,
  SLOT_KEYS,
  type DemoMeal,
  type MealSlotKey,
  SLOT_META,
  computeConsumed,
  type CustomFood,
  type MealIngredient,
  type SlotState,
} from "@/lib/demoMeals";
import { searchFoods } from "@/lib/demoFoods";

import { COLORS, MACRO_COLORS } from "./demoTheme";
import { ProgressRing, ScreenHeader } from "./demoShared";

/* ─── Check-in ───────────────────────────────────────────────────────────── */

const SLEEP_CHOICES = ["<6h", "6h", "7h", "8h", "9h+"];
const SLEEP_HOURS: Record<string, number> = { "<6h": 5.5, "6h": 6, "7h": 7, "8h": 8, "9h+": 9 };
const STRESS_CHOICES: { key: StressLevel; label: string }[] = [
  { key: "calm", label: "Calm" },
  { key: "normal", label: "Normal" },
  { key: "high", label: "High" },
  { key: "maxed", label: "Maxed" },
];
const HUNGER_CHOICES: { key: HungerLevel; label: string }[] = [
  { key: "low", label: "Low" },
  { key: "ok", label: "OK" },
  { key: "high", label: "High" },
];
const PAIN_SPOTS = ["knee", "low back", "shoulder", "elbow", "hip"];

/**
 * Daily/weekly check-in: about twenty seconds, and every field earns its
 * place. Stress separates life-load from training-load, hunger collapses to
 * three chips, pain is a flag that costs nothing when you're fine, and
 * workout quality is gone because the tracker's set data already says how the
 * session went.
 */
export function CheckinScreen({
  weeklyDueLabel,
  goal,
  submitted,
  onSubmit,
  onBack,
}: {
  weeklyDueLabel: string;
  goal: string;
  submitted: boolean;
  onSubmit: (input: CheckinInput) => void;
  onBack: () => void;
}) {
  const [mode, setMode] = useState<"daily" | "weekly">("daily");
  const [weight, setWeight] = useState("");
  const [sleep, setSleep] = useState<string | null>("7h");
  const [soreness, setSoreness] = useState(3);
  const [energy, setEnergy] = useState(6);
  const [stress, setStress] = useState<StressLevel>("normal");
  const [hunger, setHunger] = useState<HungerLevel>("ok");
  const [pain, setPain] = useState<string | null>(null);
  const [painOpen, setPainOpen] = useState(false);
  const [note, setNote] = useState("");
  const [weeklyWeight, setWeeklyWeight] = useState("");
  const [waist, setWaist] = useState("");
  const [reactions, setReactions] = useState<string[] | null>(null);

  const submitWeekly = () => {
    // The waist line speaks to the member's actual goal, same as the daily
    // reactions do; a fat-loss member never reads feedback written for a recomp.
    const waistLine = waist.trim()
      ? {
          lose_fat: `Waist at ${waist.trim()} in tracked against your trend. On a cut it tells the truth faster than the scale does.`,
          build_muscle: `Waist at ${waist.trim()} in logged. On a gaining phase it is the guardrail: scale up, waist steady means the weight is going where it should.`,
          recomp: `Waist at ${waist.trim()} in is the metric that matters on a recomp, not just the scale.`,
          get_fit: `Waist at ${waist.trim()} in logged next to your weight. Together they say more than either one alone.`,
        }[goal] ?? `Waist at ${waist.trim()} in logged with your weight.`
      : {
          lose_fat: "Add a waist measurement next week. On a cut it moves before the scale settles.",
          build_muscle: "Add a waist measurement next week. It is how a gaining phase stays honest.",
          recomp: "Add a waist measurement next week. On a recomp it moves when the scale will not.",
          get_fit: "Add a waist measurement next week. It rounds out what the scale says.",
        }[goal] ?? "Add a waist measurement next week.";
    setReactions([
      "Weekly check-in logged with photos and measurements. Your coaches review these against your daily numbers.",
      waistLine,
      "Calories change at most once a week, judged on your trend rather than any single weigh-in.",
    ]);
    onSubmit({
      soreness,
      sleepHours: SLEEP_HOURS[sleep ?? "7h"] ?? 7,
      energy,
      stress,
      hunger,
      pain,
      weightLb: weeklyWeight ? parseFloat(weeklyWeight) : null,
    });
  };

  const submit = () => {
    const input: CheckinInput = {
      soreness,
      sleepHours: SLEEP_HOURS[sleep ?? "7h"] ?? 7,
      energy,
      stress,
      hunger,
      pain,
      weightLb: weight ? parseFloat(weight) : null,
    };
    setReactions(checkinReactions(input, goal));
    onSubmit(input);
  };

  if (submitted) {
    return (
      <div className="flex flex-col gap-3 pb-6 pt-1">
        <ScreenHeader eyebrow="Check-in" title="Check-in" onBack={onBack} />
        <div className="flex flex-col gap-3 px-4">
          <div
            className="flex flex-col items-center gap-2 rounded-2xl px-4 py-6 text-center"
            style={{ background: COLORS.successSoft, border: "1px solid rgba(49,196,141,0.35)" }}
          >
            <span
              className="flex h-11 w-11 items-center justify-center rounded-full"
              style={{ background: COLORS.success }}
            >
              <Check size={24} strokeWidth={3} style={{ color: "#08130E" }} />
            </span>
            <p className="text-[16px] font-bold" style={{ color: COLORS.textPrimary }}>
              Check-in sent
            </p>
            <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textSecondary }}>
              Jacob and Nuno read this with the rest of your week. Changes come with your next week.
            </p>
          </div>

          {reactions ? (
            <div
              className="flex flex-col gap-2 rounded-2xl p-3.5"
              style={{ background: "rgba(255,111,34,0.10)", border: "1px solid rgba(255,111,34,0.35)" }}
            >
              <p
                className="text-[11px] font-bold uppercase tracking-[1.1px]"
                style={{ color: COLORS.primaryBright }}
              >
                What your coaches see
              </p>
              {reactions.map((reaction) => (
                <p
                  key={reaction}
                  className="text-[12px] font-medium leading-[17px]"
                  style={{ color: COLORS.textSecondary }}
                >
                  · {reaction}
                </p>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            onClick={onBack}
            className="rounded-xl py-3 text-[14px] font-bold"
            style={{ background: COLORS.primary, color: "#1A0A02" }}
          >
            Back to today
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Check-in" title="Check-in" onBack={onBack} />

      <div className="flex flex-col gap-3 px-4">
        {/* Daily | Weekly toggle */}
        <div className="flex rounded-xl p-1" style={{ background: COLORS.surfaceMuted }}>
          {(
            [
              { key: "daily", label: "Daily · 30 sec" },
              { key: "weekly", label: `Weekly · ${weeklyDueLabel}` },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className="flex-1 rounded-lg py-2 text-[12px] font-bold transition-colors"
              style={{
                background: mode === key ? COLORS.surfaceStrong : "transparent",
                color: mode === key ? COLORS.textPrimary : COLORS.textMuted,
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "daily" ? (
          <>
            <FieldCard label="Morning weight">
              <div className="flex items-center gap-2">
                <input
                  inputMode="decimal"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="178.4"
                  className="w-24 rounded-xl px-3 py-2.5 text-[16px] font-bold outline-none"
                  style={{
                    background: COLORS.surfaceMuted,
                    color: COLORS.textPrimary,
                    border: `1px solid ${COLORS.borderSoft}`,
                  }}
                />
                <span className="text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
                  lb · feeds your 14-day trend
                </span>
              </div>
            </FieldCard>

            <FieldCard label="Sleep">
              <div className="flex gap-2">
                {SLEEP_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => setSleep(choice)}
                    className="flex-1 rounded-xl py-2 text-[13px] font-bold transition-colors"
                    style={{
                      background: sleep === choice ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                      border: `1px solid ${sleep === choice ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                      color: sleep === choice ? COLORS.primaryBright : COLORS.textSecondary,
                    }}
                  >
                    {choice}
                  </button>
                ))}
              </div>
            </FieldCard>

            <Scale label="Muscle soreness" hint="7+ counts toward a lighter week" value={soreness} onChange={setSoreness} />
            <Scale label="Energy" hint="3 or under eases intensity in the next rewrite" value={energy} onChange={setEnergy} />

            <FieldCard label="Stress today">
              <div className="flex gap-2">
                {STRESS_CHOICES.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStress(key)}
                    className="flex-1 rounded-xl py-2.5 text-[12px] font-bold transition-colors"
                    style={{
                      background: stress === key ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                      border: `1px solid ${stress === key ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                      color: stress === key ? COLORS.primaryBright : COLORS.textSecondary,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                High stress means recovery work, never a smaller target
              </span>
            </FieldCard>

            <FieldCard label="Hunger">
              <div className="flex gap-2">
                {HUNGER_CHOICES.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setHunger(key)}
                    className="flex-1 rounded-xl py-2.5 text-[12px] font-bold transition-colors"
                    style={{
                      background: hunger === key ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                      border: `1px solid ${hunger === key ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                      color: hunger === key ? COLORS.primaryBright : COLORS.textSecondary,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </FieldCard>

            <FieldCard label="Any joint pain?">
              {!painOpen && !pain ? (
                <button
                  type="button"
                  onClick={() => setPainOpen(true)}
                  className="rounded-xl py-2.5 text-[12px] font-bold"
                  style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary, border: `1px solid ${COLORS.borderSoft}` }}
                >
                  All good. Tap here if something hurts
                </button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {PAIN_SPOTS.map((spot) => (
                    <button
                      key={spot}
                      type="button"
                      onClick={() => {
                        setPain(pain === spot ? null : spot);
                        if (pain === spot) setPainOpen(false);
                      }}
                      className="rounded-xl px-3 py-2 text-[12px] font-bold transition-colors"
                      style={{
                        background: pain === spot ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                        border: `1px solid ${pain === spot ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                        color: pain === spot ? COLORS.primaryBright : COLORS.textSecondary,
                      }}
                    >
                      {spot}
                    </button>
                  ))}
                </div>
              )}
              {pain ? (
                <span className="text-[11px] font-medium" style={{ color: COLORS.primaryBright }}>
                  {pain} flagged. Your coaches swap what loads it, they don&apos;t pull your week
                </span>
              ) : null}
            </FieldCard>
          </>
        ) : (
          <>
            <FieldCard label="Progress photos">
              <div className="flex gap-2.5">
                {["Front", "Side"].map((pose) => (
                  <div
                    key={pose}
                    className="flex h-28 flex-1 flex-col items-center justify-center gap-1.5 rounded-xl"
                    style={{ background: COLORS.surfaceMuted, border: `1px dashed ${COLORS.border}` }}
                  >
                    <Camera size={20} style={{ color: COLORS.textMuted }} />
                    <span className="text-[11px] font-bold" style={{ color: COLORS.textMuted }}>
                      {pose}
                    </span>
                  </div>
                ))}
              </div>
            </FieldCard>

            <FieldCard label="Measurements">
              <div className="flex gap-2.5">
                {[
                  { label: "Weight (lb)", placeholder: "178.4" },
                  { label: "Waist (in)", placeholder: "33.5" },
                ].map((field) => (
                  <label key={field.label} className="flex flex-1 flex-col gap-1">
                    <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                      {field.label}
                    </span>
                    <input
                      inputMode="decimal"
                      placeholder={field.placeholder}
                      value={field.label.startsWith("Weight") ? weeklyWeight : waist}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^0-9.]/g, "");
                        if (field.label.startsWith("Weight")) setWeeklyWeight(v);
                        else setWaist(v);
                      }}
                      className="w-full rounded-xl px-3 py-2.5 text-[15px] font-bold outline-none"
                      style={{
                        background: COLORS.surfaceMuted,
                        color: COLORS.textPrimary,
                        border: `1px solid ${COLORS.borderSoft}`,
                      }}
                    />
                  </label>
                ))}
              </div>
            </FieldCard>
          </>
        )}

        <FieldCard label={mode === "daily" ? "Anything for your coach?" : "Biggest win this week?"}>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={mode === "daily" ? "Optional" : "And what got in the way, if anything"}
            className="w-full resize-none rounded-xl px-3 py-2.5 text-[13px] font-medium outline-none"
            style={{
              background: COLORS.surfaceMuted,
              color: COLORS.textPrimary,
              border: `1px solid ${COLORS.borderSoft}`,
            }}
          />
        </FieldCard>

        <button
          type="button"
          onClick={mode === "daily" ? submit : submitWeekly}
          className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          {mode === "daily" ? "Submit daily check-in" : "Submit weekly check-in"}
        </button>
      </div>
    </div>
  );
}

function FieldCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** 0–10 slider matching the engine's scales. */
function Scale({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-2xl p-3.5"
      style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <div className="flex items-baseline justify-between">
        <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
          {label}
        </span>
        <span className="text-[15px] font-black tabular-nums" style={{ color: COLORS.primaryBright }}>
          {value}/10
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={10}
        step={1}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="w-full accent-[#FF6F22]"
      />
      <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
        {hint}
      </span>
    </div>
  );
}

/* ─── Nutrition: the Fuel tracker ────────────────────────────────────────── */

const DAY_MS = 86_400_000;

function dayOf(offset: number): Date {
  return new Date(Date.now() + offset * DAY_MS);
}

/** "Today" / "Yesterday" / "Tomorrow", then a short weekday date. */
function dayLabel(offset: number): string {
  if (offset === 0) return "Today";
  if (offset === -1) return "Yesterday";
  if (offset === 1) return "Tomorrow";
  return dayOf(offset).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function fullDayLabel(offset: number): string {
  return dayOf(offset).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function clockNow(): string {
  return new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function newLogId(): string {
  return `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function toNum(value: string): number {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The six ways into the food log, in the order the app fans them out. */
const LOG_ACTIONS = [
  { key: "scan", label: "Scan meal", Icon: Camera },
  { key: "describe", label: "Describe", Icon: PencilLine },
  { key: "search", label: "Search", Icon: Search },
  { key: "barcode", label: "Barcode", Icon: Barcode },
  { key: "saved", label: "Saved", Icon: Bookmark },
  { key: "quick", label: "Macros", Icon: Calculator },
] as const;

type LogAction = (typeof LOG_ACTIONS)[number]["key"];
type SheetMode = "menu" | LogAction | "review";

type FoodDraft = { nm: string; detail?: string; kcal: number; p: number; c: number; f: number };

const EMPTY_DRAFT: FoodDraft = { nm: "", kcal: 0, p: 0, c: 0, f: 0 };

/**
 * Fuel: the food log every member gets.
 *
 * Day by day rather than fixed meal slots, because that is how people eat. The
 * rings on top are the day's targets, the list under them is what actually went
 * in and when, and the + opens the six ways to add something. The coach-written
 * meal plan is the paid add-on and sits under "Suggested" once it lands, but
 * none of the tracking is gated behind it.
 */
export function NutritionScreen({
  targets,
  coaching = false,
  mealPlanOn = true,
  mealsReady = true,
  onAddMealPlan,
  pools = MEAL_DB,
  slots,
  custom,
  onSetIdx,
  onSetLogged,
  onAddCustom,
  onRemoveCustom,
  onBack,
}: {
  targets: { kcal: number; p: number; c: number; f: number };
  /**
   * True on a 2:1 Coaching membership. The written meals are included there,
   * so no upgrade button and no add-on price may ever render for this member.
   */
  coaching?: boolean;
  /**
   * Whether the member has the meal plan add-on. The tracker is never gated:
   * targets, rings, the log and every way of adding to it come with every
   * membership.
   */
  mealPlanOn?: boolean;
  /**
   * Targets are calculated from the intake and live immediately. The meals
   * built around them are written by hand, so they arrive a beat later.
   */
  mealsReady?: boolean;
  onAddMealPlan?: () => void;
  pools?: Record<MealSlotKey, DemoMeal[]>;
  slots: SlotState[];
  custom: CustomFood[];
  onSetIdx: (si: number, i: number) => void;
  onSetLogged: (si: number, v: boolean) => void;
  onAddCustom: (food: CustomFood) => void;
  onRemoveCustom: (id: string) => void;
  onBack: () => void;
}) {
  const [day, setDay] = useState(0);
  const [showTargets, setShowTargets] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetMode | null>(null);
  const [draft, setDraft] = useState<FoodDraft>(EMPTY_DRAFT);
  const [undo, setUndo] = useState<CustomFood | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  // The undo offer expires the way it does on the phone.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(t);
  }, [undo]);

  const consumed = computeConsumed(slots, custom, pools, day);
  const remaining = Math.max(0, targets.kcal - consumed.kcal);
  const entries = custom.filter((f) => (f.day ?? 0) === day);
  const addLabel = day === 0 ? "Add to today" : "Add to this day";

  /** Foods already logged this session, newest first, one row per food. */
  const saved = custom
    .slice()
    .reverse()
    .filter((f, i, all) => all.findIndex((x) => x.nm === f.nm) === i);

  const openSheet = (mode: SheetMode, prefill?: FoodDraft) => {
    setMenuOpen(false);
    setCopyNote(null);
    setDraft(prefill ?? EMPTY_DRAFT);
    setSheet(mode);
  };

  const logFood = (food: FoodDraft) => {
    onAddCustom({
      id: newLogId(),
      nm: food.nm.trim() || "Quick add",
      detail: food.detail,
      kcal: food.kcal,
      p: food.p,
      c: food.c,
      f: food.f,
      at: clockNow(),
      day,
    });
    setSheet(null);
    setDraft(EMPTY_DRAFT);
  };

  const removeEntry = (entry: CustomFood) => {
    onRemoveCustom(entry.id);
    setUndo(entry);
  };

  if (sheet) {
    return (
      <LoggingSheet
        mode={sheet}
        draft={draft}
        setDraft={setDraft}
        addLabel={addLabel}
        saved={saved}
        onMode={(next, prefill) => openSheet(next, prefill)}
        onLog={logFood}
        onClose={() => {
          setSheet(null);
          setDraft(EMPTY_DRAFT);
        }}
      />
    );
  }

  return (
    <div className="relative flex min-h-full flex-col gap-3 pb-4 pt-1">
      <ScreenHeader
        eyebrow="Nutrition"
        title="Fuel"
        onBack={onBack}
        action={
          coaching || mealPlanOn ? null : (
            <button
              type="button"
              onClick={onAddMealPlan}
              className="flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-bold transition-opacity active:opacity-90"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              <UtensilsCrossed size={14} />
              Upgrade
            </button>
          )
        }
      />

      {/* pb-24 keeps the last block readable above the floating + button. */}
      <div className="flex flex-col gap-3 px-4 pb-24">
        {/* Date navigator: the title jumps back to today, the chevrons walk the
            days, the slider opens the targets the rings are drawn against. */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDay(0)}
            disabled={day === 0}
            className="min-w-0 flex-1 text-left"
          >
            <p className="truncate text-[22px] font-black tracking-[-0.6px]" style={{ color: COLORS.textPrimary }}>
              {dayLabel(day)}
            </p>
            <p className="truncate text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
              {fullDayLabel(day)}
            </p>
          </button>
          <button
            type="button"
            aria-label="Previous day"
            onClick={() => {
              setDay((d) => d - 1);
              setUndo(null);
              setCopyNote(null);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ background: COLORS.surfaceStrong }}
          >
            <ChevronLeft size={16} style={{ color: COLORS.textMuted }} />
          </button>
          <button
            type="button"
            aria-label="Next day"
            onClick={() => {
              setDay((d) => d + 1);
              setUndo(null);
              setCopyNote(null);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ background: COLORS.surfaceStrong }}
          >
            <ChevronRight size={16} style={{ color: COLORS.textMuted }} />
          </button>
          <button
            type="button"
            aria-label="Nutrition targets"
            onClick={() => setShowTargets((v) => !v)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ background: showTargets ? "rgba(255,111,34,0.16)" : COLORS.surfaceStrong }}
          >
            <SlidersHorizontal size={15} style={{ color: COLORS.primary }} />
          </button>
        </div>

        {showTargets ? (
          <div
            className="flex flex-col gap-2 rounded-2xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <h3 className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
              Your daily targets
            </h3>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {[
                { k: "Calories", v: `${targets.kcal.toLocaleString()}` },
                { k: "Protein", v: `${targets.p}g` },
                { k: "Carbs", v: `${targets.c}g` },
                { k: "Fat", v: `${targets.f}g` },
              ].map((row) => (
                <span key={row.k} className="text-[12px] font-medium" style={{ color: COLORS.textSecondary }}>
                  {row.k}{" "}
                  <span className="font-bold" style={{ color: COLORS.textPrimary }}>
                    {row.v}
                  </span>
                </span>
              ))}
            </div>
            <p className="text-[11.5px] font-medium leading-[16px]" style={{ color: COLORS.textMuted }}>
              These come from your intake. Jacob and Nuno adjust them from your check-ins, so you
              never have to guess at the numbers yourself.
            </p>
          </div>
        ) : null}

        {/* Rings */}
        <div
          className="flex flex-col items-center gap-3 rounded-3xl p-4"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <ProgressRing
            progress={targets.kcal > 0 ? consumed.kcal / targets.kcal : 0}
            color={COLORS.primary}
            size={132}
            stroke={12}
            track="rgba(255,255,255,0.08)"
          >
            <span className="text-[28px] font-black leading-8 tracking-[-1px]" style={{ color: COLORS.textPrimary }}>
              {remaining.toLocaleString()}
            </span>
            <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
              cal left
            </span>
          </ProgressRing>
          <p className="text-[12px] font-medium" style={{ color: COLORS.textSecondary }}>
            {consumed.kcal.toLocaleString()} of {targets.kcal.toLocaleString()} eaten
          </p>
          <div className="flex justify-center gap-5">
            {(
              [
                { key: "protein", label: "P", cur: consumed.p, tgt: targets.p },
                { key: "carbs", label: "C", cur: consumed.c, tgt: targets.c },
                { key: "fat", label: "F", cur: consumed.f, tgt: targets.f },
              ] as const
            ).map((macro) => (
              <div key={macro.key} className="flex flex-col items-center gap-1">
                <ProgressRing
                  progress={macro.tgt > 0 ? macro.cur / macro.tgt : 0}
                  color={MACRO_COLORS[macro.key]}
                  size={48}
                  stroke={5}
                  track="rgba(255,255,255,0.08)"
                >
                  <span className="text-[11px] font-bold" style={{ color: COLORS.textPrimary }}>
                    {macro.label}
                  </span>
                </ProgressRing>
                <span className="text-[10px] font-medium" style={{ color: COLORS.textMuted }}>
                  {Math.round(macro.cur)}
                  <span style={{ color: "#524B45" }}>/{macro.tgt}g</span>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* The log itself: what went in, in the order it went in. */}
        {entries.length ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-[15px] font-bold tracking-[-0.3px]" style={{ color: COLORS.textPrimary }}>
              {day === 0 ? "Today's meals" : "Logged"}
            </h3>
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center gap-2 rounded-xl px-3 py-2.5"
                style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="min-w-0 flex-1 truncate text-[13px] font-semibold"
                      style={{ color: COLORS.textPrimary }}
                    >
                      {entry.nm}
                    </span>
                    <span className="shrink-0 text-[10px] font-medium" style={{ color: "#6B6560" }}>
                      {entry.at}
                    </span>
                  </div>
                  {entry.detail ? (
                    <p
                      className="text-[11px] font-normal leading-[15px] line-clamp-2"
                      style={{ color: COLORS.textMuted }}
                    >
                      {entry.detail}
                    </p>
                  ) : null}
                  <p className="text-[11px] font-medium" style={{ color: COLORS.textSecondary }}>
                    {entry.kcal} cal · {entry.p}p · {entry.c}c · {entry.f}f
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${entry.nm}`}
                  onClick={() => removeEntry(entry)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{ background: COLORS.surfaceMuted }}
                >
                  <Trash2 size={13} style={{ color: COLORS.textMuted }} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div
            className="flex flex-col gap-3 rounded-2xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold" style={{ color: COLORS.textPrimary }}>
                {day === 0 ? "Today's log" : "Log"}
              </span>
              {day === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const yesterday = custom.filter((f) => (f.day ?? 0) === -1);
                    if (!yesterday.length) {
                      setCopyNote("Yesterday has no logged meals.");
                      return;
                    }
                    setCopyNote(null);
                    for (const food of yesterday) {
                      onAddCustom({ ...food, id: newLogId(), at: clockNow(), day: 0 });
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-semibold"
                  style={{ background: "rgba(255,111,34,0.14)", color: COLORS.primary }}
                >
                  <Copy size={13} /> Copy yesterday
                </button>
              ) : null}
            </div>
            <p className="py-1 text-center text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
              Nothing logged yet. Tap + to add your first meal.
            </p>
            {copyNote ? (
              <p className="text-center text-[11.5px] font-medium" style={{ color: COLORS.textSecondary }}>
                {copyNote}
              </p>
            ) : null}
          </div>
        )}

        {/* Suggested: the coach-written plan. Paid add-on, so it only shows for
            members who have it, and the tracker above works either way. The
            plan is written for today, so past and future days are log only. */}
        {mealPlanOn && mealsReady && day === 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-[15px] font-bold tracking-[-0.3px]" style={{ color: COLORS.textPrimary }}>
              Suggested
            </h3>
            {SLOT_KEYS.map((slotKey, si) => (
              <MealSlot
                key={slotKey}
                slot={slotKey}
                pool={pools[slotKey]}
                idx={slots[si].idx}
                logged={slots[si].logged}
                onIdx={(i) => onSetIdx(si, i)}
                onLogged={(v) => onSetLogged(si, v)}
              />
            ))}
            <p className="px-1 text-center text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
              Meals come from your plan and respect the food rules you set. Swapping keeps the slot
              and the macros follow the meal.
            </p>
          </div>
        ) : mealPlanOn && !mealsReady ? (
          <div
            className="flex flex-col gap-2 rounded-2xl p-4"
            style={{
              background: "rgba(255,111,34,0.10)",
              border: "1px solid rgba(255,111,34,0.35)",
            }}
          >
            <span className="flex items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 animate-pulse rounded-full"
                style={{ background: COLORS.primary }}
              />
              <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                Your meal plan is being written
              </span>
            </span>
            <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textSecondary }}>
              Your targets above are set and you can keep logging against them now. Jacob and Nuno
              build the meals around those numbers and the food rules you gave them, and it lands
              here once they have approved it.
            </p>
          </div>
        ) : !mealPlanOn && !coaching ? (
          <p
            className="px-1 text-center text-[11px] font-medium leading-[16px]"
            style={{ color: COLORS.textMuted }}
          >
            Logging is part of your membership. Add the meal plan for {MEAL_PLAN_PRICE} and Jacob and
            Nuno write the meals around these targets, with one-tap swaps and the macros done.
          </p>
        ) : null}
      </div>

      {/* Speed dial: dim the day behind it, fan the six ways in above the +. */}
      {menuOpen ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => setMenuOpen(false)}
          className="absolute inset-0 z-20 cursor-default"
          style={{ background: "rgba(0,0,0,0.55)" }}
        />
      ) : null}

      <div className="pointer-events-none sticky bottom-3 z-30 mt-2 flex flex-col items-end gap-3 px-4">
        {undo ? (
          <div
            className="pointer-events-auto flex w-full items-center justify-between rounded-xl px-3.5 py-3"
            style={{ background: "#1F1F1F" }}
          >
            <span className="text-[13px] font-medium" style={{ color: "#F8FAFC" }}>
              Meal removed
            </span>
            <button
              type="button"
              onClick={() => {
                onAddCustom(undo);
                setUndo(null);
              }}
              className="text-[13px] font-bold"
              style={{ color: COLORS.primary }}
            >
              Undo
            </button>
          </div>
        ) : null}

        {menuOpen
          ? LOG_ACTIONS.map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={() =>
                  // "Macros" has no sheet of its own: it is the review form
                  // opened empty, same as the card menu's manual entry.
                  action.key === "quick" ? openSheet("review") : openSheet(action.key)
                }
                className="pointer-events-auto flex items-center gap-2.5"
              >
                <span
                  className="rounded-xl px-3 py-2 text-[13px] font-semibold"
                  style={{ background: "rgba(30,30,30,0.94)", color: COLORS.textPrimary }}
                >
                  {action.label}
                </span>
                <span
                  className="flex h-11 w-11 items-center justify-center rounded-full"
                  style={{ background: "#1E1E1E", border: "1px solid rgba(255,111,34,0.28)" }}
                >
                  <action.Icon size={18} style={{ color: COLORS.primaryLight }} />
                </span>
              </button>
            ))
          : null}

        <button
          type="button"
          aria-label={menuOpen ? "Close" : "Log food"}
          onClick={() => setMenuOpen((v) => !v)}
          className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full shadow-[0_10px_30px_-6px_rgba(255,111,34,0.55)] transition-transform"
          style={{ background: COLORS.primary, transform: menuOpen ? "rotate(45deg)" : undefined }}
        >
          <Plus size={26} strokeWidth={2.5} style={{ color: "#080808" }} />
        </button>
      </div>
    </div>
  );
}

/**
 * The add-food sheet, the same six paths the phone app opens from the +.
 *
 * Scan and Barcode are the two that need a camera, so where there is none they
 * say so instead of pretending. Everything else runs here.
 */
function LoggingSheet({
  mode,
  draft,
  setDraft,
  addLabel,
  saved,
  onMode,
  onLog,
  onClose,
}: {
  mode: SheetMode;
  draft: FoodDraft;
  setDraft: (next: FoodDraft) => void;
  addLabel: string;
  saved: CustomFood[];
  onMode: (mode: SheetMode, prefill?: FoodDraft) => void;
  onLog: (food: FoodDraft) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const title =
    mode === "menu"
      ? "Add food"
      : mode === "scan"
        ? "Scan meal"
        : mode === "describe"
          ? "Describe it"
          : mode === "search"
            ? "Search foods"
            : mode === "barcode"
              ? "Barcode"
              : mode === "saved"
                ? "Saved meals"
                : "Review";

  return (
    <div className="flex min-h-full flex-col pt-1" style={{ background: COLORS.background }}>
      <div className="flex items-center gap-2 px-4 pb-3 pt-1">
        {mode === "menu" ? (
          <span className="h-9 w-9 shrink-0" />
        ) : (
          <button
            type="button"
            aria-label="Back"
            onClick={() => onMode("menu")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            style={{ background: COLORS.surfaceMuted }}
          >
            <ChevronLeft size={20} style={{ color: COLORS.textPrimary }} />
          </button>
        )}
        <h1
          className="min-w-0 flex-1 truncate text-center text-[17px] font-black tracking-[-0.4px]"
          style={{ color: COLORS.textPrimary }}
        >
          {title}
        </h1>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          style={{ background: COLORS.surfaceMuted }}
        >
          <X size={18} style={{ color: COLORS.textSecondary }} />
        </button>
      </div>

      <div className="flex flex-col gap-3 px-4 pb-6">
        {mode === "menu" ? (
          <>
            <button
              type="button"
              onClick={() => onMode("scan")}
              className="flex items-center gap-4 rounded-3xl p-4 text-left"
              style={{
                background: "rgba(255,111,34,0.10)",
                border: "1px solid rgba(255,111,34,0.30)",
              }}
            >
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
                style={{ background: COLORS.primary }}
              >
                <Camera size={22} style={{ color: "#080808" }} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-bold" style={{ color: COLORS.textPrimary }}>
                  Scan meal
                </span>
                <span className="block text-[12px] font-medium" style={{ color: COLORS.textSecondary }}>
                  Snap a photo of the plate
                </span>
              </span>
              <ChevronRight size={18} style={{ color: COLORS.primaryLight }} />
            </button>

            <div className="flex gap-2">
              {LOG_ACTIONS.filter((a) => a.key !== "scan" && a.key !== "quick").map((action) => (
                <button
                  key={action.key}
                  type="button"
                  onClick={() => onMode(action.key)}
                  className="flex flex-1 flex-col items-center gap-2 rounded-2xl py-3.5"
                  style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
                >
                  <action.Icon size={18} style={{ color: COLORS.primaryLight }} />
                  <span className="text-[11.5px] font-semibold" style={{ color: COLORS.textPrimary }}>
                    {action.label}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onMode("review", EMPTY_DRAFT)}
              className="flex items-center justify-center gap-2 py-2 text-[13px] font-semibold"
              style={{ color: COLORS.textMuted }}
            >
              <Calculator size={15} /> Enter macros manually
            </button>
          </>
        ) : null}

        {mode === "scan" || mode === "barcode" ? (
          <div
            className="flex flex-col items-center gap-3 rounded-2xl px-4 py-8 text-center"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span
              className="flex h-12 w-12 items-center justify-center rounded-full"
              style={{ background: COLORS.surfaceStrong }}
            >
              {mode === "scan" ? (
                <Camera size={22} style={{ color: COLORS.primary }} />
              ) : (
                <Barcode size={22} style={{ color: COLORS.primary }} />
              )}
            </span>
            <p className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
              Add this one another way
            </p>
            <p className="text-[12.5px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
              {mode === "scan"
                ? "Photo logging needs your camera. Search, Describe or Macros all work here."
                : "Barcode scanning needs your camera. Search, Describe or Macros all work here."}
            </p>
            <button
              type="button"
              onClick={() => onMode("search")}
              className="rounded-xl px-4 py-2.5 text-[13px] font-bold"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              Search foods instead
            </button>
          </div>
        ) : null}

        {mode === "search" ? (
          <>
            <div
              className="flex items-center gap-2 rounded-xl px-3 py-2.5"
              style={{ background: COLORS.surfaceMuted, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <Search size={15} style={{ color: COLORS.textMuted }} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search common foods"
                className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none"
                style={{ color: COLORS.textPrimary }}
              />
            </div>
            {!query.trim() ? (
              <p className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
                Recommended
              </p>
            ) : null}
            {searchFoods(query).length === 0 ? (
              <div
                className="flex flex-col items-center gap-1.5 rounded-2xl px-4 py-7 text-center"
                style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <p className="text-[13.5px] font-bold" style={{ color: COLORS.textPrimary }}>
                  No matches for {query.trim()}
                </p>
                <p className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                  Try a simpler name, or describe the whole meal.
                </p>
              </div>
            ) : (
              searchFoods(query).map((food) => (
                <button
                  key={food.id}
                  type="button"
                  onClick={() =>
                    onMode("review", {
                      nm: food.nm,
                      detail: [food.brand, food.serving].filter(Boolean).join(" · "),
                      kcal: food.kcal,
                      p: food.p,
                      c: food.c,
                      f: food.f,
                    })
                  }
                  className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left"
                  style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold" style={{ color: COLORS.textPrimary }}>
                      {food.nm}
                    </span>
                    <span className="block truncate text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                      {[food.brand, food.serving].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12px] font-bold" style={{ color: COLORS.textSecondary }}>
                    {food.kcal} cal
                  </span>
                </button>
              ))
            )}
          </>
        ) : null}

        {mode === "describe" ? (
          <>
            <p className="text-[12.5px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
              Write what you ate and the numbers you have. Anything you leave at zero stays at zero.
            </p>
            <input
              autoFocus
              value={draft.nm}
              onChange={(e) => setDraft({ ...draft, nm: e.target.value })}
              placeholder="What did you eat?"
              className="w-full rounded-xl px-3 py-3 text-[14px] font-medium outline-none"
              style={{
                background: COLORS.surfaceMuted,
                color: COLORS.textPrimary,
                border: `1px solid ${COLORS.borderSoft}`,
              }}
            />
            <div className="flex flex-col gap-2">
              {[
                { key: "kcal" as const, label: "Calories" },
                { key: "p" as const, label: "Protein (g)" },
                { key: "c" as const, label: "Carbs (g)" },
                { key: "f" as const, label: "Fat (g)" },
              ].map((field) => (
                <div key={field.key} className="flex items-center gap-2">
                  <span className="flex-1 text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
                    {field.label}
                  </span>
                  <input
                    inputMode="numeric"
                    value={draft[field.key] ? String(draft[field.key]) : ""}
                    onChange={(e) =>
                      setDraft({ ...draft, [field.key]: toNum(e.target.value.replace(/\D/g, "")) })
                    }
                    placeholder="0"
                    className="w-24 rounded-xl px-3 py-2.5 text-right text-[13px] font-bold outline-none"
                    style={{
                      background: COLORS.surfaceMuted,
                      color: COLORS.textPrimary,
                      border: `1px solid ${COLORS.borderSoft}`,
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
                Try
              </span>
              {[
                { nm: "Chicken, rice and broccoli", kcal: 540, p: 50, c: 55, f: 10 },
                { nm: "2 eggs, avocado toast, coffee", kcal: 470, p: 20, c: 34, f: 27 },
                { nm: "Greek yogurt, banana, peanut butter", kcal: 425, p: 25, c: 45, f: 17 },
              ].map((example) => (
                <button
                  key={example.nm}
                  type="button"
                  onClick={() => setDraft({ ...example })}
                  className="rounded-xl px-3 py-2.5 text-left text-[12.5px] font-medium"
                  style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
                >
                  {example.nm}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!draft.nm.trim() || draft.kcal <= 0}
              onClick={() => onLog(draft)}
              className="rounded-xl py-3 text-[14px] font-bold disabled:opacity-40"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              Log this meal
            </button>
          </>
        ) : null}

        {mode === "saved" ? (
          saved.length ? (
            <>
              <p className="text-[11px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
                Recent
              </p>
              {saved.map((food) => (
                <button
                  key={food.id}
                  type="button"
                  onClick={() =>
                    onMode("review", {
                      nm: food.nm,
                      detail: food.detail,
                      kcal: food.kcal,
                      p: food.p,
                      c: food.c,
                      f: food.f,
                    })
                  }
                  className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left"
                  style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold" style={{ color: COLORS.textPrimary }}>
                      {food.nm}
                    </span>
                    <span className="block truncate text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                      {food.kcal} cal · {food.p}p · {food.c}c · {food.f}f
                    </span>
                  </span>
                  <ChevronRight size={16} style={{ color: COLORS.textMuted }} />
                </button>
              ))}
            </>
          ) : (
            <div
              className="flex flex-col items-center gap-1.5 rounded-2xl px-4 py-8 text-center"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <Bookmark size={20} style={{ color: COLORS.textMuted }} />
              <p className="text-[13.5px] font-bold" style={{ color: COLORS.textPrimary }}>
                No saved meals yet
              </p>
              <p className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                Meals you log show up here for one-tap reuse.
              </p>
            </div>
          )
        ) : null}

        {mode === "review" ? (
          <>
            <input
              value={draft.nm}
              onChange={(e) => setDraft({ ...draft, nm: e.target.value })}
              placeholder="Meal name"
              className="w-full rounded-xl px-3 py-3 text-[16px] font-bold outline-none"
              style={{
                background: COLORS.surfaceMuted,
                color: COLORS.textPrimary,
                border: `1px solid ${COLORS.borderSoft}`,
              }}
            />
            {draft.detail ? (
              <p className="px-1 text-[11.5px] font-medium" style={{ color: COLORS.textMuted }}>
                {draft.detail}
              </p>
            ) : null}

            <div
              className="flex items-center justify-between gap-3 rounded-2xl px-3 py-4"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <button
                type="button"
                aria-label="Decrease calories"
                onClick={() => setDraft({ ...draft, kcal: Math.max(0, draft.kcal - 10) })}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                style={{ background: COLORS.surfaceMuted }}
              >
                <Minus size={16} style={{ color: COLORS.textSecondary }} />
              </button>
              <div className="flex min-w-0 flex-1 flex-col items-center">
                <input
                  inputMode="numeric"
                  value={draft.kcal ? String(draft.kcal) : ""}
                  onChange={(e) => setDraft({ ...draft, kcal: toNum(e.target.value.replace(/\D/g, "")) })}
                  placeholder="0"
                  className="w-full bg-transparent text-center text-[34px] font-black leading-9 tracking-[-1px] outline-none"
                  style={{ color: COLORS.textPrimary }}
                />
                <span className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                  calories
                </span>
              </div>
              <button
                type="button"
                aria-label="Increase calories"
                onClick={() => setDraft({ ...draft, kcal: draft.kcal + 10 })}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                style={{ background: COLORS.surfaceMuted }}
              >
                <Plus size={16} style={{ color: COLORS.textSecondary }} />
              </button>
            </div>

            <div className="flex gap-2">
              {(
                [
                  { key: "p" as const, label: "PROTEIN", color: MACRO_COLORS.protein },
                  { key: "c" as const, label: "CARBS", color: MACRO_COLORS.carbs },
                  { key: "f" as const, label: "FAT", color: MACRO_COLORS.fat },
                ]
              ).map((macro) => (
                <div
                  key={macro.key}
                  className="flex flex-1 flex-col items-center gap-1.5 rounded-2xl py-3"
                  style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
                >
                  <span className="text-[10px] font-bold tracking-[0.8px]" style={{ color: macro.color }}>
                    {macro.label}
                  </span>
                  <div className="flex items-baseline gap-0.5">
                    <input
                      inputMode="numeric"
                      value={draft[macro.key] ? String(draft[macro.key]) : ""}
                      onChange={(e) =>
                        setDraft({ ...draft, [macro.key]: toNum(e.target.value.replace(/\D/g, "")) })
                      }
                      placeholder="0"
                      className="w-8 bg-transparent text-right text-[17px] font-bold outline-none"
                      style={{ color: COLORS.textPrimary }}
                    />
                    <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                      g
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      aria-label={`Decrease ${macro.label.toLowerCase()}`}
                      onClick={() =>
                        setDraft({ ...draft, [macro.key]: Math.max(0, draft[macro.key] - 1) })
                      }
                      className="flex h-6 w-6 items-center justify-center rounded-md"
                      style={{ background: COLORS.surfaceMuted }}
                    >
                      <Minus size={12} style={{ color: COLORS.textSecondary }} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Increase ${macro.label.toLowerCase()}`}
                      onClick={() => setDraft({ ...draft, [macro.key]: draft[macro.key] + 1 })}
                      className="flex h-6 w-6 items-center justify-center rounded-md"
                      style={{ background: COLORS.surfaceMuted }}
                    >
                      <Plus size={12} style={{ color: COLORS.textSecondary }} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={draft.kcal <= 0 && draft.p <= 0 && draft.c <= 0 && draft.f <= 0}
              onClick={() => onLog(draft)}
              className="rounded-xl py-3 text-[14px] font-bold disabled:opacity-40"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              {addLabel}
            </button>
            <button
              type="button"
              onClick={() => onMode("menu")}
              className="py-1 text-center text-[12.5px] font-semibold"
              style={{ color: COLORS.textMuted }}
            >
              Start over
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** One slot card: current meal + log / swap / choose / recipe-edit paths. */
function MealSlot({
  slot,
  pool,
  idx,
  logged,
  onIdx,
  onLogged,
}: {
  slot: (typeof SLOT_KEYS)[number];
  pool: DemoMeal[];
  idx: number;
  logged: boolean;
  onIdx: (i: number) => void;
  onLogged: (v: boolean) => void;
}) {
  const list = pool.length ? pool : MEAL_DB[slot];
  const meal = list[Math.min(idx, list.length - 1)];
  const [ings, setIngs] = useState<MealIngredient[]>(meal.ings);
  const [showAlts, setShowAlts] = useState(false);
  const [showRecipe, setShowRecipe] = useState(false);

  // Swapping un-logs the slot so totals never count the wrong meal.
  const setMeal = (i: number) => {
    onIdx(i);
    setIngs(list[i].ings);
    setShowAlts(false);
    onLogged(false);
  };
  const swap = () => setMeal((idx + 1) % list.length);
  const alts = list.map((m, i) => ({ m, i })).filter((x) => x.i !== idx);

  return (
    <div
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{
        background: logged ? "rgba(49,196,141,0.06)" : COLORS.surface,
        border: `1px solid ${logged ? "rgba(49,196,141,0.35)" : COLORS.borderSoft}`,
      }}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-[18px]">{SLOT_META[slot].ic}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[1px]" style={{ color: COLORS.textMuted }}>
            {SLOT_META[slot].label}
          </p>
          <p className="truncate text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
            {meal.nm}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onLogged(!logged)}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors"
          style={{
            background: logged ? COLORS.success : "rgba(255,111,34,0.16)",
            color: logged ? "#08130E" : COLORS.primaryBright,
            border: `1px solid ${logged ? COLORS.success : "rgba(255,111,34,0.45)"}`,
          }}
        >
          {logged ? (
            <>
              <Check size={12} strokeWidth={3} /> Logged
            </>
          ) : (
            "Tap to log"
          )}
        </button>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold" style={{ color: COLORS.textSecondary }}>
          {meal.kcal} cal · {meal.p}P / {meal.c}C / {meal.f}F
        </span>
        {meal.tags.map((tag) => (
          <span
            key={tag}
            className="rounded-full px-1.5 py-0.5 text-[9px] font-bold"
            style={{ background: COLORS.surfaceStrong, color: COLORS.textMuted }}
          >
            {tag}
          </span>
        ))}
      </div>

      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={swap}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[11px] font-bold"
          style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
        >
          <RefreshCw size={12} /> Swap
        </button>
        <button
          type="button"
          onClick={() => {
            setShowAlts((v) => !v);
            setShowRecipe(false);
          }}
          className="flex-1 rounded-lg py-2 text-[11px] font-bold"
          style={{
            background: showAlts ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
            color: showAlts ? COLORS.primaryBright : COLORS.textSecondary,
          }}
        >
          Choose my own
        </button>
        <button
          type="button"
          onClick={() => {
            setShowRecipe((v) => !v);
            setShowAlts(false);
          }}
          className="flex flex-1 items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-bold"
          style={{
            background: showRecipe ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
            color: showRecipe ? COLORS.primaryBright : COLORS.textSecondary,
          }}
        >
          Recipe {showRecipe ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {showAlts ? (
        <div className="flex flex-col gap-1.5">
          {alts.map(({ m, i }) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMeal(i)}
              className="flex items-center justify-between rounded-xl px-3 py-2.5 text-left"
              style={{ background: COLORS.surfaceMuted }}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {m.nm}
                </span>
                <span className="block text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                  {m.kcal} cal · {m.p}P / {m.c}C / {m.f}F
                </span>
              </span>
              <span className="text-[11px] font-bold" style={{ color: COLORS.primaryBright }}>
                Use this
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {showRecipe ? (
        <div className="flex flex-col gap-2">
          <p
            className="rounded-xl px-3 py-2 text-[12px] font-medium leading-[17px]"
            style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
          >
            {meal.recipe}
          </p>
          {ings.map((ig, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input
                value={ig.q}
                onChange={(e) =>
                  setIngs(ings.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))
                }
                className="w-20 rounded-lg px-2 py-1.5 text-[12px] font-bold outline-none"
                style={{
                  background: COLORS.surfaceMuted,
                  color: COLORS.textPrimary,
                  border: `1px solid ${COLORS.borderSoft}`,
                }}
              />
              <input
                value={ig.it}
                onChange={(e) =>
                  setIngs(ings.map((x, j) => (j === i ? { ...x, it: e.target.value } : x)))
                }
                className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-[12px] font-medium outline-none"
                style={{
                  background: COLORS.surfaceMuted,
                  color: COLORS.textPrimary,
                  border: `1px solid ${COLORS.borderSoft}`,
                }}
              />
              <button
                type="button"
                onClick={() => setIngs(ings.filter((_, j) => j !== i))}
                aria-label="Remove ingredient"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[13px] font-bold"
                style={{ background: COLORS.surfaceStrong, color: COLORS.textMuted }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setIngs([...ings, { q: "", it: "" }])}
            className="self-start text-[12px] font-bold"
            style={{ color: COLORS.primaryBright }}
          >
            + Add ingredient
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ─── Cardio ─────────────────────────────────────────────────────────────── */

const CARDIO_TYPES = [
  { key: "walk", label: "Incline walk", Icon: Mountain },
  { key: "bike", label: "Zone 2 bike", Icon: Bike },
  { key: "run", label: "Easy run", Icon: Footprints },
  { key: "swim", label: "Swim", Icon: Waves },
];

const CARDIO_MINUTES = ["15", "30", "45", "60", "Custom"];
const CARDIO_INTENSITIES = ["Easy", "Moderate", "Hard"];

/** Pick a modality, duration (preset or custom) and intensity, then log it. */
export function CardioScreen({
  logged,
  onLog,
  onBack,
}: {
  logged: { type: string; minutes: string; intensity: string } | null;
  onLog: (entry: { type: string; minutes: string; intensity: string } | null) => void;
  onBack: () => void;
}) {
  const [type, setType] = useState(CARDIO_TYPES[0].key);
  const [minutes, setMinutes] = useState("30");
  const [customMinutes, setCustomMinutes] = useState("");
  const [intensity, setIntensity] = useState("Moderate");

  const resolvedMinutes = minutes === "Custom" ? customMinutes.trim() : minutes;
  const canLog = /^\d+$/.test(resolvedMinutes) && Number(resolvedMinutes) > 0;

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Cardio" title="Cardio" onBack={onBack} />

      <div className="flex flex-col gap-3 px-4">
        {/* Only what this member has actually logged today. No invented weekly
            counts and no coach-target counters that nothing in state backs. */}
        <div
          className="flex flex-col gap-0.5 rounded-2xl p-3.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
            Today
          </p>
          <p className="text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
            {logged
              ? `${CARDIO_TYPES.find((t) => t.key === logged.type)?.label ?? "Cardio"} · ${logged.minutes} min · ${logged.intensity.toLowerCase()}`
              : "Nothing logged yet. What you log is what next week gets written from."}
          </p>
        </div>

        {logged ? (
          <div
            className="flex flex-col items-center gap-3 rounded-2xl px-4 py-8 text-center"
            style={{ background: COLORS.successSoft, border: "1px solid rgba(49,196,141,0.35)" }}
          >
            <span
              className="flex h-12 w-12 items-center justify-center rounded-full"
              style={{ background: COLORS.success }}
            >
              <Check size={26} strokeWidth={3} style={{ color: "#08130E" }} />
            </span>
            <p className="text-[16px] font-bold" style={{ color: COLORS.textPrimary }}>
              {logged.minutes} min logged
            </p>
            <p className="text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
              {CARDIO_TYPES.find((t) => t.key === logged.type)?.label ?? "Cardio"} ·{" "}
              {logged.intensity.toLowerCase()}{" "}
              intensity · in today&apos;s history
            </p>
            <div className="mt-1 flex w-full gap-2">
              <button
                type="button"
                onClick={() => onLog(null)}
                className="flex-1 rounded-xl py-2.5 text-[13px] font-bold"
                style={{ background: COLORS.surfaceMuted, color: COLORS.textSecondary }}
              >
                Log another
              </button>
              <button
                type="button"
                onClick={onBack}
                className="flex-1 rounded-xl py-2.5 text-[13px] font-bold"
                style={{ background: COLORS.primary, color: "#1A0A02" }}
              >
                Back to today
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className="flex flex-col gap-2.5 rounded-2xl p-3.5"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                Pick your cardio
              </span>
              <div className="grid grid-cols-2 gap-2">
                {CARDIO_TYPES.map(({ key, label, Icon }) => {
                  const active = key === type;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setType(key)}
                      className="flex items-center gap-2.5 rounded-xl px-3 py-3 text-left transition-colors"
                      style={{
                        background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                        border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                      }}
                    >
                      <Icon size={18} style={{ color: active ? COLORS.primaryBright : COLORS.textMuted }} />
                      <span
                        className="text-[13px] font-bold"
                        style={{ color: active ? COLORS.primaryBright : COLORS.textSecondary }}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="flex flex-col gap-2.5 rounded-2xl p-3.5"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                Minutes
              </span>
              <div className="flex gap-2">
                {CARDIO_MINUTES.map((choice) => {
                  const active = choice === minutes;
                  return (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => setMinutes(choice)}
                      className="flex-1 rounded-xl py-2 text-[12px] font-bold transition-colors"
                      style={{
                        background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                        border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                        color: active ? COLORS.primaryBright : COLORS.textSecondary,
                      }}
                    >
                      {choice}
                    </button>
                  );
                })}
              </div>
              {minutes === "Custom" ? (
                <div className="flex items-center gap-2">
                  <input
                    inputMode="numeric"
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(e.target.value.replace(/[^0-9]/g, ""))}
                    placeholder="e.g. 40"
                    className="w-24 rounded-xl px-3 py-2.5 text-[15px] font-bold outline-none"
                    style={{
                      background: COLORS.surfaceMuted,
                      color: COLORS.textPrimary,
                      border: `1px solid ${COLORS.borderSoft}`,
                    }}
                  />
                  <span className="text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
                    minutes
                  </span>
                </div>
              ) : null}
            </div>

            <div
              className="flex flex-col gap-2.5 rounded-2xl p-3.5"
              style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
            >
              <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
                Intensity
              </span>
              <div className="flex gap-2">
                {CARDIO_INTENSITIES.map((choice) => {
                  const active = choice === intensity;
                  return (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => setIntensity(choice)}
                      className="flex-1 rounded-xl py-2 text-[13px] font-bold transition-colors"
                      style={{
                        background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                        border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                        color: active ? COLORS.primaryBright : COLORS.textSecondary,
                      }}
                    >
                      {choice}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={!canLog}
              onClick={() => onLog({ type, minutes: resolvedMinutes, intensity })}
              className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90 disabled:opacity-40"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              Log cardio
            </button>
          </>
        )}
      </div>
    </div>
  );
}
