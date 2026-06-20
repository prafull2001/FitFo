"use client";

import {
  useMemo,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Dumbbell,
  Rocket,
  Smartphone,
} from "lucide-react";

import {
  PlatformLogo,
  type PlatformLogoId,
} from "@/components/coaching/PlatformLogos";

import {
  createProgram,
  saveCoachOnboarding,
  updateCoachProfile,
  uploadCoachAvatar,
  type ProgramWeek,
} from "@/lib/coachingApi";

// ── Options ──────────────────────────────────────────────────────────────
const PLATFORMS: {
  value: "instagram" | "tiktok" | "youtube" | "other";
  label: string;
  logo: PlatformLogoId | "other";
}[] = [
  { value: "instagram", label: "Instagram", logo: "instagram" },
  { value: "tiktok", label: "TikTok", logo: "tiktok" },
  { value: "youtube", label: "YouTube", logo: "youtube" },
  { value: "other", label: "Somewhere else", logo: "other" },
];

const PLATFORM_HANDLE_FIELDS: Record<
  (typeof PLATFORMS)[number]["value"],
  { label: string; placeholder: string; prefix?: string }
> = {
  instagram: { label: "Instagram handle", placeholder: "yourname", prefix: "@" },
  tiktok: { label: "TikTok handle", placeholder: "yourname", prefix: "@" },
  youtube: { label: "YouTube channel", placeholder: "yourchannel", prefix: "@" },
  other: { label: "Other platform", placeholder: "Substack, newsletter, link…" },
};

type PlatformValue = (typeof PLATFORMS)[number]["value"];

function buildAudiencePayload(
  selectedPlatforms: PlatformValue[],
  platformHandles: Partial<Record<PlatformValue, string>>,
  audienceSize: string,
  audienceAsks: string,
) {
  const handles = Object.fromEntries(
    selectedPlatforms
      .map((platform) => [
        platform,
        (platformHandles[platform] || "").trim().replace(/^@/, ""),
      ])
      .filter((entry): entry is [string, string] => Boolean(entry[1])),
  );

  return {
    primary_platform: selectedPlatforms[0] || undefined,
    other_platforms: selectedPlatforms.length ? selectedPlatforms : undefined,
    audience_size: audienceSize || undefined,
    audience_asks: audienceAsks.trim() || undefined,
    raw: Object.keys(handles).length ? { platform_handles: handles } : undefined,
  };
}

const AUDIENCE_SIZES = ["Under 1k", "1k–10k", "10k–50k", "50k–250k", "250k+"] as const;

const SPECIALTIES = [
  "Hypertrophy",
  "Fat loss",
  "Strength",
  "Women's training",
  "Powerlifting",
  "Calisthenics",
  "Athletic performance",
  "Bodybuilding",
  "Mobility",
  "General fitness",
] as const;

const EXPERIENCE = [
  { value: "new", label: "Just starting out" },
  { value: "building", label: "Building it up" },
  { value: "established", label: "Established" },
  { value: "expert", label: "Full-time coach" },
] as const;

const GOALS = [
  { value: "muscle", label: "Build muscle", short: "Muscle Builder" },
  { value: "fat_loss", label: "Lose fat", short: "Fat Loss Plan" },
  { value: "strength", label: "Get stronger", short: "Strength Program" },
  { value: "general", label: "General fitness", short: "Training Plan" },
] as const;

const LEVELS = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
] as const;

const STEP_LABELS = ["Brand", "Audience", "Niche", "Offer", "Launch"] as const;
const TOTAL_STEPS = STEP_LABELS.length; // welcome is step -1 / intro

// ── Starter program generator ──────────────────────────────────────────────
interface Blueprint {
  name: string;
  movements: string[];
}
const BLUEPRINTS: Record<string, Blueprint> = {
  full_body: {
    name: "Full Body",
    movements: ["Back Squat", "Bench Press", "Lat Pulldown", "Dumbbell Shoulder Press", "Romanian Deadlift"],
  },
  upper: {
    name: "Upper Body",
    movements: ["Bench Press", "Bent-Over Row", "Overhead Press", "Lat Pulldown", "Dumbbell Curl", "Triceps Pushdown"],
  },
  lower: {
    name: "Lower Body",
    movements: ["Back Squat", "Romanian Deadlift", "Leg Press", "Walking Lunge", "Standing Calf Raise"],
  },
  push: {
    name: "Push",
    movements: ["Bench Press", "Overhead Press", "Incline Dumbbell Press", "Lateral Raise", "Triceps Pushdown"],
  },
  pull: {
    name: "Pull",
    movements: ["Deadlift", "Lat Pulldown", "Bent-Over Row", "Face Pull", "Dumbbell Curl"],
  },
  legs: {
    name: "Legs",
    movements: ["Back Squat", "Romanian Deadlift", "Leg Press", "Leg Curl", "Standing Calf Raise"],
  },
};

function splitForDays(days: number, goal: string): string[] {
  const ppl = ["push", "pull", "legs"];
  switch (days) {
    case 1:
      return ["full_body"];
    case 2:
      return ["upper", "lower"];
    case 3:
      return goal === "strength" ? ["full_body", "full_body", "full_body"] : ppl;
    case 4:
      return ["upper", "lower", "upper", "lower"];
    case 5:
      return [...ppl, "upper", "lower"];
    case 6:
      return [...ppl, ...ppl];
    default:
      return ["full_body", "upper", "lower"];
  }
}

function repScheme(goal: string): { sets: string; reps: string } {
  switch (goal) {
    case "strength":
      return { sets: "4", reps: "5" };
    case "muscle":
      return { sets: "3", reps: "8-12" };
    case "fat_loss":
      return { sets: "3", reps: "12-15" };
    default:
      return { sets: "3", reps: "10-12" };
  }
}

interface StarterArgs {
  goal: string;
  lengthWeeks: number;
  daysPerWeek: number;
}

function buildStarterWeeks({ goal, lengthWeeks, daysPerWeek }: StarterArgs): ProgramWeek[] {
  const split = splitForDays(daysPerWeek, goal);
  const scheme = repScheme(goal);
  const buildDay = (key: string, dayNum: number) => {
    const bp = BLUEPRINTS[key] ?? BLUEPRINTS.full_body;
    const exercises = bp.movements.map((m) => ({
      name: m,
      sets: scheme.sets,
      reps: scheme.reps,
      notes: "",
    }));
    if (goal === "fat_loss") {
      exercises.push({
        name: "Conditioning finisher",
        sets: "1",
        reps: "10 min",
        notes: "Bike or row — 30s hard / 30s easy",
      });
    }
    return { day: dayNum, name: bp.name, exercises };
  };

  return Array.from({ length: Math.max(1, lengthWeeks) }, (_, wi) => ({
    week: wi + 1,
    label: `Week ${wi + 1}`,
    workouts: split.map((key, di) => buildDay(key, di + 1)),
  }));
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

// ── Component ───────────────────────────────────────────────────────────────
export function CoachOnboarding({
  coach,
  onComplete,
}: {
  coach: {
    id: string;
    name?: string | null;
    brand_name?: string | null;
    handle?: string | null;
    photo_url?: string | null;
    pitch?: string | null;
  };
  onComplete: () => void;
}) {
  const [step, setStep] = useState(-1); // -1 = welcome
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Brand
  const [brandName, setBrandName] = useState(coach.brand_name || coach.name || "");
  const [handle, setHandle] = useState((coach.handle || "").replace(/^@/, ""));
  const [pitch, setPitch] = useState(coach.pitch || "");
  const [photoUrl, setPhotoUrl] = useState<string | null>(coach.photo_url || null);

  // Audience
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformValue[]>([]);
  const [platformHandles, setPlatformHandles] = useState<
    Partial<Record<PlatformValue, string>>
  >({});
  const [audienceSize, setAudienceSize] = useState("");
  const [audienceAsks, setAudienceAsks] = useState("");

  // Niche
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [experience, setExperience] = useState("");
  const [whoYouHelp, setWhoYouHelp] = useState("");
  const [coachingStyle, setCoachingStyle] = useState("");

  // Offer
  const [goal, setGoal] = useState("muscle");
  const [level, setLevel] = useState("beginner");
  const [lengthWeeks, setLengthWeeks] = useState(8);
  const [daysPerWeek, setDaysPerWeek] = useState(3);
  const [isPaid, setIsPaid] = useState(true);
  const [priceDollars, setPriceDollars] = useState("29");

  const goalMeta = GOALS.find((g) => g.value === goal) ?? GOALS[0];
  const programName = useMemo(
    () => `${lengthWeeks}-Week ${goalMeta.short}`,
    [lengthWeeks, goalMeta.short],
  );
  const starterWeeks = useMemo(
    () => buildStarterWeeks({ goal, lengthWeeks, daysPerWeek }),
    [goal, lengthWeeks, daysPerWeek],
  );

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAvatar(file);
      setPhotoUrl(updated.photo_url ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const toggleSpecialty = (s: string) =>
    setSpecialties((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : prev.length >= 4 ? prev : [...prev, s],
    );

  const togglePlatform = (value: PlatformValue) => {
    setSelectedPlatforms((prev) => {
      if (prev.includes(value)) {
        setPlatformHandles((handles) => {
          const next = { ...handles };
          delete next[value];
          return next;
        });
        return prev.filter((platform) => platform !== value);
      }
      return [...prev, value];
    });
  };

  const audiencePayload = () =>
    buildAudiencePayload(selectedPlatforms, platformHandles, audienceSize, audienceAsks);

  // Best-effort progress save so we keep the data even if they bail before launch.
  const persistProgress = () => {
    void saveCoachOnboarding({
      ...audiencePayload(),
      specialties: specialties.length ? specialties : undefined,
      experience_level: experience || undefined,
      who_you_help: whoYouHelp.trim() || undefined,
      coaching_style: coachingStyle.trim() || undefined,
      offer_goal: goal,
      offer_level: level,
      offer_length_weeks: lengthWeeks,
      offer_days_per_week: daysPerWeek,
      offer_is_paid: isPaid,
      offer_price_cents: isPaid ? Math.round(parseFloat(priceDollars || "0") * 100) : 0,
    }).catch(() => undefined);
  };

  const next = () => {
    setError(null);
    if (step === 0 && !brandName.trim()) {
      setError("Add a brand name so clients know who's coaching them.");
      return;
    }
    if (step >= 1) persistProgress();
    setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
  };
  const back = () => {
    setError(null);
    setStep((s) => s - 1);
  };

  const launch = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await updateCoachProfile({
        brand_name: brandName.trim() || undefined,
        handle: handle.trim() || undefined,
        pitch: pitch.trim() || undefined,
      });
      await createProgram({ is_template: true, name: programName, weeks: starterWeeks });
      await saveCoachOnboarding({
        ...audiencePayload(),
        specialties: specialties.length ? specialties : undefined,
        experience_level: experience || undefined,
        who_you_help: whoYouHelp.trim() || undefined,
        coaching_style: coachingStyle.trim() || undefined,
        offer_goal: goal,
        offer_level: level,
        offer_length_weeks: lengthWeeks,
        offer_days_per_week: daysPerWeek,
        offer_is_paid: isPaid,
        offer_price_cents: isPaid ? Math.round(parseFloat(priceDollars || "0") * 100) : 0,
        complete: true,
      });
      onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not launch your program.");
      setSaving(false);
    }
  };

  // ── Welcome ──────────────────────────────────────────────────────────────
  if (step === -1) {
    return (
      <div className="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col items-center justify-center px-5 py-12 text-center">
        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-[22px] border border-primary/30 bg-primary/15 text-primary">
          <Rocket size={30} strokeWidth={2} />
        </div>
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          Welcome to Fitfo
        </p>
        <h1
          className="mt-3 text-[2.25rem] font-bold leading-[1.05] tracking-[-0.04em] text-text-primary sm:text-[2.75rem]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Let&apos;s launch your first program.
        </h1>
        <p className="mt-4 max-w-md text-[15px] leading-relaxed text-text-secondary">
          A few quick questions and we&apos;ll draft a real training plan for you — ready to
          tweak and put in front of your followers. Takes about 2 minutes.
        </p>
        <button
          type="button"
          onClick={() => setStep(0)}
          className="group mt-9 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[16px] bg-primary px-8 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright"
        >
          Get started
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
        </button>
        <p className="mt-4 text-[13px] text-text-muted">No clients or spreadsheets needed.</p>
      </div>
    );
  }

  const isLaunch = step === TOTAL_STEPS - 1;

  return (
    <div className="w-full px-5 py-8 sm:px-8 lg:px-10">
      {/* Progress */}
      <div className="mb-8">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
            {STEP_LABELS[step]}
          </span>
          <span className="text-[12px] font-medium text-text-muted">
            Step {step + 1} of {TOTAL_STEPS}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${((step + 1) / TOTAL_STEPS) * 100}%` }}
          />
        </div>
      </div>

      {error ? (
        <div className="mb-5 flex items-center gap-3 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span className="shrink-0 text-red-400">!</span>
          {error}
        </div>
      ) : null}

      {/* ── Step: Brand ── */}
      {step === 0 ? (
        <StepShell
          title="How do you show up?"
          subtitle="This is the brand your followers train under in the app."
        >
          <div className="flex items-center gap-4">
            <div className="relative">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                {photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photoUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  initials(brandName || "Coach")
                )}
              </div>
              <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg transition hover:bg-primary-bright">
                {avatarBusy ? <span className="text-[10px] font-bold">…</span> : <Camera size={15} />}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={onPickAvatar}
                  className="hidden"
                />
              </label>
            </div>
            <div className="text-sm text-text-muted">
              Add a profile photo
              <p className="text-[12.5px] text-text-muted/70">PNG or JPG, up to 2.5 MB</p>
            </div>
          </div>

          <Field label="Brand name">
            <input
              autoFocus
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="e.g. AK Coaching"
              className={inputCls}
            />
          </Field>

          <Field label="Handle" hint="Your @ in the app. Optional.">
            <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
              <span className="px-3 py-3 text-text-muted">@</span>
              <input
                value={handle}
                onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
                placeholder="ak-coaching"
                className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
              />
            </div>
          </Field>

          <Field label="One-line pitch" hint="What followers get when they train with you.">
            <input
              value={pitch}
              onChange={(e) => setPitch(e.target.value)}
              placeholder="Get strong without living in the gym."
              maxLength={140}
              className={inputCls}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* ── Step: Audience ── */}
      {step === 1 ? (
        <StepShell
          title="Where's your community?"
          subtitle="Tells us where your sales will come from. Skip anything you'd rather not share."
        >
          <Field label="Your platforms" hint="Pick all that apply.">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {PLATFORMS.map((p) => {
                const active = selectedPlatforms.includes(p.value);
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => togglePlatform(p.value)}
                    className={`relative flex flex-col items-center gap-2 rounded-2xl border px-3 py-4 text-[13px] font-semibold transition ${
                      active
                        ? "border-primary/55 bg-primary/10 text-text-primary"
                        : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                    }`}
                  >
                    {active ? (
                      <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-black">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    ) : null}
                    {p.logo === "other" ? (
                      <Smartphone
                        size={20}
                        className={active ? "text-primary" : "text-text-muted"}
                      />
                    ) : (
                      <PlatformLogo platform={p.logo} className="h-5 w-5 shrink-0" />
                    )}
                    {p.label}
                  </button>
                );
              })}
            </div>
          </Field>

          {selectedPlatforms.length > 0 ? (
            <Field label="Your handles" hint="Optional — add the ones you want to share.">
              <div className="flex flex-col gap-4">
                {PLATFORMS.filter((p) => selectedPlatforms.includes(p.value)).map((p) => {
                  const field = PLATFORM_HANDLE_FIELDS[p.value];
                  const value = platformHandles[p.value] || "";

                  if (field.prefix) {
                    return (
                      <label key={p.value} className="block">
                        <span className="mb-2 block text-[13px] font-semibold text-text-primary">
                          {field.label}
                        </span>
                        <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                          <span className="px-3 py-3 text-text-muted">{field.prefix}</span>
                          <input
                            value={value}
                            onChange={(e) =>
                              setPlatformHandles((prev) => ({
                                ...prev,
                                [p.value]: e.target.value.replace(/^@/, ""),
                              }))
                            }
                            placeholder={field.placeholder}
                            className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none placeholder:text-text-muted/70"
                          />
                        </div>
                      </label>
                    );
                  }

                  return (
                    <label key={p.value} className="block">
                      <span className="mb-2 block text-[13px] font-semibold text-text-primary">
                        {field.label}
                      </span>
                      <input
                        value={value}
                        onChange={(e) =>
                          setPlatformHandles((prev) => ({
                            ...prev,
                            [p.value]: e.target.value,
                          }))
                        }
                        placeholder={field.placeholder}
                        className={inputCls}
                      />
                    </label>
                  );
                })}
              </div>
            </Field>
          ) : null}

          <Field label="Rough following size">
            <ChipRow
              options={AUDIENCE_SIZES.map((s) => ({ value: s, label: s }))}
              value={audienceSize}
              onPick={(v) => setAudienceSize(audienceSize === v ? "" : v)}
            />
          </Field>

          <Field label="What do followers ask you for most?" hint="Optional.">
            <textarea
              value={audienceAsks}
              onChange={(e) => setAudienceAsks(e.target.value)}
              rows={3}
              placeholder="“What's your push day?”, “Can you make me a plan?”…"
              className={`${inputCls} resize-y`}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* ── Step: Niche ── */}
      {step === 2 ? (
        <StepShell
          title="What do you coach?"
          subtitle="Helps us tailor your programs and how we position you."
        >
          <Field label="Your specialties" hint="Pick up to 4.">
            <div className="flex flex-wrap gap-2">
              {SPECIALTIES.map((s) => {
                const active = specialties.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleSpecialty(s)}
                    className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
                      active
                        ? "border-primary/55 bg-primary/10 text-primary-bright"
                        : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                    }`}
                  >
                    {active ? "✓ " : ""}
                    {s}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label="How far along are you?">
            <ChipRow
              options={EXPERIENCE.map((e) => ({ value: e.value, label: e.label }))}
              value={experience}
              onPick={(v) => setExperience(experience === v ? "" : v)}
            />
          </Field>

          <Field label="Who do you help most?" hint="Optional.">
            <input
              value={whoYouHelp}
              onChange={(e) => setWhoYouHelp(e.target.value)}
              placeholder="Busy beginners who want to build muscle at home."
              className={inputCls}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* ── Step: Offer ── */}
      {step === 3 ? (
        <StepShell
          title="Your first program"
          subtitle="Pick the shape — we'll draft the workouts for you on the next screen."
        >
          <Field label="Main goal">
            <ChipRow
              options={GOALS.map((g) => ({ value: g.value, label: g.label }))}
              value={goal}
              onPick={(v) => setGoal(v)}
            />
          </Field>

          <Field label="Who's it for?">
            <ChipRow
              options={LEVELS.map((l) => ({ value: l.value, label: l.label }))}
              value={level}
              onPick={(v) => setLevel(v)}
            />
          </Field>

          <div className="flex flex-wrap gap-4">
            <Stepper label="Length (weeks)" value={lengthWeeks} min={1} max={24} onChange={setLengthWeeks} />
            <Stepper label="Days / week" value={daysPerWeek} min={1} max={6} onChange={setDaysPerWeek} />
          </div>

          <Field label="Price">
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsPaid(true)}
                  className={`rounded-2xl border px-4 py-3.5 text-left transition ${
                    isPaid
                      ? "border-primary/55 bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-primary/30"
                  }`}
                >
                  <p className="text-[15px] font-semibold text-text-primary">Paid</p>
                  <p className="text-[12.5px] text-text-muted">Charge for the program</p>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPaid(false)}
                  className={`rounded-2xl border px-4 py-3.5 text-left transition ${
                    !isPaid
                      ? "border-primary/55 bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-primary/30"
                  }`}
                >
                  <p className="text-[15px] font-semibold text-text-primary">Free</p>
                  <p className="text-[12.5px] text-text-muted">Grow first, charge later</p>
                </button>
              </div>
              {isPaid ? (
                <div className="flex items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                  <span className="px-3.5 py-3 text-text-muted">$</span>
                  <input
                    inputMode="decimal"
                    value={priceDollars}
                    onChange={(e) => setPriceDollars(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="29"
                    className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
                  />
                  <span className="px-4 py-3 text-[13px] text-text-muted">/ month</span>
                </div>
              ) : null}
            </div>
          </Field>
        </StepShell>
      ) : null}

      {/* ── Step: Launch ── */}
      {isLaunch ? (
        <StepShell
          title="Here's your program"
          subtitle="We drafted it from your answers. Launch it now — you can edit every set later."
        >
          <div className="rounded-3xl border border-border-soft bg-surface p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary/15 text-primary">
                <Dumbbell size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h3
                  className="text-[20px] font-bold tracking-[-0.3px] text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {programName}
                </h3>
                <p className="mt-0.5 text-[13px] text-text-muted">
                  {lengthWeeks} weeks · {daysPerWeek} day{daysPerWeek === 1 ? "" : "s"}/week ·{" "}
                  {isPaid ? `$${priceDollars || "0"}/mo` : "Free"}
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {starterWeeks[0].workouts.map((day, i) => (
                <div key={i} className="rounded-2xl border border-border-soft bg-surface-muted/60 px-4 py-3.5">
                  <p className="text-[14.5px] font-semibold text-text-primary">{day.name}</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
                    {day.exercises.map((e) => e.name).join(" · ")}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[12.5px] text-text-muted">
              Week 1 shown. The plan repeats for all {lengthWeeks} weeks — progress it however you like.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void launch()}
            disabled={saving}
            className="group flex min-h-[54px] w-full items-center justify-center gap-2 rounded-[16px] bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright disabled:opacity-50"
          >
            {saving ? "Launching…" : "Launch my first program"}
            {!saving ? <Rocket size={18} strokeWidth={2.2} /> : null}
          </button>
          <p className="text-center text-[12.5px] text-text-muted">
            Saved to your programs. Assign it to a client any time.
          </p>
        </StepShell>
      ) : null}

      {/* Footer nav (not on launch — it has its own CTA) */}
      {!isLaunch ? (
        <div className="mt-8 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={back}
            className="inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-5 py-3 text-sm font-medium text-text-secondary transition hover:text-text-primary"
          >
            <ArrowLeft size={16} /> Back
          </button>
          <button
            type="button"
            onClick={next}
            className="inline-flex items-center gap-2 rounded-[14px] bg-primary px-7 py-3.5 text-[15px] font-bold text-black transition hover:bg-primary-bright"
          >
            Continue <ArrowRight size={18} strokeWidth={2.2} />
          </button>
        </div>
      ) : (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={back}
            disabled={saving}
            className="inline-flex items-center gap-2 text-sm font-medium text-text-muted transition hover:text-text-primary disabled:opacity-50"
          >
            <ArrowLeft size={15} /> Back to edit
          </button>
        </div>
      )}
    </div>
  );
}

// ── Shared bits ─────────────────────────────────────────────────────────────
const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70";

function StepShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div>
      <h2
        className="text-[28px] font-bold leading-tight tracking-[-0.5px] text-text-primary sm:text-[32px]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
      </h2>
      <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">{subtitle}</p>
      <div className="mt-7 flex flex-col gap-6">{children}</div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-text-primary">{label}</span>
        {hint ? <span className="text-[12px] text-text-muted">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function ChipRow({
  options,
  value,
  onPick,
}: {
  options: { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onPick(o.value)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-[13.5px] font-medium transition ${
              active
                ? "border-primary/55 bg-primary/10 text-primary-bright"
                : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
            }`}
          >
            {active ? <Check size={14} strokeWidth={2.5} /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-text-primary">{label}</div>
      <div className="flex w-36 items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted">
        <button
          type="button"
          onClick={() => onChange(clamp(value - 1))}
          className="h-12 w-11 text-xl text-text-muted transition hover:text-text-primary"
        >
          −
        </button>
        <span className="flex-1 text-center text-base font-semibold tabular-nums text-text-primary">
          {value}
        </span>
        <button
          type="button"
          onClick={() => onChange(clamp(value + 1))}
          className="h-12 w-11 text-xl text-text-muted transition hover:text-text-primary"
        >
          +
        </button>
      </div>
    </div>
  );
}
