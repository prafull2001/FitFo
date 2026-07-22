"use client";

import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import {
  PROGRAM_BUILDING_LINE,
  SPLIT_LABELS,
  buildTargets,
  resolveQuiz,
  type DemoConfig,
  type QuizAnswers,
} from "@/lib/demoProgram";

import { COLORS } from "./demoTheme";
import type { DemoOffer } from "./demoSession";

/**
 * Intake, taken once when a member joins.
 *
 * It asks only what the program and the daily targets are built from: whose
 * program you are running, the training setup on a custom build, and the
 * numbers behind your calories. Food rules are not asked here. They belong to
 * the written meal plan, which is a separate add-on, so the intake stays short
 * and every question in it changes something.
 */

type Step = "program" | "training" | "nutrition" | "body" | "result";

const OPT = {
  goal: [
    { key: "lose_fat", label: "Lose fat" },
    { key: "build_muscle", label: "Build muscle" },
    { key: "recomp", label: "Recomp" },
    { key: "get_fit", label: "Get fit" },
  ],
  equipment: [
    { key: "full_gym", label: "Commercial gym" },
    { key: "home_gym", label: "Home gym" },
  ],
  days: ["3", "4", "5", "6"],
  minutes: ["45", "60", "75"],
  experience: [
    { key: "new", label: "Under 1 year" },
    { key: "intermediate", label: "1–3 years" },
    { key: "advanced", label: "3+ years" },
  ],
  sex: [
    { key: "male", label: "Male" },
    { key: "female", label: "Female" },
  ],
  activity: [
    { key: "sedentary", label: "Desk, under 5k steps" },
    { key: "light", label: "5–8k steps" },
    { key: "moderate", label: "8–12k, on my feet" },
    { key: "high", label: "12k+, physical job" },
  ],
  pace: [
    { key: "steady", label: "Steady" },
    { key: "standard", label: "Standard" },
    { key: "aggressive", label: "Aggressive" },
  ],
};

/**
 * Your own build leads. The standard programs are complete programs in their
 * own right, not placeholders: picking one IS the choice, and the weekly
 * rewrite works off it the same as off a custom build.
 */
const PROGRAM_OPTIONS = [
  {
    key: "custom" as const,
    title: "Built for me",
    sub: "Answer a few questions and Jacob and Nuno write your program around your schedule, equipment and level.",
  },
  {
    key: "jacob" as const,
    title: "Jacob’s standard program",
    sub: "Start today on his 6-day push / pull / legs. Your check-ins drive the weekly rewrite from day one.",
  },
  {
    key: "nuno" as const,
    title: "Nuno’s standard program",
    sub: "Start today on his 4-day upper / lower. Rewritten every week off what you actually log.",
  },
];

/** One line naming what the member is joining, shown through the intake. */
const OFFER_LINES: Record<DemoOffer, string> = {
  "coaching-3mo": "2:1 Coaching · $250 for three months",
  "coaching-monthly": "2:1 Coaching · $125 a month",
  community: "The Community · $30 a month",
};

export function QuizFlow({
  offer = null,
  onDone,
}: {
  offer?: DemoOffer | null;
  onDone: (config: DemoConfig) => void;
}) {
  const [step, setStep] = useState<Step>("program");
  const [program, setProgram] = useState<QuizAnswers["program"] | null>(null);
  const [equipment, setEquipment] = useState<"full_gym" | "home_gym">("full_gym");
  const [days, setDays] = useState("4");
  const [minutes, setMinutes] = useState("60");
  const [experience, setExperience] = useState<"new" | "intermediate" | "advanced">("intermediate");
  const [goal, setGoal] = useState("lose_fat");
  const [sex, setSex] = useState<"male" | "female">("male");
  const [activity, setActivity] = useState("moderate");
  const [pace, setPace] = useState("standard");
  const [age, setAge] = useState("28");
  const [heightIn, setHeightIn] = useState("70");
  const [weightLb, setWeightLb] = useState("178");
  const [config, setConfig] = useState<DemoConfig | null>(null);

  const finishQuiz = () => {
    const resolved = resolveQuiz({
      program: program ?? "nuno",
      equipment,
      daysPerWeek: parseInt(days, 10),
      sessionMinutes: parseInt(minutes, 10),
      experience,
      goal,
      sex,
      age: parseInt(age, 10) || 28,
      heightIn: parseInt(heightIn, 10) || 70,
      weightLb: parseFloat(weightLb) || 178,
      activity,
      pace,
    });
    setConfig(resolved);
    setStep("result");
  };

  /**
   * The days the selected program actually trains, so the preview on the body
   * step and the result screen are computed from the same number: Jacob 6,
   * Nuno 4, custom whatever was chosen (with the same new-lifter cap the
   * engine applies).
   */
  const previewDays = (() => {
    if (program === "jacob") return 6;
    if (program === "custom") {
      let d = parseInt(days, 10) || 4;
      if (experience === "new" && d > 5) d = 5;
      return Math.max(3, Math.min(6, d));
    }
    // Nuno's program, and the fallback finishQuiz uses when nothing is picked.
    return 4;
  })();

  const stepOrder: Step[] = [
    "program",
    ...(program === "custom" ? (["training"] as Step[]) : []),
    "nutrition",
    "body",
    "result",
  ];
  const stepIndex = Math.max(0, stepOrder.indexOf(step));

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {/* Which membership this intake was started for, named once and kept
          small. Wraps to a second line on narrow phones; the price is never
          clipped. */}
      {offer ? (
        <p
          className="rounded-xl px-3 py-2 text-[12px] font-bold leading-[17px]"
          style={{
            background: "rgba(255,111,34,0.10)",
            border: "1px solid rgba(255,111,34,0.35)",
            color: COLORS.textSecondary,
          }}
        >
          You&apos;re joining{" "}
          <span style={{ color: COLORS.primaryBright }}>{OFFER_LINES[offer]}</span>
        </p>
      ) : null}

      {/* Progress + back */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {stepIndex > 0 && step !== "result" ? (
            <button
              type="button"
              onClick={() => setStep(stepOrder[stepIndex - 1])}
              aria-label="Back"
              className="flex h-9 w-9 items-center justify-center rounded-full transition-opacity active:opacity-80"
              style={{ background: COLORS.surfaceStrong }}
            >
              <ChevronLeft size={18} style={{ color: COLORS.textSecondary }} />
            </button>
          ) : null}
          <div className="flex gap-1.5">
            {stepOrder.map((s, i) => (
              <span
                key={s}
                className="h-1.5 w-6 rounded-full"
                style={{ background: i <= stepIndex ? COLORS.primary : COLORS.track }}
              />
            ))}
          </div>
        </div>

      </div>

      {step === "program" ? (
        <>
          <Header
            eyebrow="Set up your plan"
            title="Whose program are you running?"
            sub="Have Jacob and Nuno build one around you, or take a head start on a program they already wrote."
          />
          {PROGRAM_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => {
                setProgram(option.key);
                setStep(option.key === "custom" ? "training" : "nutrition");
              }}
              className="flex items-center gap-3 rounded-2xl p-4 text-left transition-colors"
              style={{
                background: program === option.key ? "rgba(255,111,34,0.12)" : COLORS.surface,
                border: `1px solid ${program === option.key ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-bold" style={{ color: COLORS.textPrimary }}>
                  {option.title}
                </span>
                <span className="block text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
                  {option.sub}
                </span>
              </span>
              <ChevronRight size={18} style={{ color: COLORS.textMuted }} className="shrink-0" />
            </button>
          ))}
        </>
      ) : null}

      {step === "training" ? (
        <>
          <Header
            eyebrow="Your program"
            title="Your training setup"
            sub="Jacob and Nuno build the split from this, the way they do for every client."
          />
          <Field label="Where will you train?">
            <KeyChips options={OPT.equipment} value={equipment} onChange={(v) => setEquipment(v as typeof equipment)} />
          </Field>
          <Field label="Days a week you can realistically train">
            <Chips options={OPT.days} value={days} onChange={setDays} />
          </Field>
          <Field label="Minutes per session">
            <Chips options={OPT.minutes} value={minutes} onChange={setMinutes} />
          </Field>
          <Field label="How long have you trained consistently?">
            <KeyChips options={OPT.experience} value={experience} onChange={(v) => setExperience(v as typeof experience)} />
          </Field>
          {experience === "new" && days === "6" ? (
            <p className="text-[12px] font-medium" style={{ color: COLORS.primaryBright }}>
              Jacob and Nuno cap new lifters at 5 days. Recovery is where you grow, so they&apos;ll build the 5-day.
            </p>
          ) : null}
          <NextButton onClick={() => setStep("nutrition")} />
        </>
      ) : null}

      {step === "nutrition" ? (
        <>
          <Header
            eyebrow="Nutrition"
            title="Your nutrition setup"
            sub="This is what Jacob and Nuno set your calories and protein from."
          />
          <Field label="#1 result you want in 12 weeks">
            <KeyChips options={OPT.goal} value={goal} onChange={setGoal} stacked />
          </Field>
          <Field label="Sex (for calorie math)">
            <KeyChips options={OPT.sex} value={sex} onChange={(v) => setSex(v as typeof sex)} />
          </Field>
          <Field label="Outside the gym, how active is your day?">
            <KeyChips options={OPT.activity} value={activity} onChange={setActivity} stacked />
          </Field>
          <Field label="How aggressive should the plan be?">
            <KeyChips options={OPT.pace} value={pace} onChange={setPace} />
          </Field>
          <NextButton onClick={() => setStep("body")} />
        </>
      ) : null}

      {step === "body" ? (
        <>
          <Header eyebrow="Nutrition" title="Calorie math" sub="Three numbers and your targets are set." />
          <div className="flex gap-2.5">
            <NumberField label="Age" value={age} onChange={setAge} />
            <NumberField label="Height (in)" value={heightIn} onChange={setHeightIn} />
            <NumberField label="Weight (lb)" value={weightLb} onChange={setWeightLb} />
          </div>
          {/* The numbers land before the last tap, so the intake pays off inside itself. */}
          <TargetPreview
            sex={sex}
            age={age}
            heightIn={heightIn}
            weightLb={weightLb}
            activity={activity}
            days={previewDays}
            goal={goal}
            pace={pace}
          />
          <NextButton label="Build my plan" onClick={finishQuiz} />
        </>
      ) : null}

      {step === "result" && config ? (
        <>
          <div className="flex flex-col items-center gap-2 pt-4 text-center">
            <span
              className="flex h-12 w-12 items-center justify-center rounded-full"
              style={{ background: COLORS.success }}
            >
              <Check size={26} strokeWidth={3} style={{ color: "#08130E" }} />
            </span>
            <h1 className="text-[22px] font-black tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
              {config.programName}
            </h1>
            <p className="text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
              {SPLIT_LABELS[config.splitKey]} · {config.preferredDays} days a week
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              { label: "Calories", value: config.targets.kcal.toLocaleString() },
              { label: "Protein", value: `${config.targets.p}g` },
              {
                label: "Weekly rate",
                value: `${config.targets.weeklyPct > 0 ? "+" : ""}${config.targets.weeklyPct}%`,
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="flex flex-col items-center gap-1 rounded-2xl px-2 py-3.5"
                style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
              >
                <span className="text-[17px] font-black" style={{ color: COLORS.primaryBright }}>
                  {stat.value}
                </span>
                <span className="text-[10px] font-bold" style={{ color: COLORS.textMuted }}>
                  {stat.label}
                </span>
              </div>
            ))}
          </div>

          {config.pending ? (
            <p
              className="rounded-2xl p-3.5 text-center text-[12px] font-medium leading-[17px]"
              style={{
                background: "rgba(255,111,34,0.10)",
                border: "1px solid rgba(255,111,34,0.35)",
                color: COLORS.textSecondary,
              }}
            >
              <span className="font-bold" style={{ color: COLORS.primaryBright }}>
                {PROGRAM_BUILDING_LINE}
              </span>{" "}
              Jacob and Nuno write every program by hand. Your nutrition targets are live right now.
            </p>
          ) : (
            <p className="text-center text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
              Your program is in the app right now. From here your check-ins go to Jacob and Nuno,
              and your training and nutrition get read against what you actually logged.
            </p>
          )}

          <NextButton
            label={config.pending ? "Open my app" : "Start training"}
            onClick={() => onDone(config)}
          />
        </>
      ) : null}
    </div>
  );
}

function Header({ eyebrow, title, sub }: { eyebrow: string; title: string; sub: string }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-[1.3px]" style={{ color: COLORS.primary }}>
        {eyebrow}
      </p>
      <h1 className="mt-1 text-[22px] font-black leading-7 tracking-[-0.5px]" style={{ color: COLORS.textPrimary }}>
        {title}
      </h1>
      <p className="mt-1 text-[12px] font-medium" style={{ color: COLORS.textMuted }}>
        {sub}
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
        {label}
      </span>
      {children}
    </div>
  );
}

function Chips({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex gap-2">
      {options.map((option) => (
        <Chip key={option} active={option === value} label={option} onClick={() => onChange(option)} />
      ))}
    </div>
  );
}

function KeyChips({
  options,
  value,
  onChange,
  stacked = false,
}: {
  options: { key: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  stacked?: boolean;
}) {
  return (
    <div className={stacked ? "grid grid-cols-2 gap-2" : "flex gap-2"}>
      {options.map((option) => (
        <Chip
          key={option.key}
          active={option.key === value}
          label={option.label}
          onClick={() => onChange(option.key)}
        />
      ))}
    </div>
  );
}

/** Shows the numbers inside the intake, before the member commits to anything. */
function TargetPreview({
  sex,
  age,
  heightIn,
  weightLb,
  activity,
  days,
  goal,
  pace,
}: {
  sex: "male" | "female";
  age: string;
  heightIn: string;
  weightLb: string;
  activity: string;
  days: number;
  goal: string;
  pace: string;
}) {
  const targets = buildTargets({
    sex,
    age: parseInt(age, 10) || 28,
    heightIn: parseInt(heightIn, 10) || 70,
    weightLb: parseFloat(weightLb) || 178,
    activity,
    daysPerWeek: Number.isFinite(days) ? days : 4,
    goal,
    pace,
  });

  return (
    <div
      className="flex flex-col gap-1 rounded-2xl p-3.5"
      style={{ background: "rgba(255,111,34,0.10)", border: "1px solid rgba(255,111,34,0.35)" }}
    >
      <p className="text-[11px] font-bold uppercase tracking-[1.1px]" style={{ color: COLORS.primaryBright }}>
        Your numbers so far
      </p>
      <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
        You&apos;re looking at about{" "}
        <span className="font-bold" style={{ color: COLORS.textPrimary }}>
          {targets.kcal.toLocaleString()} calories
        </span>{" "}
        and{" "}
        <span className="font-bold" style={{ color: COLORS.textPrimary }}>
          {targets.p}g protein
        </span>{" "}
        a day. That is what your training and your food get measured against from here.
      </p>
    </div>
  );
}

function Chip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex-1 rounded-xl px-2 py-2.5 text-[12px] font-bold transition-colors"
      style={{
        background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
        border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
        color: active ? COLORS.primaryBright : COLORS.textSecondary,
      }}
    >
      {label}
    </button>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-1 flex-col gap-1">
      <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
        {label}
      </span>
      <input
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
        className="w-full rounded-xl px-3 py-2.5 text-[16px] font-bold outline-none"
        style={{
          background: COLORS.surfaceMuted,
          color: COLORS.textPrimary,
          border: `1px solid ${COLORS.borderSoft}`,
        }}
      />
    </label>
  );
}

function NextButton({ onClick, label = "Continue" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl py-3.5 text-[15px] font-bold transition-opacity active:opacity-90"
      style={{ background: COLORS.primary, color: "#1A0A02" }}
    >
      {label}
    </button>
  );
}
