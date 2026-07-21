"use client";

import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import {
  DEFAULT_CONFIG,
  SPLIT_LABELS,
  buildTargets,
  resolveQuiz,
  type DemoConfig,
  type QuizAnswers,
} from "@/lib/demoProgram";

import { COLORS } from "./demoTheme";

/**
 * Intake quiz that runs before the app (forms.py INTAKE_QUIZ, demo cut).
 * Program pick first — Jacob's / Nuno's / custom. Custom answers the training
 * questions; everyone answers the nutrition questions. The result screen shows
 * the assigned split + calorie/protein targets, then unlocks the app.
 */

type Step =
  | "program"
  | "training"
  | "nutrition"
  | "body"
  | "food"
  | "day"
  | "kitchen"
  | "honest"
  | "history"
  | "result";

/** Multi-select chips where one option ("none") clears the rest. */
const FOOD_PATTERNS = [
  "No restrictions",
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Halal",
  "Kosher",
  "Gluten-free",
  "Dairy-free",
];
const ALLERGENS = ["None", "Peanuts", "Tree nuts", "Shellfish", "Fish", "Eggs", "Dairy", "Soy"];
const DISLIKES = [
  "Fish",
  "Eggs",
  "Mushrooms",
  "Cottage cheese",
  "Greek yogurt",
  "Red meat",
  "Tofu",
  "Protein shakes",
  "Beans",
  "Nothing really",
];
const KEEPERS = [
  "Chocolate",
  "Ice cream",
  "Chips",
  "Pizza",
  "Fast food",
  "Bread and pasta",
  "Energy drinks",
  "Peanut butter",
  "Coffee drinks",
  "Nothing, I'm fine",
];
const MEALS_PER_DAY = ["2", "3", "4", "5+", "It's random"];
const TROUBLE_WINDOW = [
  { key: "mornings", label: "Mornings" },
  { key: "afternoon", label: "Afternoon slump" },
  { key: "after_dinner", label: "After dinner" },
  { key: "late_night", label: "Late night" },
  { key: "weekends", label: "Weekends" },
  { key: "never", label: "It doesn't" },
];
const COOKING = [
  { key: "none", label: "Zero. I'm buying it made." },
  { key: "microwave", label: "Microwave and a shaker." },
  { key: "some", label: "I can cook a few things." },
  { key: "full", label: "I cook properly and meal prep." },
];
const WHERE = [
  { key: "home", label: "Home" },
  { key: "dorm", label: "Dorm or shared kitchen" },
  { key: "campus", label: "Campus dining" },
  { key: "road", label: "Work or on the road" },
];
const BUDGET = [
  { key: "tight", label: "Tight, cheapest options" },
  { key: "normal", label: "Normal, I don't think about it" },
  { key: "open", label: "Not an issue" },
];
const EATING_OUT = [
  { key: "never", label: "Basically never" },
  { key: "low", label: "1-2x a week" },
  { key: "mid", label: "3-5x a week" },
  { key: "high", label: "Most meals" },
];
const ALCOHOL = [
  { key: "never", label: "Never" },
  { key: "monthly", label: "A few times a month" },
  { key: "weekly", label: "1-2 nights a week" },
  { key: "often", label: "3+ nights a week" },
];
const CAFFEINE = [
  { key: "none", label: "None" },
  { key: "one", label: "1 coffee or so" },
  { key: "two", label: "2-3" },
  { key: "lots", label: "4+ or energy drinks" },
];
const WATER = [
  { key: "low", label: "Barely any" },
  { key: "mid", label: "A couple bottles" },
  { key: "high", label: "Always drinking it" },
  { key: "unknown", label: "No idea" },
];
const TRIED = [
  "First real attempt",
  "Just eating less",
  "Calorie counting",
  "Keto or low carb",
  "Intermittent fasting",
  "A coach's meal plan",
  "Cutting out food groups",
];
const WENT_WRONG = [
  "Got boring",
  "Too restrictive",
  "Too much effort",
  "Life got busy",
  "Weekends killed it",
  "Wasn't seeing results",
  "Started eating out more",
  "It worked, I just stopped",
];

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

export function QuizFlow({ onDone }: { onDone: (config: DemoConfig) => void }) {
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

  // Nutrition detail. Everything here changes either a number or a food list.
  const [patterns, setPatterns] = useState<string[]>(["No restrictions"]);
  const [allergens, setAllergens] = useState<string[]>(["None"]);
  const [dislikes, setDislikes] = useState<string[]>([]);
  const [keepers, setKeepers] = useState<string[]>([]);
  const [mealsPerDay, setMealsPerDay] = useState("3");
  const [trouble, setTrouble] = useState("after_dinner");
  const [cooking, setCooking] = useState("some");
  const [where, setWhere] = useState("home");
  const [budget, setBudget] = useState("normal");
  const [eatingOut, setEatingOut] = useState("low");
  const [alcohol, setAlcohol] = useState("monthly");
  const [caffeine, setCaffeine] = useState("one");
  const [water, setWater] = useState("mid");
  const [tried, setTried] = useState<string[]>([]);
  const [wentWrong, setWentWrong] = useState<string[]>([]);

  /** Multi-select where an "everything's fine" option clears the rest. */
  const toggle = (
    list: string[],
    setList: (v: string[]) => void,
    value: string,
    exclusive?: string,
  ) => {
    if (exclusive && value === exclusive) {
      setList([exclusive]);
      return;
    }
    const without = list.filter((v) => v !== exclusive);
    setList(without.includes(value) ? without.filter((v) => v !== value) : [...without, value]);
  };

  const finishQuiz = () => {
    const resolved = resolveQuiz({
      program: program ?? "nuno",
      dietary: { patterns, allergens, dislikes },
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

  const stepOrder: Step[] = [
    "program",
    ...(program === "custom" ? (["training"] as Step[]) : []),
    "nutrition",
    "body",
    "food",
    "day",
    "kitchen",
    "honest",
    "history",
    "result",
  ];
  const stepIndex = Math.max(0, stepOrder.indexOf(step));

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
        {step === "program" ? (
          <button
            type="button"
            onClick={() => onDone(DEFAULT_CONFIG)}
            className="text-[12px] font-bold"
            style={{ color: COLORS.textMuted }}
          >
            Skip for now
          </button>
        ) : null}
      </div>

      {step === "program" ? (
        <>
          <Header
            eyebrow="Set up your plan"
            title="Whose program do you want to run?"
            sub="Pick a coach's system or have one built around your schedule."
          />
          {(
            [
              {
                key: "jacob" as const,
                title: "Jacob's Program",
                sub: "6-day push / pull / legs. High frequency, built for gym rats.",
              },
              {
                key: "nuno" as const,
                title: "Nuno's Program",
                sub: "4-day upper / lower. Maximum result per hour in the gym.",
              },
              {
                key: "custom" as const,
                title: "My own custom program",
                sub: "Answer a few training questions and the system builds your split.",
              },
            ]
          ).map((option) => (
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
            eyebrow="Custom program"
            title="Your training setup"
            sub="Your days a week picks the split. The rest shapes the exercises your coaches choose."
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
              New lifters cap at 5 days — recovery is where you grow. We&apos;ll build the 5-day.
            </p>
          ) : null}
          <NextButton onClick={() => setStep("nutrition")} />
        </>
      ) : null}

      {step === "nutrition" ? (
        <>
          <Header
            eyebrow="Nutrition · everyone answers this"
            title="Your nutrition setup"
            sub="This sets your calories, protein and weekly rate."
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
          <Header eyebrow="Nutrition" title="Calorie math" sub="Three numbers and we can build your targets." />
          <div className="flex gap-2.5">
            <NumberField label="Age" value={age} onChange={setAge} />
            <NumberField label="Height (in)" value={heightIn} onChange={setHeightIn} />
            <NumberField label="Weight (lb)" value={weightLb} onChange={setWeightLb} />
          </div>
          {/* Mid-quiz payoff: from here they're refining a plan they own. */}
          <TargetPreview
            sex={sex}
            age={age}
            heightIn={heightIn}
            weightLb={weightLb}
            activity={activity}
            days={parseInt(days, 10)}
            goal={goal}
            pace={pace}
          />
          <NextButton onClick={() => setStep("food")} />
        </>
      ) : null}

      {step === "food" ? (
        <>
          <Header
            eyebrow="Your food"
            title="So the plan doesn't hand you food you hate"
            sub="Tap anything that applies."
          />
          <Field label="Anything you don't eat?">
            <MultiChips
              options={FOOD_PATTERNS}
              values={patterns}
              onToggle={(v) => toggle(patterns, setPatterns, v, "No restrictions")}
            />
          </Field>
          <Field label="Allergies. Stuff that'll actually mess you up.">
            <MultiChips
              options={ALLERGENS}
              values={allergens}
              onToggle={(v) => toggle(allergens, setAllergens, v, "None")}
            />
          </Field>
          <Field label="Not eating it, no matter how good the macros are">
            <MultiChips
              options={DISLIKES}
              values={dislikes}
              onToggle={(v) => toggle(dislikes, setDislikes, v, "Nothing really")}
            />
          </Field>
          <Field label="What's staying in the plan no matter what?">
            <MultiChips
              options={KEEPERS}
              values={keepers}
              onToggle={(v) => toggle(keepers, setKeepers, v, "Nothing, I'm fine")}
            />
          </Field>
          <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.textMuted }}>
            Whatever you keep gets budgeted inside your calories, not on top of them. No food is
            banned here.
          </p>
          <NextButton onClick={() => setStep("day")} />
        </>
      ) : null}

      {step === "day" ? (
        <>
          <Header
            eyebrow="Your day"
            title="So your meals land when you actually eat"
            sub="Two questions."
          />
          <Field label="Meals a day that fit your life">
            <Chips options={MEALS_PER_DAY} value={mealsPerDay} onChange={setMealsPerDay} />
          </Field>
          {mealsPerDay === "It's random" ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              Then we skip per-meal targets and give you daily totals plus one anchor: 40g protein
              at your first meal.
            </p>
          ) : null}
          <Field label="When does it usually go sideways?">
            <KeyChips options={TROUBLE_WINDOW} value={trouble} onChange={setTrouble} stacked />
          </Field>
          {trouble === "weekends" ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              We'll budget your week instead of your day, so Saturday has room in it.
            </p>
          ) : null}
          <NextButton onClick={() => setStep("kitchen")} />
        </>
      ) : null}

      {step === "kitchen" ? (
        <>
          <Header
            eyebrow="Constraints"
            title="Cooking, money, where you eat"
            sub="So the plan is one you'll actually run."
          />
          <Field label="How much cooking are you realistically doing?">
            <KeyChips options={COOKING} value={cooking} onChange={setCooking} stacked />
          </Field>
          <Field label="Where do you eat most of it?">
            <KeyChips options={WHERE} value={where} onChange={setWhere} stacked />
          </Field>
          <Field label="Grocery budget">
            <KeyChips options={BUDGET} value={budget} onChange={setBudget} stacked />
          </Field>
          <Field label="Eating out">
            <KeyChips options={EATING_OUT} value={eatingOut} onChange={setEatingOut} stacked />
          </Field>
          {eatingOut === "mid" || eatingOut === "high" ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              You'll get named orders with macros attached instead of recipes you won't cook.
            </p>
          ) : null}
          <NextButton onClick={() => setStep("honest")} />
        </>
      ) : null}

      {step === "honest" ? (
        <>
          <Header
            eyebrow="The honest stuff"
            title="No judgment. This just changes the math."
            sub="Guessing here is what makes plans stop working."
          />
          <Field label="Alcohol">
            <KeyChips options={ALCOHOL} value={alcohol} onChange={setAlcohol} stacked />
          </Field>
          {alcohol === "weekly" || alcohol === "often" ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              We budget those nights into your week rather than pretending they don't happen.
            </p>
          ) : null}
          <Field label="Caffeine">
            <KeyChips options={CAFFEINE} value={caffeine} onChange={setCaffeine} stacked />
          </Field>
          <Field label="Water">
            <KeyChips options={WATER} value={water} onChange={setWater} stacked />
          </Field>
          {water === "low" || water === "unknown" ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              Low water means your scale swings a few pounds on nothing, so we smooth your trend
              over more days before touching calories.
            </p>
          ) : null}
          <NextButton onClick={() => setStep("history")} />
        </>
      ) : null}

      {step === "history" ? (
        <>
          <Header
            eyebrow="Last one"
            title="What you've tried, and what went wrong"
            sub="This is the part that actually changes the plan."
          />
          <Field label="What have you tried before?">
            <MultiChips
              options={TRIED}
              values={tried}
              onToggle={(v) => toggle(tried, setTried, v, "First real attempt")}
            />
          </Field>
          <Field label="What went wrong last time?">
            <MultiChips
              options={WENT_WRONG}
              values={wentWrong}
              onToggle={(v) => toggle(wentWrong, setWentWrong, v)}
            />
          </Field>
          {wentWrong.length ? (
            <p className="text-[11px] font-medium leading-[15px]" style={{ color: COLORS.primaryBright }}>
              {wentWrong.includes("Got boring")
                ? "Boring gets fixed with a weekly meal rotation instead of the same five meals."
                : wentWrong.includes("Too restrictive")
                  ? "Too restrictive means we cap your deficit and widen what stays in the plan."
                  : wentWrong.includes("Too much effort")
                    ? "Too much effort means the lowest-friction format we have: fewest ingredients, repeated meals."
                    : wentWrong.includes("Weekends killed it")
                      ? "Weekends get budgeted weekly so Saturday stops being a write-off."
                      : "Noted. That goes straight into how your plan is built."}
            </p>
          ) : null}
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
                Jacob and Nuno are writing it now.
              </span>{" "}
              Custom programs get built by hand, so yours lands within the hour. Your nutrition is
              live immediately.
            </p>
          ) : (
            <p className="text-center text-[12px] font-medium leading-[17px]" style={{ color: COLORS.textMuted }}>
              Your program is in the app right now. Check-ins feed the overnight engine from here:
              weight trend, hunger, soreness and sleep move your calories and training one guarded
              step at a time.
            </p>
          )}

          <NextButton
            label={config.pending ? "See my plan status" : "Start training"}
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

/** Wrapping multi-select, sized for long food labels. */
function MultiChips({
  options,
  values,
  onToggle,
}: {
  options: string[];
  values: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = values.includes(option);
        return (
          <button
            key={option}
            type="button"
            onClick={() => onToggle(option)}
            className="rounded-xl px-3 py-2 text-[12px] font-bold transition-colors"
            style={{
              background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
              border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
              color: active ? COLORS.primaryBright : COLORS.textSecondary,
            }}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}

/** Shows the numbers mid-quiz so the rest feels like refining, not filling in. */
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
        a day. The next few questions shape what that actually looks like on a plate.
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
