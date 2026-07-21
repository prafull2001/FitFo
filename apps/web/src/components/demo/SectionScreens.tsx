"use client";

import { Bike, Camera, Check, Footprints, Mountain, Plus, Waves } from "lucide-react";
import { useState } from "react";

import type { DemoDashboard, DemoTargetItem } from "@/lib/demoDashboard";

import { COLORS, MACRO_COLORS } from "./demoTheme";
import { ProgressRing, ScreenHeader } from "./demoShared";

/* ─── Check-in ───────────────────────────────────────────────────────────── */

const SLEEP_CHOICES = ["<6h", "6h", "7h", "8h", "9h+"];
const ENERGY_CHOICES = ["1", "2", "3", "4", "5"];
const MOOD_CHOICES = ["😫", "😕", "🙂", "😄", "🔥"];

/**
 * Daily/weekly check-in. One checklist slot on Home covers both: the daily
 * habit is the default, the weekly (photos + measurements) lives one tap away
 * on the segmented control. Submitting either marks the slot done.
 */
export function CheckinScreen({
  weeklyDueLabel,
  submitted,
  onSubmit,
  onBack,
}: {
  weeklyDueLabel: string;
  submitted: boolean;
  onSubmit: () => void;
  onBack: () => void;
}) {
  const [mode, setMode] = useState<"daily" | "weekly">("daily");
  const [weight, setWeight] = useState("");
  const [sleep, setSleep] = useState<string | null>(null);
  const [energy, setEnergy] = useState<string | null>(null);
  const [mood, setMood] = useState<string | null>(null);
  const [note, setNote] = useState("");

  if (submitted) {
    return (
      <div className="flex flex-col gap-3 px-0 pb-6 pt-1">
        <ScreenHeader eyebrow="Check-in" title="Check-in" onBack={onBack} />
        <div className="px-4">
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
              Check-in sent
            </p>
            <p className="max-w-[240px] text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
              Your coaches see this in their morning review. In the app you get a reply, in the demo you get a high five.
            </p>
            <button
              type="button"
              onClick={onBack}
              className="mt-1 rounded-xl px-5 py-2.5 text-[14px] font-bold"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              Back to today
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Check-in" title="Check-in" onBack={onBack} />

      <div className="flex flex-col gap-3 px-4">
        {/* Daily | Weekly toggle */}
        <div
          className="flex rounded-xl p-1"
          style={{ background: COLORS.surfaceMuted }}
        >
          {(
            [
              { key: "daily", label: "Daily · 20 sec" },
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
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder="178.4"
                  className="w-24 rounded-xl px-3 py-2.5 text-[16px] font-bold outline-none"
                  style={{
                    background: COLORS.surfaceMuted,
                    color: COLORS.textPrimary,
                    border: `1px solid ${COLORS.borderSoft}`,
                  }}
                />
                <span className="text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
                  lb
                </span>
              </div>
            </FieldCard>

            <FieldCard label="Sleep">
              <ChipRow choices={SLEEP_CHOICES} value={sleep} onChange={setSleep} />
            </FieldCard>

            <FieldCard label="Energy">
              <ChipRow choices={ENERGY_CHOICES} value={energy} onChange={setEnergy} />
            </FieldCard>

            <FieldCard label="Mood">
              <ChipRow choices={MOOD_CHOICES} value={mood} onChange={setMood} large />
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
                    style={{
                      background: COLORS.surfaceMuted,
                      border: `1px dashed ${COLORS.border}`,
                    }}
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
          onClick={onSubmit}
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

function ChipRow({
  choices,
  value,
  onChange,
  large = false,
}: {
  choices: string[];
  value: string | null;
  onChange: (next: string) => void;
  large?: boolean;
}) {
  return (
    <div className="flex gap-2">
      {choices.map((choice) => {
        const active = choice === value;
        return (
          <button
            key={choice}
            type="button"
            onClick={() => onChange(choice)}
            className={`flex-1 rounded-xl py-2 font-bold transition-colors ${large ? "text-[18px]" : "text-[13px]"}`}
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
  );
}

/* ─── Nutrition ──────────────────────────────────────────────────────────── */

/** Quick-add meals in the voice of the meal library. Values are per serving. */
const QUICK_MEALS = [
  { name: "Sesame chicken bowl", calories: 620, protein: 48 },
  { name: "Greek yogurt + berries", calories: 280, protein: 24 },
  { name: "Turkey chili", calories: 540, protein: 42 },
  { name: "Protein oats", calories: 430, protein: 32 },
];

/**
 * Fuel screen with a working quick-add: logging a meal bumps the rings and
 * marks the Nutrition slot done on Home. State lives in the shell so the Home
 * subtitle stays in sync.
 */
export function NutritionScreen({
  dashboard,
  loggedMeals,
  onLogMeal,
  onBack,
}: {
  dashboard: DemoDashboard;
  loggedMeals: { name: string; calories: number; protein: number }[];
  onLogMeal: (meal: { name: string; calories: number; protein: number }) => void;
  onBack: () => void;
}) {
  const items = dashboard.daily_targets?.available ? dashboard.daily_targets.items : [];
  const byKey = new Map(items.map((item) => [item.key, item]));

  const extraCalories = loggedMeals.reduce((sum, meal) => sum + meal.calories, 0);
  const extraProtein = loggedMeals.reduce((sum, meal) => sum + meal.protein, 0);

  const withExtra = (item: DemoTargetItem | undefined, extra: number) =>
    item
      ? {
          ...item,
          current: item.current + extra,
          progress: item.target > 0 ? (item.current + extra) / item.target : 0,
        }
      : undefined;

  const calories = withExtra(byKey.get("calories"), extraCalories);
  const protein = withExtra(byKey.get("protein"), extraProtein);

  const logged = Math.round(calories?.current ?? 0);
  const target = Math.round(calories?.target ?? 0);
  const remaining = Math.max(0, target - logged);

  return (
    <div className="flex flex-col gap-3 pb-6 pt-1">
      <ScreenHeader eyebrow="Nutrition" title="Today's fuel" onBack={onBack} />

      <div className="flex flex-col gap-3 px-4">
        {calories ? (
          <div
            className="flex flex-col items-center gap-3 rounded-3xl p-5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <ProgressRing
              progress={calories.progress}
              color={COLORS.primary}
              size={150}
              stroke={13}
              track="rgba(255,255,255,0.08)"
            >
              <span
                className="text-[32px] font-black leading-9 tracking-[-1px]"
                style={{ color: COLORS.textPrimary }}
              >
                {remaining.toLocaleString()}
              </span>
              <span className="mt-px text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                cal left
              </span>
            </ProgressRing>
            <p className="text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
              {logged.toLocaleString()} of {target.toLocaleString()} eaten
            </p>

            {protein ? (
              <div className="flex items-center gap-2.5">
                <ProgressRing
                  progress={protein.progress}
                  color={MACRO_COLORS.protein}
                  size={44}
                  stroke={5}
                  track="rgba(255,255,255,0.08)"
                >
                  <span className="text-[11px] font-bold" style={{ color: COLORS.textPrimary }}>
                    P
                  </span>
                </ProgressRing>
                <span className="text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                  {Math.round(protein.current)}
                  <span style={{ color: "#524B45" }}>/{Math.round(protein.target)}g protein</span>
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        <div
          className="flex flex-col gap-2.5 rounded-2xl p-3.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <h3 className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
            Quick add from your plan
          </h3>
          {QUICK_MEALS.map((meal) => (
            <button
              key={meal.name}
              type="button"
              onClick={() => onLogMeal(meal)}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-opacity active:opacity-85"
              style={{ background: COLORS.surfaceMuted }}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {meal.name}
                </span>
                <span className="block text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
                  {meal.calories} cal · {meal.protein}g protein
                </span>
              </span>
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                style={{ background: "rgba(255,111,34,0.16)" }}
              >
                <Plus size={17} strokeWidth={2.5} style={{ color: COLORS.primaryBright }} />
              </span>
            </button>
          ))}
        </div>

        {loggedMeals.length ? (
          <div
            className="flex flex-col gap-2 rounded-2xl p-3.5"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <h3 className="text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
              Logged this session
            </h3>
            {loggedMeals.map((meal, i) => (
              <div key={`${meal.name}-${i}`} className="flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: COLORS.textSecondary }}>
                  {meal.name}
                </span>
                <span className="text-[12px] font-bold" style={{ color: COLORS.textMuted }}>
                  {meal.calories} cal
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="px-1 text-center text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
            In the full app you can swap any meal or scan your own. Demo logging stays in your browser.
          </p>
        )}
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

const CARDIO_MINUTES = ["15", "20", "25", "30", "45"];

/** Pick a modality + duration, log it, slot goes green on Home. */
export function CardioScreen({
  logged,
  onLog,
  onBack,
}: {
  logged: { type: string; minutes: string } | null;
  onLog: (entry: { type: string; minutes: string }) => void;
  onBack: () => void;
}) {
  const [type, setType] = useState(CARDIO_TYPES[0].key);
  const [minutes, setMinutes] = useState("25");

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
              {CARDIO_TYPES.find((t) => t.key === logged.type)?.label ?? "Cardio"} · week target hit
            </p>
            <button
              type="button"
              onClick={onBack}
              className="mt-1 rounded-xl px-5 py-2.5 text-[14px] font-bold"
              style={{ background: COLORS.primary, color: "#1A0A02" }}
            >
              Back to today
            </button>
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
                      <Icon
                        size={18}
                        style={{ color: active ? COLORS.primaryBright : COLORS.textMuted }}
                      />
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
              <ChipRow choices={CARDIO_MINUTES} value={minutes} onChange={setMinutes} />
            </div>

            <button
              type="button"
              onClick={() => onLog({ type, minutes })}
              className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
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
