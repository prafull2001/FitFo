"use client";

import {
  Bike,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Footprints,
  Mountain,
  Plus,
  RefreshCw,
  Sparkles,
  Waves,
} from "lucide-react";
import { useState } from "react";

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
    setReactions([
      "Weekly check-in logged with photos and measurements. Your coaches review these against your daily numbers.",
      waist.trim()
        ? `Waist at ${waist.trim()} in is the metric that matters on a recomp, not just the scale.`
        : "Add a waist measurement next week. On a recomp it moves when the scale will not.",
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
              Your coaches read this with the rest of your week. Any program updates land in the morning.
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

            <Scale label="Muscle soreness" hint="7+ and your coaches ease the week" value={soreness} onChange={setSoreness} />
            <Scale label="Energy" hint="3 or under and they pull the intensity back" value={energy} onChange={setEnergy} />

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
                high stress means recovery work, never a smaller target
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
                  All good — tap here if something hurts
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
                  {pain} flagged. Your coaches swap what loads it, they don't pull your week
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

/* ─── Nutrition: the meal-swap system ────────────────────────────────────── */

/**
 * Port of the FitFo meal-swap screen: one planned meal per slot, swap cycles
 * the slot pool, "choose" lists the alternatives, ingredients are editable
 * inline, and swapping un-logs the slot so totals never count the wrong meal.
 */
export function NutritionScreen({
  targets,
  mealPlanOn = true,
  mealsReady = true,
  onAddMealPlan,
  pools = MEAL_DB,
  slots,
  custom,
  onSetIdx,
  onSetLogged,
  onAddCustom,
  onBack,
}: {
  targets: { kcal: number; p: number; c: number; f: number };
  /**
   * Whether the member has the meal plan add-on. The tracker above it is never
   * gated: targets, rings and food logging come with every membership.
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
  onBack: () => void;
}) {
  const consumed = computeConsumed(slots, custom, pools);
  const remaining = Math.max(0, targets.kcal - consumed.kcal);

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader
        eyebrow="Nutrition"
        title="Today's fuel"
        onBack={onBack}
        action={
          mealPlanOn ? null : (
            <button
              type="button"
              onClick={onAddMealPlan}
              className="flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-bold transition-opacity active:opacity-90"
              style={{ background: COLORS.primary, color: "#fff" }}
            >
              <Sparkles size={14} />
              Upgrade
            </button>
          )
        }
      />

      <div className="flex flex-col gap-3 px-4">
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

        {/* Standard nutrition: the member logs their own food into each meal.
            Upgrading swaps these for coach-written meals with swaps and
            recipes, but the tracking itself is the same and always included. */}
        {!mealPlanOn ? (
          <>
            {SLOT_KEYS.map((slotKey) => (
              <StandardSlot
                key={slotKey}
                slot={slotKey}
                foods={custom.filter((f) => f.slot === slotKey)}
                onAdd={onAddCustom}
              />
            ))}
            <p
              className="px-1 text-center text-[11px] font-medium leading-[16px]"
              style={{ color: COLORS.textMuted }}
            >
              Log what you eat and it counts against your targets. Upgrade for {MEAL_PLAN_PRICE}{" "}
              and Jacob and Nuno write these meals for you instead, with one-tap swaps and the
              macros done.
            </p>
          </>
        ) : mealsReady ? (
          SLOT_KEYS.map((slotKey, si) => (
            <MealSlot
              key={slotKey}
              slot={slotKey}
              pool={pools[slotKey]}
              idx={slots[si].idx}
              logged={slots[si].logged}
              onIdx={(i) => onSetIdx(si, i)}
              onLogged={(v) => onSetLogged(si, v)}
            />
          ))
        ) : (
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
            <p
              className="text-[12px] font-medium leading-[17px]"
              style={{ color: COLORS.textSecondary }}
            >
              Your targets above are set and you can start logging against them now. Jacob and Nuno
              build the meals around those numbers and the food rules you gave us, so the plan lands
              shortly.
            </p>
          </div>
        )}

        {/* Standard nutrition logs into the meals above, so the loose
            "ate something else" form is only for the meal-plan tier. */}
        {mealPlanOn ? <CustomFoodForm onAdd={onAddCustom} /> : null}

        {mealPlanOn && custom.length ? (
          <div
            className="flex flex-col gap-2 rounded-2xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <h3 className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
              Your own foods today
            </h3>
            {custom.map((food, i) => (
              <div key={`${food.nm}-${i}`} className="flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
                  {food.nm}
                </span>
                <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
                  {food.kcal} cal · {food.p}P
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {mealPlanOn && mealsReady ? (
          <p className="px-1 text-center text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
            Meals come from your plan and respect the food rules you set. Swapping keeps the slot and
            the macros follow the meal.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Standard nutrition: one meal, logged by the member.
 *
 * Same four meals as the paid plan and the same effect on the day's totals.
 * What the upgrade buys is not the ability to track, it is Jacob and Nuno
 * filling these in for you.
 */
function StandardSlot({
  slot,
  foods,
  onAdd,
}: {
  slot: MealSlotKey;
  foods: CustomFood[];
  onAdd: (food: CustomFood) => void;
}) {
  const meta = SLOT_META[slot];
  const kcal = foods.reduce((a, f) => a + f.kcal, 0);
  const protein = foods.reduce((a, f) => a + f.p, 0);
  const logged = foods.length > 0;

  return (
    <div
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{
        background: logged ? "rgba(49,196,141,0.06)" : COLORS.surface,
        border: `1px solid ${logged ? "rgba(49,196,141,0.35)" : COLORS.borderSoft}`,
      }}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-[18px]" aria-hidden>
          {meta.ic}
        </span>
        <span
          className="flex-1 text-[10px] font-bold uppercase tracking-[1.2px]"
          style={{ color: COLORS.textMuted }}
        >
          {meta.label}
        </span>
        <span
          className="text-[12px] font-bold"
          style={{ color: logged ? COLORS.success : COLORS.textMuted }}
        >
          {logged ? `${kcal.toLocaleString()} cal · ${protein}P` : "Nothing logged"}
        </span>
      </div>

      {foods.map((food, i) => (
        <div key={`${food.nm}-${i}`} className="flex items-center justify-between gap-3">
          <span
            className="min-w-0 flex-1 truncate text-[13.5px] font-semibold"
            style={{ color: COLORS.textPrimary }}
          >
            {food.nm}
          </span>
          <span className="shrink-0 text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            {food.kcal} cal · {food.p}P
          </span>
        </div>
      ))}

      <CustomFoodForm slot={slot} label={`Add to ${meta.label.toLowerCase()}`} onAdd={onAdd} />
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
            "Log it"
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

function CustomFoodForm({
  onAdd,
  slot,
  label,
}: {
  onAdd: (food: CustomFood) => void;
  /** Set in standard nutrition so the entry files under that meal. */
  slot?: MealSlotKey;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [nm, setNm] = useState("");
  const [kcal, setKcal] = useState("");
  const [p, setP] = useState("");

  const ready = nm.trim().length > 0 && kcal.trim().length > 0;

  const add = () => {
    if (!ready) return;
    onAdd({
      nm: nm.trim(),
      kcal: parseInt(kcal, 10) || 0,
      p: parseInt(p, 10) || 0,
      c: 0,
      f: 0,
      ...(slot ? { slot } : {}),
    });
    setNm("");
    setKcal("");
    setP("");
    setOpen(false);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center justify-center gap-2 rounded-2xl py-3 text-[13px] font-bold"
        style={{ background: COLORS.surface, border: `1px dashed ${COLORS.border}`, color: COLORS.textSecondary }}
      >
        <Plus size={15} /> {label ?? "Ate something else? Add your own food"}
      </button>
    );
  }

  return (
    <div
      className="flex flex-col gap-2 rounded-2xl p-3.5"
      style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
    >
      <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
        Add your own food
      </span>
      <input
        value={nm}
        onChange={(e) => setNm(e.target.value)}
        placeholder="Chipotle bowl"
        className="w-full rounded-xl px-3 py-2.5 text-[13px] font-medium outline-none"
        style={{
          background: COLORS.surfaceMuted,
          color: COLORS.textPrimary,
          border: `1px solid ${COLORS.borderSoft}`,
        }}
      />
      <div className="flex gap-2">
        <input
          inputMode="numeric"
          value={kcal}
          onChange={(e) => setKcal(e.target.value.replace(/\D/g, ""))}
          placeholder="Calories"
          className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[13px] font-bold outline-none"
          style={{
            background: COLORS.surfaceMuted,
            color: COLORS.textPrimary,
            border: `1px solid ${COLORS.borderSoft}`,
          }}
        />
        <input
          inputMode="numeric"
          value={p}
          onChange={(e) => setP(e.target.value.replace(/\D/g, ""))}
          placeholder="Protein g (optional)"
          className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[13px] font-bold outline-none"
          style={{
            background: COLORS.surfaceMuted,
            color: COLORS.textPrimary,
            border: `1px solid ${COLORS.borderSoft}`,
          }}
        />
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex-1 rounded-xl py-2.5 text-[13px] font-bold"
          style={{ background: COLORS.surfaceMuted, color: COLORS.textMuted }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={add}
          className="flex-1 rounded-xl py-2.5 text-[13px] font-bold disabled:opacity-40"
          style={{ background: COLORS.primary, color: "#1A0A02" }}
        >
          Log food
        </button>
      </div>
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
        <div
          className="flex items-center justify-between rounded-2xl p-3.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <div>
            <p className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
              This week
            </p>
            <p className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
              Coach target: 3 zone-2 sessions
            </p>
          </div>
          <span className="text-[15px] font-black" style={{ color: COLORS.primaryBright }}>
            {logged ? "3" : "2"} / 3
          </span>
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
              {logged.intensity.toLowerCase()} intensity · week target hit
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
