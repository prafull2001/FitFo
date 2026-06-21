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
  Plus,
  Rocket,
  Trash2,
  X,
} from "lucide-react";

import {
  createProgram,
  saveCoachOnboarding,
  updateCoachProfile,
  uploadCoachAvatar,
  type ProgramWeek,
} from "@/lib/coachingApi";

// ── Step labels ────────────────────────────────────────────────────────────
const STEP_LABELS = [
  "Brand + Proof",
  "Client + Promise",
  "First Program",
  "Personalization",
  "Offer + Publish",
] as const;
const TOTAL_STEPS = STEP_LABELS.length;

// ── Options ────────────────────────────────────────────────────────────────
const PRIMARY_RESULTS = [
  { value: "build_muscle", label: "Build muscle" },
  { value: "lose_fat", label: "Lose fat" },
  { value: "get_stronger", label: "Get stronger" },
  { value: "stay_consistent", label: "Stay consistent" },
  { value: "general_fitness", label: "General fitness" },
] as const;

const BEST_FOR = [
  "Beginners",
  "Intermediate lifters",
  "Advanced lifters",
  "Full gym access",
  "Home workouts",
  "Dumbbells only",
  "Muscle growth",
  "Fat loss",
  "Strength",
  "Consistency",
  "3 days/week",
  "4–5 days/week",
  "6 days/week",
] as const;

const NOT_BEST_FOR = [
  "Complete beginners",
  "Powerlifting-only goals",
  "No equipment",
  "Injury rehab",
  "People who cannot train consistently",
  "At-home-only workouts",
] as const;

const TRAINING_SPECIALTIES = [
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

const MAIN_GOALS = [
  { value: "build_muscle", label: "Build muscle" },
  { value: "lose_fat", label: "Lose fat" },
  { value: "get_stronger", label: "Get stronger" },
  { value: "general_fitness", label: "General fitness" },
] as const;

const EXPERIENCE_LEVELS = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
] as const;

const EQUIPMENT = [
  { value: "full_gym", label: "Full gym" },
  { value: "home_gym", label: "Home gym" },
  { value: "dumbbells_only", label: "Dumbbells only" },
  { value: "bodyweight_only", label: "Bodyweight only" },
  { value: "machines_only", label: "Machines only" },
] as const;

const WORKOUT_LENGTHS = [
  { value: "30", label: "30 minutes" },
  { value: "45", label: "45 minutes" },
  { value: "60", label: "60 minutes" },
  { value: "75_plus", label: "75+ minutes" },
] as const;

const SPLIT_TYPES = [
  { value: "full_body", label: "Full body" },
  { value: "upper_lower", label: "Upper/lower" },
  { value: "push_pull_legs", label: "Push/pull/legs" },
  { value: "body_part_split", label: "Body part split" },
  { value: "custom", label: "Custom" },
] as const;

const BODY_FOCUS = [
  "Chest",
  "Back",
  "Arms",
  "Legs",
  "Shoulders",
  "Glutes",
  "Core",
  "Full body",
] as const;

const PERSONALIZATION_INPUTS = [
  "Goal",
  "Experience level",
  "Days per week",
  "Equipment",
  "Injuries/limitations",
  "Body focus",
] as const;

const SUBSTITUTIONS = [
  "Equipment substitutions",
  "Easier exercise swaps",
  "Harder exercise swaps",
  "Injury-friendly swaps",
] as const;

const PROGRESSION_STYLES = [
  { value: "add_reps_first", label: "Add reps first" },
  { value: "add_weight_first", label: "Add weight first" },
  { value: "rpe_rir", label: "RPE/RIR based" },
  { value: "fixed_weekly", label: "Fixed weekly progression" },
  { value: "coach_manual", label: "Coach updates manually" },
] as const;

const CHECK_IN_TYPES = [
  { value: "none", label: "No check-ins" },
  { value: "optional_weekly", label: "Optional weekly check-ins" },
  { value: "required_weekly", label: "Required weekly check-ins" },
] as const;

const DEFAULT_CHECK_IN_QUESTIONS = [
  "How many workouts did you complete this week?",
  "What felt hardest?",
  "Any pain or limitations?",
  "How is your energy?",
  "Any questions for your coach?",
];

const OFFER_TYPES = [
  { value: "monthly", label: "Monthly access" },
  { value: "annual", label: "Annual access" },
  { value: "one_time", label: "One-time program" },
  { value: "free", label: "Free program" },
] as const;

const CTA_OPTIONS = [
  { value: "start_program", label: "Start Program" },
  { value: "take_fit_check", label: "Take Fit Check" },
  { value: "train_with_me", label: "Train With Me" },
  { value: "join_program", label: "Join Program" },
] as const;

const AUDIENCE_SIZES = ["Under 1k", "1k–10k", "10k–50k", "50k–250k", "250k+"] as const;

const FIT_CHECK_QUESTION_DEFS = [
  { id: "main_goal", input: "Goal", question: "What is your main goal?" },
  { id: "experience", input: "Experience level", question: "What is your training experience?" },
  { id: "days_per_week", input: "Days per week", question: "How many days can you train?" },
  { id: "equipment", input: "Equipment", question: "What equipment do you have?" },
  { id: "injuries", input: "Injuries/limitations", question: "Any injuries or limitations?" },
  { id: "body_focus", input: "Body focus", question: "What body parts do you care about most?" },
  {
    id: "coaching_preference",
    input: null,
    question: "Do you want a fixed program or coaching/check-ins?",
  },
] as const;

// ── Program generator ──────────────────────────────────────────────────────
interface Blueprint {
  name: string;
  movements: string[];
}

const BLUEPRINTS: Record<string, Blueprint> = {
  full_body: {
    name: "Full Body",
    movements: [
      "Back Squat",
      "Bench Press",
      "Lat Pulldown",
      "Dumbbell Shoulder Press",
      "Romanian Deadlift",
    ],
  },
  upper: {
    name: "Upper Body",
    movements: [
      "Bench Press",
      "Bent-Over Row",
      "Overhead Press",
      "Lat Pulldown",
      "Dumbbell Curl",
      "Triceps Pushdown",
    ],
  },
  lower: {
    name: "Lower Body",
    movements: [
      "Back Squat",
      "Romanian Deadlift",
      "Leg Press",
      "Walking Lunge",
      "Standing Calf Raise",
    ],
  },
  push: {
    name: "Push",
    movements: [
      "Bench Press",
      "Overhead Press",
      "Incline Dumbbell Press",
      "Lateral Raise",
      "Triceps Pushdown",
    ],
  },
  pull: {
    name: "Pull",
    movements: ["Deadlift", "Lat Pulldown", "Bent-Over Row", "Face Pull", "Dumbbell Curl"],
  },
  legs: {
    name: "Legs",
    movements: [
      "Back Squat",
      "Romanian Deadlift",
      "Leg Press",
      "Leg Curl",
      "Standing Calf Raise",
    ],
  },
};

function splitKeysForConfig(
  days: number,
  goal: string,
  splitType: string,
): string[] {
  const ppl = ["push", "pull", "legs"];
  switch (splitType) {
    case "full_body":
      return Array.from({ length: days }, () => "full_body");
    case "upper_lower":
      return Array.from({ length: days }, (_, i) => (i % 2 === 0 ? "upper" : "lower"));
    case "push_pull_legs":
      return Array.from({ length: days }, (_, i) => ppl[i % 3]);
    case "body_part_split":
      if (days <= 3) return ppl.slice(0, days);
      if (days === 4) return ["push", "pull", "legs", "upper"];
      if (days === 5) return ["push", "pull", "legs", "upper", "lower"];
      return [...ppl, ...ppl].slice(0, days);
    default:
      if (days === 1) return ["full_body"];
      if (days === 2) return ["upper", "lower"];
      if (days === 3) return goal === "get_stronger" ? ["full_body", "full_body", "full_body"] : ppl;
      if (days === 4) return ["upper", "lower", "upper", "lower"];
      if (days === 5) return [...ppl, "upper", "lower"];
      if (days === 6) return [...ppl, ...ppl];
      return ["full_body", "upper", "lower"];
  }
}

function repScheme(goal: string): { sets: string; reps: string } {
  switch (goal) {
    case "get_stronger":
      return { sets: "4", reps: "5" };
    case "build_muscle":
      return { sets: "3", reps: "8-12" };
    case "lose_fat":
      return { sets: "3", reps: "12-15" };
    default:
      return { sets: "3", reps: "10-12" };
  }
}

function buildStarterWeeks(args: {
  goal: string;
  lengthWeeks: number;
  daysPerWeek: number;
  splitType: string;
}): ProgramWeek[] {
  const split = splitKeysForConfig(args.daysPerWeek, args.goal, args.splitType);
  const scheme = repScheme(args.goal);
  const buildDay = (key: string, dayNum: number) => {
    const bp = BLUEPRINTS[key] ?? BLUEPRINTS.full_body;
    const exercises = bp.movements.map((m) => ({
      name: m,
      sets: scheme.sets,
      reps: scheme.reps,
      notes: "",
    }));
    if (args.goal === "lose_fat") {
      exercises.push({
        name: "Conditioning finisher",
        sets: "1",
        reps: "10 min",
        notes: "Bike or row — 30s hard / 30s easy",
      });
    }
    return { day: dayNum, name: bp.name, exercises };
  };

  return Array.from({ length: Math.max(1, args.lengthWeeks) }, (_, wi) => ({
    week: wi + 1,
    label: `Week ${wi + 1}`,
    workouts: split.map((key, di) => buildDay(key, di + 1)),
  }));
}

function buildFitCheckConfig(inputs: string[], checkInType: string) {
  const selected = new Set(inputs);
  const questions = FIT_CHECK_QUESTION_DEFS.filter(
    (q) => (q.input && selected.has(q.input)) || q.id === "coaching_preference",
  ).map((q) => ({
    id: q.id,
    question: q.question,
    required: q.id !== "injuries",
  }));
  return {
    version: 1,
    check_in_type: checkInType,
    questions,
  };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function parseOptionalInt(value: string): number | undefined {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function offerLabel(type: string): string {
  return OFFER_TYPES.find((o) => o.value === type)?.label ?? type;
}

function ctaLabel(value: string): string {
  return CTA_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

function primaryResultLabel(value: string): string {
  return PRIMARY_RESULTS.find((r) => r.value === value)?.label ?? value;
}

// ── Component ───────────────────────────────────────────────────────────────
export function CoachOnboarding({
  coach,
  onComplete,
  onEditProgram,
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
  onEditProgram?: () => void;
}) {
  const [step, setStep] = useState(-1);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Brand + Proof
  const [brandName, setBrandName] = useState(coach.brand_name || coach.name || "");
  const [handle, setHandle] = useState((coach.handle || "").replace(/^@/, ""));
  const [instagramUrl, setInstagramUrl] = useState("");
  const [tiktokUrl, setTiktokUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [yearsTraining, setYearsTraining] = useState("");
  const [yearsCoaching, setYearsCoaching] = useState("");
  const [clientsHelped, setClientsHelped] = useState("");
  const [proofLine, setProofLine] = useState("");
  const [testimonials, setTestimonials] = useState<string[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(coach.photo_url || null);
  const [audienceSize, setAudienceSize] = useState("");

  // Step 2: Client + Promise
  const [primaryResult, setPrimaryResult] = useState("build_muscle");
  const [oneLinePromise, setOneLinePromise] = useState(coach.pitch || "");
  const [idealClient, setIdealClient] = useState("");
  const [bestFor, setBestFor] = useState<string[]>([]);
  const [notBestFor, setNotBestFor] = useState<string[]>([]);
  const [trainingSpecialties, setTrainingSpecialties] = useState<string[]>([]);

  // Step 3: First Program
  const [programName, setProgramName] = useState("8-Week Muscle Builder");
  const [programDescription, setProgramDescription] = useState("");
  const [mainGoal, setMainGoal] = useState("build_muscle");
  const [programExperience, setProgramExperience] = useState("intermediate");
  const [lengthWeeks, setLengthWeeks] = useState(8);
  const [daysPerWeek, setDaysPerWeek] = useState(4);
  const [equipment, setEquipment] = useState("full_gym");
  const [workoutLength, setWorkoutLength] = useState("60");
  const [splitType, setSplitType] = useState("upper_lower");
  const [bodyFocus, setBodyFocus] = useState<string[]>([]);

  // Step 4: Personalization
  const [personalizationEnabled, setPersonalizationEnabled] = useState(true);
  const [personalizationInputs, setPersonalizationInputs] = useState<string[]>([
    ...PERSONALIZATION_INPUTS,
  ]);
  const [allowedSubstitutions, setAllowedSubstitutions] = useState<string[]>([
    "Equipment substitutions",
    "Easier exercise swaps",
  ]);
  const [progressionStyle, setProgressionStyle] = useState("add_reps_first");
  const [checkInType, setCheckInType] = useState("optional_weekly");
  const [weeklyCheckInQuestions, setWeeklyCheckInQuestions] = useState<string[]>([
    ...DEFAULT_CHECK_IN_QUESTIONS,
  ]);
  const [clientQuestionsEnabled, setClientQuestionsEnabled] = useState(true);
  const [broadcastsEnabled, setBroadcastsEnabled] = useState(true);

  // Step 5: Offer + Publish
  const [offerType, setOfferType] = useState("monthly");
  const [priceDollars, setPriceDollars] = useState("29");
  const [freeSampleWorkoutEnabled, setFreeSampleWorkoutEnabled] = useState(true);
  const [ctaText, setCtaText] = useState("take_fit_check");

  const fitCheckConfig = useMemo(
    () => buildFitCheckConfig(personalizationInputs, checkInType),
    [personalizationInputs, checkInType],
  );

  const starterWeeks = useMemo(
    () =>
      buildStarterWeeks({
        goal: mainGoal,
        lengthWeeks,
        daysPerWeek,
        splitType,
      }),
    [mainGoal, lengthWeeks, daysPerWeek, splitType],
  );

  const isFreeOffer = offerType === "free";
  const priceCents = isFreeOffer ? 0 : Math.round(parseFloat(priceDollars || "0") * 100);

  const toggleMulti = (value: string, selected: string[], setter: (v: string[]) => void, max?: number) => {
    setter(
      selected.includes(value)
        ? selected.filter((x) => x !== value)
        : max && selected.length >= max
          ? selected
          : [...selected, value],
    );
  };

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

  const coachProfilePayload = () => ({
    brand_name: brandName.trim() || undefined,
    handle: handle.trim() || undefined,
    pitch: oneLinePromise.trim() || undefined,
    instagram_url: instagramUrl.trim() || undefined,
    tiktok_url: tiktokUrl.trim() || undefined,
    youtube_url: youtubeUrl.trim() || undefined,
    proof_line: proofLine.trim() || undefined,
    years_training: parseOptionalInt(yearsTraining),
    years_coaching: parseOptionalInt(yearsCoaching),
    clients_helped: parseOptionalInt(clientsHelped),
    ideal_client: idealClient.trim() || undefined,
  });

  const onboardingPayload = (publishStatus: "draft" | "published", programId?: string) => ({
    audience_size: audienceSize || undefined,
    specialties: trainingSpecialties.length ? trainingSpecialties : undefined,
    testimonials: testimonials.filter((t) => t.trim()),
    primary_result: primaryResult,
    one_line_promise: oneLinePromise.trim() || undefined,
    ideal_client: idealClient.trim() || undefined,
    best_for: bestFor.length ? bestFor : undefined,
    not_best_for: notBestFor.length ? notBestFor : undefined,
    program_name: programName.trim() || undefined,
    program_description: programDescription.trim() || undefined,
    main_goal: mainGoal,
    program_experience_level: programExperience,
    offer_length_weeks: lengthWeeks,
    training_days_per_week: daysPerWeek,
    offer_days_per_week: daysPerWeek,
    equipment,
    workout_length: workoutLength,
    split_type: splitType,
    body_focus: bodyFocus.length ? bodyFocus : undefined,
    first_program_id: programId,
    personalization_enabled: personalizationEnabled,
    personalization_inputs: personalizationInputs,
    allowed_substitutions: allowedSubstitutions,
    progression_style: progressionStyle,
    check_in_type: checkInType,
    weekly_check_in_questions: weeklyCheckInQuestions.filter((q) => q.trim()),
    client_questions_enabled: clientQuestionsEnabled,
    broadcasts_enabled: broadcastsEnabled,
    fit_check_config: fitCheckConfig,
    offer_type: offerType,
    offer_is_paid: !isFreeOffer,
    offer_price_cents: priceCents,
    free_sample_workout_enabled: freeSampleWorkoutEnabled,
    cta_text: ctaText,
    publish_status: publishStatus,
    offer_goal: mainGoal,
    offer_level: programExperience,
  });

  const programMetadata = () => ({
    main_goal: mainGoal,
    experience_level: programExperience,
    equipment,
    workout_length: workoutLength,
    split_type: splitType,
    body_focus: bodyFocus,
    primary_result: primaryResult,
    best_for: bestFor,
    not_best_for: notBestFor,
    training_specialties: trainingSpecialties,
    personalization: {
      enabled: personalizationEnabled,
      inputs: personalizationInputs,
      allowed_substitutions: allowedSubstitutions,
      progression_style: progressionStyle,
    },
    coaching: {
      check_in_type: checkInType,
      weekly_check_in_questions: weeklyCheckInQuestions,
      client_questions_enabled: clientQuestionsEnabled,
      broadcasts_enabled: broadcastsEnabled,
    },
    fit_check: fitCheckConfig,
    offer: {
      type: offerType,
      price_cents: priceCents,
      cta_text: ctaText,
      free_sample_workout_enabled: freeSampleWorkoutEnabled,
    },
  });

  const persistProgress = () => {
    void updateCoachProfile(coachProfilePayload()).catch(() => undefined);
    void saveCoachOnboarding(onboardingPayload("draft")).catch(() => undefined);
  };

  const validateStep = (): string | null => {
    if (step === 0) {
      if (!brandName.trim()) return "Brand name is required.";
      if (!handle.trim()) return "Handle is required — clients use this to find you.";
    }
    if (step === 1) {
      if (!oneLinePromise.trim()) return "Add your one-line promise.";
      if (!idealClient.trim()) return "Describe your ideal client.";
    }
    if (step === 2) {
      if (!programName.trim()) return "Name your first program.";
    }
    if (step === 4) {
      if (!isFreeOffer && (!priceDollars.trim() || priceCents <= 0)) {
        return "Set a price for paid offers.";
      }
    }
    return null;
  };

  const next = () => {
    setError(null);
    const msg = validateStep();
    if (msg) {
      setError(msg);
      return;
    }
    if (step >= 0) persistProgress();
    setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
  };

  const back = () => {
    setError(null);
    setStep((s) => s - 1);
  };

  const finish = async (publishStatus: "draft" | "published", editAfter = false) => {
    if (saving) return;
    setError(null);
    const msg = validateStep();
    if (msg) {
      setError(msg);
      return;
    }
    setSaving(true);
    try {
      await updateCoachProfile(coachProfilePayload());
      const program = await createProgram({
        is_template: true,
        name: programName.trim(),
        description: programDescription.trim() || undefined,
        weeks: starterWeeks,
        status: publishStatus === "published" ? "active" : "draft",
        metadata: programMetadata(),
      });
      await saveCoachOnboarding({
        ...onboardingPayload(publishStatus, program.id),
        complete: true,
      });
      if (editAfter && onEditProgram) onEditProgram();
      else onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your program.");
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
          Build your first sellable program.
        </h1>
        <p className="mt-4 max-w-md text-[15px] leading-relaxed text-text-secondary">
          Five quick steps to define your promise, ideal client, program structure, and
          publish-ready offer — not just a profile.
        </p>
        <button
          type="button"
          onClick={() => setStep(0)}
          className="group mt-9 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[16px] bg-primary px-8 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright"
        >
          Get started
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
        </button>
      </div>
    );
  }

  const isLaunchPreview = step === TOTAL_STEPS - 1;
  const sampleWorkout = starterWeeks[0]?.workouts[0];

  return (
    <div className="w-full px-5 py-8 sm:px-8 lg:px-10">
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

      {/* Step 1: Brand + Proof */}
      {step === 0 ? (
        <StepShell
          title="Brand + proof"
          subtitle="Your identity and trust signals for the public coach page."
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
              Profile photo
              <p className="text-[12.5px] text-text-muted/70">Optional — shown on your landing page</p>
            </div>
          </div>

          <Field label="Brand name" required>
            <input
              autoFocus
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="e.g. AK Coaching"
              className={inputCls}
            />
          </Field>

          <Field label="Handle" required hint="Your @ in the app.">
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

          <Field label="Social links" hint="Optional — shown on your coach page when filled.">
            <div className="flex flex-col gap-3">
              <input
                value={instagramUrl}
                onChange={(e) => setInstagramUrl(e.target.value)}
                placeholder="Instagram URL"
                className={inputCls}
              />
              <input
                value={tiktokUrl}
                onChange={(e) => setTiktokUrl(e.target.value)}
                placeholder="TikTok URL"
                className={inputCls}
              />
              <input
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="YouTube URL"
                className={inputCls}
              />
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Years training" hint="Optional">
              <input
                inputMode="numeric"
                value={yearsTraining}
                onChange={(e) => setYearsTraining(e.target.value.replace(/\D/g, ""))}
                placeholder="5"
                className={inputCls}
              />
            </Field>
            <Field label="Years coaching" hint="Optional">
              <input
                inputMode="numeric"
                value={yearsCoaching}
                onChange={(e) => setYearsCoaching(e.target.value.replace(/\D/g, ""))}
                placeholder="3"
                className={inputCls}
              />
            </Field>
            <Field label="Clients helped" hint="Optional">
              <input
                inputMode="numeric"
                value={clientsHelped}
                onChange={(e) => setClientsHelped(e.target.value.replace(/\D/g, ""))}
                placeholder="100"
                className={inputCls}
              />
            </Field>
          </div>

          <Field label="Proof line" hint="Optional — one credibility sentence.">
            <input
              value={proofLine}
              onChange={(e) => setProofLine(e.target.value)}
              placeholder="5+ years training, hypertrophy-focused, helped 100+ lifters build muscle."
              maxLength={280}
              className={inputCls}
            />
          </Field>

          <Field label="Testimonials" hint="Optional — simple text entries for now.">
            <div className="flex flex-col gap-2">
              {testimonials.map((t, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    value={t}
                    onChange={(e) =>
                      setTestimonials((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))
                    }
                    placeholder="Client result or quote…"
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => setTestimonials((prev) => prev.filter((_, j) => j !== i))}
                    className="rounded-xl border border-border-soft px-3 text-text-muted hover:text-red-400"
                    aria-label="Remove testimonial"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setTestimonials((prev) => [...prev, ""])}
                className="inline-flex items-center gap-2 self-start rounded-full border border-border-soft px-4 py-2 text-[13px] font-medium text-text-secondary hover:border-primary/30"
              >
                <Plus size={14} /> Add testimonial
              </button>
            </div>
          </Field>

          <Field label="Rough following size" hint="Optional — internal segmentation only.">
            <ChipRow
              options={AUDIENCE_SIZES.map((s) => ({ value: s, label: s }))}
              value={audienceSize}
              onPick={(v) => setAudienceSize(audienceSize === v ? "" : v)}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* Step 2: Client + Promise */}
      {step === 1 ? (
        <StepShell
          title="Client + promise"
          subtitle="Define who you help and the transformation you sell."
        >
          <Field label="Primary result">
            <ChipRow
              options={PRIMARY_RESULTS.map((r) => ({ value: r.value, label: r.label }))}
              value={primaryResult}
              onPick={setPrimaryResult}
            />
          </Field>

          <Field label="One-line promise" required>
            <input
              value={oneLinePromise}
              onChange={(e) => setOneLinePromise(e.target.value)}
              placeholder="I help intermediate lifters build muscle with structured 4-day hypertrophy training."
              maxLength={280}
              className={inputCls}
            />
          </Field>

          <Field label="Ideal client" required>
            <input
              value={idealClient}
              onChange={(e) => setIdealClient(e.target.value)}
              placeholder="Intermediate lifters with gym access who can train 4–5 days per week."
              className={inputCls}
            />
          </Field>

          <Field label="Best for" hint="Multi-select">
            <MultiChip
              options={[...BEST_FOR]}
              selected={bestFor}
              onToggle={(v) => toggleMulti(v, bestFor, setBestFor)}
            />
          </Field>

          <Field label="Not best for" hint="Optional">
            <MultiChip
              options={[...NOT_BEST_FOR]}
              selected={notBestFor}
              onToggle={(v) => toggleMulti(v, notBestFor, setNotBestFor)}
            />
          </Field>

          <Field label="Training specialties" hint="Pick up to 4.">
            <MultiChip
              options={[...TRAINING_SPECIALTIES]}
              selected={trainingSpecialties}
              onToggle={(v) => toggleMulti(v, trainingSpecialties, setTrainingSpecialties, 4)}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* Step 3: First Program */}
      {step === 2 ? (
        <StepShell
          title="First program"
          subtitle="Enough detail to generate a useful program — not a generic template."
        >
          <Field label="Program name" required>
            <input
              value={programName}
              onChange={(e) => setProgramName(e.target.value)}
              placeholder="8-Week Muscle Builder"
              className={inputCls}
            />
          </Field>

          <Field label="Program description" hint="Optional">
            <textarea
              value={programDescription}
              onChange={(e) => setProgramDescription(e.target.value)}
              rows={2}
              placeholder="Build muscle with a structured weekly split, progressive overload, and clear exercise targets."
              className={`${inputCls} resize-y`}
            />
          </Field>

          <Field label="Main goal">
            <ChipRow
              options={MAIN_GOALS.map((g) => ({ value: g.value, label: g.label }))}
              value={mainGoal}
              onPick={setMainGoal}
            />
          </Field>

          <Field label="Experience level">
            <ChipRow
              options={EXPERIENCE_LEVELS.map((l) => ({ value: l.value, label: l.label }))}
              value={programExperience}
              onPick={setProgramExperience}
            />
          </Field>

          <div className="flex flex-wrap gap-4">
            <Stepper label="Length (weeks)" value={lengthWeeks} min={1} max={24} onChange={setLengthWeeks} />
            <Stepper label="Days / week" value={daysPerWeek} min={1} max={6} onChange={setDaysPerWeek} />
          </div>

          <Field label="Equipment">
            <ChipRow
              options={EQUIPMENT.map((e) => ({ value: e.value, label: e.label }))}
              value={equipment}
              onPick={setEquipment}
            />
          </Field>

          <Field label="Workout length">
            <ChipRow
              options={WORKOUT_LENGTHS.map((w) => ({ value: w.value, label: w.label }))}
              value={workoutLength}
              onPick={setWorkoutLength}
            />
          </Field>

          <Field label="Split type">
            <ChipRow
              options={SPLIT_TYPES.map((s) => ({ value: s.value, label: s.label }))}
              value={splitType}
              onPick={setSplitType}
            />
          </Field>

          <Field label="Body focus" hint="Multi-select">
            <MultiChip
              options={[...BODY_FOCUS]}
              selected={bodyFocus}
              onToggle={(v) => toggleMulti(v, bodyFocus, setBodyFocus)}
            />
          </Field>
        </StepShell>
      ) : null}

      {/* Step 4: Personalization + Coaching */}
      {step === 3 ? (
        <StepShell
          title="Personalization + coaching"
          subtitle="How Fitfo adapts the program per client and how check-ins work."
        >
          <ToggleField
            label="Enable personalization"
            checked={personalizationEnabled}
            onChange={setPersonalizationEnabled}
          />

          {personalizationEnabled ? (
            <Field label="Personalization inputs" hint="Used for the Fit Check quiz.">
              <MultiChip
                options={[...PERSONALIZATION_INPUTS]}
                selected={personalizationInputs}
                onToggle={(v) => toggleMulti(v, personalizationInputs, setPersonalizationInputs)}
              />
            </Field>
          ) : null}

          <Field label="Allowed substitutions">
            <MultiChip
              options={[...SUBSTITUTIONS]}
              selected={allowedSubstitutions}
              onToggle={(v) => toggleMulti(v, allowedSubstitutions, setAllowedSubstitutions)}
            />
          </Field>

          <Field label="Progression style">
            <ChipRow
              options={PROGRESSION_STYLES.map((p) => ({ value: p.value, label: p.label }))}
              value={progressionStyle}
              onPick={setProgressionStyle}
            />
          </Field>

          <Field label="Check-in type">
            <ChipRow
              options={CHECK_IN_TYPES.map((c) => ({ value: c.value, label: c.label }))}
              value={checkInType}
              onPick={setCheckInType}
            />
          </Field>

          {checkInType !== "none" ? (
            <Field label="Weekly check-in questions">
              <EditableList
                items={weeklyCheckInQuestions}
                onChange={setWeeklyCheckInQuestions}
                placeholder="Check-in question…"
              />
            </Field>
          ) : null}

          <ToggleField
            label="Client questions enabled"
            checked={clientQuestionsEnabled}
            onChange={setClientQuestionsEnabled}
          />
          <ToggleField
            label="Broadcasts enabled"
            checked={broadcastsEnabled}
            onChange={setBroadcastsEnabled}
          />

          <Field label="Fit Check preview" hint="Questions clients answer before joining.">
            <div className="rounded-2xl border border-border-soft bg-surface-muted/60 px-4 py-3">
              <ol className="list-decimal space-y-1.5 pl-4 text-[13px] text-text-secondary">
                {fitCheckConfig.questions.map((q) => (
                  <li key={q.id}>{q.question}</li>
                ))}
              </ol>
            </div>
          </Field>
        </StepShell>
      ) : null}

      {/* Step 5: Offer + Publish preview */}
      {step === 4 ? (
        <>
          <StepShell
            title="Offer + publish"
            subtitle="Package your program as a sellable offer. Review before going live."
          >
            <Field label="Offer type">
              <ChipRow
                options={OFFER_TYPES.map((o) => ({ value: o.value, label: o.label }))}
                value={offerType}
                onPick={(v) => setOfferType(v)}
              />
            </Field>

            {!isFreeOffer ? (
              <Field label="Price" required>
                <div className="flex items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                  <span className="px-3.5 py-3 text-text-muted">$</span>
                  <input
                    inputMode="decimal"
                    value={priceDollars}
                    onChange={(e) => setPriceDollars(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="29"
                    className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
                  />
                  <span className="px-4 py-3 text-[13px] text-text-muted">
                    {offerType === "annual" ? "/ year" : offerType === "one_time" ? " once" : "/ month"}
                  </span>
                </div>
              </Field>
            ) : null}

            <ToggleField
              label="Free sample workout"
              checked={freeSampleWorkoutEnabled}
              onChange={setFreeSampleWorkoutEnabled}
            />

            <Field label="CTA text">
              <ChipRow
                options={CTA_OPTIONS.map((c) => ({ value: c.value, label: c.label }))}
                value={ctaText}
                onPick={setCtaText}
              />
            </Field>
          </StepShell>

          <div className="mt-8 rounded-3xl border border-border-soft bg-surface p-6">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
              Launch preview
            </p>

            <div className="mt-4 border-b border-border-soft pb-5">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-sm font-bold text-primary-soft-text">
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(brandName)
                  )}
                </div>
                <div>
                  <h3
                    className="text-[20px] font-bold text-text-primary"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {brandName}
                  </h3>
                  <p className="mt-1 text-[14px] text-text-secondary">{oneLinePromise}</p>
                  <p className="mt-2 text-[13px] text-text-muted">
                    <span className="font-medium text-text-secondary">Ideal client:</span>{" "}
                    {idealClient}
                  </p>
                  {proofLine ? (
                    <p className="mt-1 text-[13px] text-text-muted">{proofLine}</p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary/15 text-primary">
                <Dumbbell size={20} />
              </span>
              <div>
                <h4 className="text-[17px] font-bold text-text-primary">{programName}</h4>
                <p className="text-[13px] text-text-muted">
                  {lengthWeeks} weeks · {daysPerWeek} days/week ·{" "}
                  {primaryResultLabel(primaryResult)}
                </p>
                {programDescription ? (
                  <p className="mt-1 text-[13px] text-text-secondary">{programDescription}</p>
                ) : null}
              </div>
            </div>

            <div className="mt-5">
              <p className="text-[13px] font-semibold text-text-primary">What&apos;s included</p>
              <ul className="mt-2 space-y-1 text-[13px] text-text-muted">
                <li>Structured {lengthWeeks}-week {SPLIT_TYPES.find((s) => s.value === splitType)?.label?.toLowerCase()} split</li>
                {personalizationEnabled ? <li>Personalized via Fit Check</li> : null}
                {checkInType !== "none" ? (
                  <li>
                    {checkInType === "required_weekly" ? "Required" : "Optional"} weekly check-ins
                  </li>
                ) : null}
                {freeSampleWorkoutEnabled ? <li>Free sample workout preview</li> : null}
              </ul>
            </div>

            {freeSampleWorkoutEnabled && sampleWorkout ? (
              <div className="mt-5 rounded-2xl border border-border-soft bg-surface-muted/60 px-4 py-3.5">
                <p className="text-[13px] font-semibold text-text-primary">Sample workout</p>
                <p className="text-[14.5px] font-medium text-text-primary">{sampleWorkout.name}</p>
                <p className="mt-1 text-[12.5px] text-text-muted">
                  {sampleWorkout.exercises.map((e) => e.name).join(" · ")}
                </p>
              </div>
            ) : null}

            <div className="mt-5 rounded-2xl border border-border-soft bg-surface-muted/60 px-4 py-3.5">
              <p className="text-[13px] font-semibold text-text-primary">Fit Check quiz</p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[12.5px] text-text-muted">
                {fitCheckConfig.questions.map((q) => (
                  <li key={q.id}>{q.question}</li>
                ))}
              </ol>
            </div>

            <div className="mt-5 flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3.5">
              <div>
                <p className="text-[13px] text-text-muted">{offerLabel(offerType)}</p>
                <p className="text-[22px] font-bold text-text-primary">
                  {isFreeOffer ? "Free" : `$${priceDollars || "0"}`}
                </p>
              </div>
              <span className="rounded-full bg-primary px-4 py-2 text-[13px] font-bold text-black">
                {ctaLabel(ctaText)}
              </span>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => void finish("draft")}
              disabled={saving}
              className="flex min-h-[52px] flex-1 items-center justify-center rounded-[16px] border border-border-soft px-6 text-[15px] font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save draft"}
            </button>
            <button
              type="button"
              onClick={() => void finish("draft", true)}
              disabled={saving}
              className="flex min-h-[52px] flex-1 items-center justify-center rounded-[16px] border border-border-soft px-6 text-[15px] font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-50"
            >
              Edit program
            </button>
            <button
              type="button"
              onClick={() => void finish("published")}
              disabled={saving}
              className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-[16px] bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright disabled:opacity-50"
            >
              {saving ? "Publishing…" : "Publish program"}
              {!saving ? <Rocket size={18} strokeWidth={2.2} /> : null}
            </button>
          </div>
        </>
      ) : null}

      {!isLaunchPreview ? (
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

// ── Shared UI ───────────────────────────────────────────────────────────────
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
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-text-primary">
          {label}
          {required ? <span className="text-primary"> *</span> : null}
        </span>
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

function MultiChip({
  options,
  selected,
  onToggle,
}: {
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = selected.includes(o);
        return (
          <button
            key={o}
            type="button"
            onClick={() => onToggle(o)}
            className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
              active
                ? "border-primary/55 bg-primary/10 text-primary-bright"
                : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
            }`}
          >
            {active ? "✓ " : ""}
            {o}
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

function ToggleField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-border-soft bg-surface-muted px-4 py-3.5">
      <span className="text-[13px] font-semibold text-text-primary">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 rounded-full transition ${checked ? "bg-primary" : "bg-border-soft"}`}
      >
        <span
          className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
            checked ? "left-[22px]" : "left-0.5"
          }`}
        />
      </button>
    </label>
  );
}

function EditableList({
  items,
  onChange,
  placeholder,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {items.map((item, i) => (
        <div key={i} className="flex gap-2">
          <input
            value={item}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            placeholder={placeholder}
            className={`${inputCls} flex-1`}
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="rounded-xl border border-border-soft px-3 text-text-muted hover:text-red-400"
            aria-label="Remove"
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, ""])}
        className="inline-flex items-center gap-2 self-start rounded-full border border-border-soft px-4 py-2 text-[13px] font-medium text-text-secondary hover:border-primary/30"
      >
        <Plus size={14} /> Add question
      </button>
    </div>
  );
}
