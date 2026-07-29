"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Ban,
  Brain,
  ChevronDown,
  Dumbbell,
  HeartPulse,
  Loader2,
  MessageCircle,
  Mic,
  PencilLine,
  Plus,
  Salad,
  Sparkles,
  TrendingUp,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  CoachingApiError,
  buildCreatorBrain,
  getCreatorBrain,
  saveCreatorBrainSection,
  type CreatorBrain,
  type CreatorBrainSection,
  type CreatorBrainState,
} from "@/lib/coachingApi";
import { CoachVoiceSetupCard } from "./CoachVoiceSetupCard";
import { ExerciseCombobox } from "./ExerciseCombobox";

const POLL_MS = 1500;

const SECTION_ORDER = [
  "programming_philosophy",
  "exercise_preferences",
  "progression_rules",
  "nutrition_philosophy",
  "communication_tone",
  "injury_modifications",
  "beginner_vs_advanced",
  "never_recommends",
] as const;

type SectionKey = (typeof SECTION_ORDER)[number];

const SECTION_META: Record<
  SectionKey,
  { label: string; title: string; icon: LucideIcon; blurb: string; placeholder: string }
> = {
  programming_philosophy: {
    label: "Programming",
    title: "Programming philosophy",
    icon: Dumbbell,
    blurb: "Splits, volume, and how you structure training",
    placeholder: "e.g. Every block starts with a 4-day upper/lower split",
  },
  exercise_preferences: {
    label: "Exercises",
    title: "Exercise preferences",
    icon: TrendingUp,
    blurb: "Movements you favor, cues, and equipment leanings",
    placeholder: "e.g. Trap bar deadlift over conventional for most clients",
  },
  progression_rules: {
    label: "Progression",
    title: "Progression rules",
    icon: Sparkles,
    blurb: "How you advance load, reps, and difficulty",
    placeholder: "e.g. Add load once they hit the top of the rep range twice",
  },
  nutrition_philosophy: {
    label: "Nutrition",
    title: "Nutrition philosophy",
    icon: Salad,
    blurb: "Calories, protein, flexibility, and diet approach",
    placeholder: "e.g. Protein first, 1g per lb of goal bodyweight",
  },
  communication_tone: {
    label: "Tone",
    title: "Communication tone",
    icon: MessageCircle,
    blurb: "How you talk to clients — energy and phrasing",
    placeholder: "e.g. Direct and warm, never hype-y or drill-sergeant",
  },
  injury_modifications: {
    label: "Injuries",
    title: "Injury modification rules",
    icon: HeartPulse,
    blurb: "Adjustments around pain and limitations",
    placeholder: "e.g. Swap back squats for split squats on any knee pain",
  },
  beginner_vs_advanced: {
    label: "Experience",
    title: "Beginner vs advanced decision rules",
    icon: UserRound,
    blurb: "How advice changes by client level",
    placeholder: "e.g. Beginners get full-body 3x/week before any split",
  },
  never_recommends: {
    label: "Never recommend",
    title: "Things they never recommend",
    icon: Ban,
    blurb: "Things you warn against or refuse to program",
    placeholder: "e.g. Never program upright rows",
  },
};

/** A blank canvas for coaches authoring a section before any TikTok build. */
function emptySection(key: SectionKey): CreatorBrainSection {
  return {
    title: SECTION_META[key].title,
    summary: "",
    points: [],
    evidence: [],
    confidence: "low",
    manual_points: [],
    manual_summary: "",
    has_manual: false,
  };
}

type FlowPhase = "setup" | "building" | "active";

function brainIsSyncing(brain: CreatorBrain | null | undefined): boolean {
  if (!brain) return false;
  if (brain.status === "running") return true;
  const stage = brain.source_stats?.stage;
  return stage === "scraping" || stage === "transcribing" || stage === "distilling";
}

function brainIsLive(brain: CreatorBrain | null | undefined): boolean {
  if (!brain) return false;
  const status = brain.status === "completed" ? "active" : brain.status;
  return Boolean(status === "active" && brain.sections);
}

function hasSectionContent(brain: CreatorBrain | null | undefined): boolean {
  const sections = brain?.sections;
  if (!sections) return false;
  return Object.values(sections).some(
    (section) => Boolean(section.summary?.trim() || section.points.length > 0),
  );
}

function stageLabel(brain: CreatorBrain | null | undefined): string {
  const stats = brain?.source_stats;
  switch (stats?.stage) {
    case "scraping":
      return "Scraping your TikTok profile";
    case "transcribing":
      return `Transcribing top videos (${stats.transcribed ?? 0}/${stats.transcribe_target ?? 0})`;
    case "distilling": {
      const done = stats.sections_done ?? 0;
      const total = stats.sections_total ?? SECTION_ORDER.length;
      return done
        ? `Distilling coaching rules (${done}/${total})`
        : "Distilling your coaching rules";
    }
    default:
      return "Building your brain";
  }
}

function buildSteps(brain: CreatorBrain | null | undefined) {
  const stage = brain?.source_stats?.stage;
  const transcribed = brain?.source_stats?.transcribed ?? 0;
  const transcribeTarget = brain?.source_stats?.transcribe_target ?? 0;
  const sectionsDone = brain?.source_stats?.sections_done ?? 0;
  const sectionsTotal = brain?.source_stats?.sections_total ?? SECTION_ORDER.length;
  return [
    {
      key: "scraping",
      label: "Scrape TikTok",
      detail: brain?.source_stats?.videos_found
        ? `${brain.source_stats.videos_found} videos found`
        : "Pulling recent posts and captions",
      done: stage === "transcribing" || stage === "distilling" || stage === "done",
      active: stage === "scraping" || !stage,
    },
    {
      key: "transcribing",
      label: "Transcribe top videos",
      detail: transcribeTarget ? `${transcribed}/${transcribeTarget} transcripts` : "Capturing what you actually say",
      done: stage === "distilling" || stage === "done",
      active: stage === "transcribing",
    },
    {
      key: "distilling",
      label: "Distill coaching rules",
      detail:
        stage === "distilling" && sectionsDone
          ? `${sectionsDone}/${sectionsTotal} areas distilled`
          : "Eight knowledge areas from your content",
      done: stage === "done",
      active: stage === "distilling",
    },
  ];
}

function ConfidenceBadge({ level }: { level: CreatorBrainSection["confidence"] }) {
  const cls =
    level === "high"
      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
      : level === "medium"
        ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
        : "border-border-soft bg-surface-muted text-text-muted";
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cls}`}>
      {level}
    </span>
  );
}

function AgentOrb({ busy = false }: { busy?: boolean }) {
  return (
    <div className="relative flex h-10 w-10 shrink-0 items-center justify-center">
      <span
        aria-hidden
        className={`creator-brain-orb-ring absolute inset-0 rounded-full border border-primary/30 bg-primary/8 ${
          busy ? "creator-brain-orb-busy" : ""
        }`}
      />
      <Brain size={17} className="relative text-primary" />
    </div>
  );
}

function TypingDots() {
  return (
    <div className="creator-brain-msg flex gap-3" aria-hidden>
      <AgentOrb busy />
      <div className="flex items-center gap-1.5 pt-3">
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
      </div>
    </div>
  );
}

function AgentMessage({
  children,
  delayMs = 0,
  showOrb = true,
  busy = false,
  animate = true,
}: {
  children: ReactNode;
  delayMs?: number;
  showOrb?: boolean;
  busy?: boolean;
  animate?: boolean;
}) {
  return (
    <div
      className={`flex gap-3 ${animate ? "creator-brain-msg" : ""}`}
      style={animate ? { animationDelay: `${delayMs}ms` } : undefined}
    >
      {showOrb ? <AgentOrb busy={busy} /> : <div className="w-10 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1 pt-1 text-[15px] leading-relaxed text-text-secondary">
        {children}
      </div>
    </div>
  );
}

function CreatorBrainMotionStyles() {
  return (
    <style>{`
      @keyframes creator-brain-fade-up {
        from { opacity: 0; transform: translateY(14px); filter: blur(4px); }
        to { opacity: 1; transform: translateY(0); filter: blur(0); }
      }
      @keyframes creator-brain-chip {
        from { opacity: 0; transform: translateY(8px) scale(0.96); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes creator-brain-orb {
        0%, 100% { transform: scale(1); border-color: rgba(255,90,20,0.28); }
        50% { transform: scale(1.06); border-color: rgba(255,90,20,0.5); }
      }
      @keyframes creator-brain-dot {
        0%, 80%, 100% { opacity: 0.28; transform: translateY(0); }
        40% { opacity: 1; transform: translateY(-2px); }
      }
      @keyframes creator-brain-sheen {
        0% { transform: translateX(-120%); }
        100% { transform: translateX(120%); }
      }
      .creator-brain-msg {
        animation: creator-brain-fade-up 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .creator-brain-chip {
        animation: creator-brain-chip 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .creator-brain-orb-ring {
        animation: creator-brain-orb 4.5s ease-in-out infinite;
      }
      .creator-brain-orb-busy {
        animation: creator-brain-orb 1.4s ease-in-out infinite;
      }
      .creator-brain-dot {
        animation: creator-brain-dot 1.2s ease-in-out infinite;
      }
      .creator-brain-dot:nth-child(2) { animation-delay: 0.15s; }
      .creator-brain-dot:nth-child(3) { animation-delay: 0.3s; }
      .creator-brain-cta {
        position: relative;
        overflow: hidden;
      }
      .creator-brain-cta::after {
        content: "";
        position: absolute;
        inset: 0;
        background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.35) 50%, transparent 65%);
        transform: translateX(-120%);
        pointer-events: none;
      }
      .creator-brain-cta:not(:disabled):hover::after {
        animation: creator-brain-sheen 0.85s ease;
      }
      .creator-brain-input:focus-within {
        border-color: rgba(255,90,20,0.45);
        box-shadow: 0 0 0 3px rgba(255,90,20,0.08);
      }
      @media (prefers-reduced-motion: reduce) {
        .creator-brain-msg,
        .creator-brain-chip,
        .creator-brain-orb-ring,
        .creator-brain-orb-busy,
        .creator-brain-dot,
        .creator-brain-cta:not(:disabled):hover::after {
          animation: none !important;
        }
      }
    `}</style>
  );
}

const INTRO_SEEN_KEY = "fitfo.creator-brain.intro-seen";

function hasSeenCreatorBrainIntro(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markCreatorBrainIntroSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {
    // ignore quota / private mode
  }
}

function SetupPhase({
  handle,
  setHandle,
  setHandleTouched,
  starting,
  running,
  brain,
  error,
  onBuild,
  onWriteManually,
}: {
  handle: string;
  setHandle: (value: string) => void;
  setHandleTouched: (value: boolean) => void;
  starting: boolean;
  running: boolean;
  brain: CreatorBrain | null;
  error: string | null;
  onBuild: () => void;
  onWriteManually: () => void;
}) {
  const failed = brain?.status === "failed";
  const canSubmit = Boolean(handle.trim()) && !running && !starting;
  const [mode, setMode] = useState<"pending" | "animate" | "static">("pending");
  const [beat, setBeat] = useState(0);
  const animateIntro = mode === "animate";

  useEffect(() => {
    if (hasSeenCreatorBrainIntro()) {
      setBeat(3);
      setMode("static");
      return;
    }
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setBeat(3);
      setMode("static");
      markCreatorBrainIntroSeen();
      return;
    }
    setMode("animate");
    const timers = [
      window.setTimeout(() => setBeat(1), 420),
      window.setTimeout(() => setBeat(2), 1100),
      window.setTimeout(() => {
        setBeat(3);
        markCreatorBrainIntroSeen();
      }, 1780),
    ];
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, []);

  if (mode === "pending") {
    return (
      <div className="relative mx-auto w-full max-w-2xl py-8">
        <div className="h-24 rounded-2xl bg-surface/40" aria-hidden />
      </div>
    );
  }

  return (
    <div className="relative w-full">
      <CreatorBrainMotionStyles />

      <div className="relative mx-auto w-full max-w-2xl space-y-8">
        {animateIntro && beat < 1 ? <TypingDots /> : null}

        {beat >= 1 ? (
          <AgentMessage animate={animateIntro}>
            <p className="text-[18px] font-semibold tracking-[-0.03em] text-text-primary">
              I&apos;m your Creator Brain.
            </p>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed">
              Drop your TikTok once. I&apos;ll learn from 10 of your videos, distill your rules,
              then you can teach me 10 more whenever you want.
            </p>
          </AgentMessage>
        ) : null}

        {beat >= 2 ? (
          <AgentMessage animate={animateIntro}>
            <p>I&apos;ll pull these from your content:</p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              {SECTION_ORDER.map((key, index) => {
                const meta = SECTION_META[key];
                const Icon = meta.icon;
                return (
                  <span
                    key={key}
                    className={`inline-flex items-center gap-1.5 rounded-full border border-border-soft/80 bg-surface/70 px-2.5 py-1.5 text-[12px] text-text-secondary transition hover:border-primary/30 hover:text-text-primary ${
                      animateIntro ? "creator-brain-chip" : ""
                    }`}
                    style={animateIntro ? { animationDelay: `${index * 55}ms` } : undefined}
                    title={meta.blurb}
                  >
                    <Icon size={12} className="text-primary" />
                    {meta.label}
                  </span>
                );
              })}
            </div>
          </AgentMessage>
        ) : null}

        {beat >= 3 ? (
          <AgentMessage animate={animateIntro}>
            <p className="font-medium text-text-primary">What&apos;s your TikTok?</p>
            <form
              className="mt-3.5 max-w-xl"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSubmit) onBuild();
              }}
            >
              <div className="creator-brain-input flex items-center gap-2 rounded-2xl border border-border-soft bg-surface p-1.5 transition duration-300">
                <div className="flex min-w-0 flex-1 items-center px-3">
                  <span className="text-[15px] text-text-muted">@</span>
                  <input
                    value={handle}
                    onChange={(e) => {
                      setHandle(e.target.value.replace(/^@/, ""));
                      setHandleTouched(true);
                    }}
                    placeholder="jesse_wilson7"
                    disabled={running || starting}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    className="w-full bg-transparent px-1.5 py-2.5 text-[15px] text-text-primary outline-none placeholder:text-text-muted/55 disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="creator-brain-cta inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition duration-200 hover:-translate-y-px hover:shadow-[0_12px_28px_-12px_rgba(255,90,20,0.75)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
                >
                  {starting ? (
                    <Loader2 className="animate-spin" size={15} />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  {failed ? "Try again" : starting ? "Connecting…" : "Connect"}
                </button>
              </div>
            </form>

            {failed ? (
              <p className="mt-3 flex items-start gap-2 text-[13px] text-red-300">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                That build failed{brain?.error ? `: ${brain.error}` : ""}. Check the handle and try
                again.
              </p>
            ) : null}
            {error ? (
              <p className="mt-3 text-[13px] text-red-300">{error}</p>
            ) : null}

            <p className="mt-4 text-[13px] text-text-muted">
              No TikTok, or want to spell it out yourself?{" "}
              <button
                type="button"
                onClick={onWriteManually}
                className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 transition hover:underline"
              >
                <PencilLine size={13} />
                Write your training philosophy
              </button>
            </p>
          </AgentMessage>
        ) : null}
      </div>
    </div>
  );
}

function formatCaptionSample(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .trim();
}

function SyncProgressCard({ brain }: { brain: CreatorBrain | null }) {
  const steps = buildSteps(brain);
  const snippets = brain?.source_stats?.recent_snippets ?? [];
  const captions = brain?.source_stats?.captions ?? 0;
  const scraped = (brain?.source_stats?.scraped_samples ?? [])
    .map(formatCaptionSample)
    .filter(Boolean);

  return (
    <div className="space-y-4 rounded-2xl border border-primary/20 bg-primary/4 px-5 py-5 sm:px-6 sm:py-6">
      <div className="flex items-start gap-3">
        <AgentOrb busy />
        <div className="min-w-0 flex-1 pt-1">
          <p className="text-[15px] font-semibold text-text-primary">{stageLabel(brain)}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Learning from up to {brain?.batch_size ?? 10} videos in this pass.
          </p>
        </div>
      </div>

      <ol className="space-y-2.5">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-3 px-0.5 py-1.5">
            <span
              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                step.active
                  ? "animate-pulse bg-primary"
                  : step.done
                    ? "bg-primary/70"
                    : "bg-border-soft"
              }`}
            />
            <div className="min-w-0">
              <p
                className={`text-[13px] font-semibold ${
                  step.active || step.done ? "text-text-primary" : "text-text-muted"
                }`}
              >
                {step.label}
              </p>
              <p className="text-[12px] text-text-muted">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {scraped.length ? (
        <div className="border-t border-border-soft/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
              Reading now
            </p>
            <p className="text-[11px] text-text-muted">
              {captions} caption{captions === 1 ? "" : "s"}
              {brain?.source_stats?.transcribed
                ? ` · ${brain.source_stats.transcribed} transcribed`
                : ""}
            </p>
          </div>
          <ul className="mt-2.5 max-h-44 space-y-2 overflow-y-auto">
            {scraped.map((caption, index) => (
              <li
                key={`${index}-${caption.slice(0, 24)}`}
                className="rounded-xl border border-border-soft/60 bg-black/20 px-3 py-2.5"
              >
                <p className="line-clamp-2 text-[13px] leading-relaxed text-text-secondary">
                  <span className="text-text-muted">&ldquo;</span>
                  {caption}
                  <span className="text-text-muted">&rdquo;</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : captions || snippets.length ? (
        <div className="border-t border-border-soft/70 pt-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
            Latest from TikTok
          </p>
          {captions ? (
            <p className="mt-1.5 text-[12px] text-text-secondary">
              {captions} captions collected
              {brain?.source_stats?.transcribed
                ? ` · ${brain.source_stats.transcribed} transcripts ready`
                : ""}
            </p>
          ) : null}
          {snippets.length ? (
            <div className="mt-2 space-y-1.5">
              {snippets.slice(-2).map((snippet) => {
                const text = formatCaptionSample(snippet);
                if (!text) return null;
                return (
                  <p
                    key={snippet}
                    className="line-clamp-2 text-[13px] italic leading-relaxed text-text-secondary"
                  >
                    &ldquo;{text}&rdquo;
                  </p>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function BuildingPhase({ brain }: { brain: CreatorBrain | null }) {
  return (
    <div className="relative w-full space-y-6 py-4 sm:py-5">
      <CreatorBrainMotionStyles />
      <div className="relative mx-auto w-full max-w-2xl space-y-6">
        <AgentMessage busy>
          <p className="text-[18px] font-semibold tracking-[-0.03em] text-text-primary">
            On it{brain?.source_handle ? ` (@${brain.source_handle})` : ""}.
          </p>
          <p className="mt-2">
            I&apos;m reading up to {brain?.batch_size ?? 10} videos now. Hang tight. When this
            batch finishes, you can teach me 10 more.
          </p>
        </AgentMessage>
        <div className="creator-brain-msg" style={{ animationDelay: "180ms" }}>
          <SyncProgressCard brain={brain} />
        </div>
      </div>
    </div>
  );
}

function SectionDetail({
  sectionKey,
  section,
  onSave,
}: {
  sectionKey: SectionKey;
  section: CreatorBrainSection;
  onSave: (key: SectionKey, input: { summary: string; points: string[] }) => Promise<void>;
}) {
  const [showEvidence, setShowEvidence] = useState(false);

  const manualPoints = useMemo(() => section.manual_points ?? [], [section.manual_points]);
  const manualSummary = section.manual_summary ?? "";

  const [draftPoints, setDraftPoints] = useState<string[]>(manualPoints);
  const [draftSummary, setDraftSummary] = useState(manualSummary);
  const [newPoint, setNewPoint] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // No prop-sync effect needed: the parent keys this component by section, so
  // switching sections remounts it, and after a save the refreshed props match
  // the draft, which clears `dirty` on its own.

  // Points the distillation found, minus anything the coach also wrote, so the
  // two lists never show the same rule twice.
  const distilled = useMemo(() => {
    const mine = new Set(manualPoints.map((p) => p.trim().toLowerCase()));
    return section.points.filter((p) => !mine.has(p.trim().toLowerCase()));
  }, [manualPoints, section.points]);

  const dirty =
    draftSummary.trim() !== manualSummary.trim() ||
    draftPoints.length !== manualPoints.length ||
    draftPoints.some((p, i) => p !== manualPoints[i]);

  const addPoint = () => {
    const text = newPoint.trim();
    if (!text) return;
    setDraftPoints((prev) => [...prev, text].slice(0, 12));
    setNewPoint("");
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(sectionKey, { summary: draftSummary, points: draftPoints });
    } catch (e) {
      setSaveError(e instanceof CoachingApiError ? e.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
        <div>
          <h3 className="text-[18px] font-bold text-text-primary">{section.title}</h3>
          {section.summary ? (
            <p className="mt-1 max-w-2xl text-[14px] leading-relaxed text-text-secondary">
              {section.summary}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {section.has_manual ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2.5 py-1 text-[11px] font-semibold text-primary-soft-text">
              <PencilLine size={12} />
              Yours
            </span>
          ) : null}
          <ConfidenceBadge level={section.confidence} />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {distilled.length ? (
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              Rules we extracted
            </p>
            <ol className="mt-3 space-y-3">
              {distilled.map((point, index) => (
                <li key={point} className="flex gap-3 text-[14px] leading-snug text-text-primary">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-bold text-text-muted">
                    {index + 1}
                  </span>
                  <span className="pt-0.5">{point}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-6 text-center text-[13px] text-text-muted">
            Nothing distilled for this area yet. Write the rules yourself below, or hit Learn 10
            more to pull in more of your content.
          </p>
        )}

        <ManualSectionEditor
          addPoint={addPoint}
          dirty={dirty}
          draftPoints={draftPoints}
          draftSummary={draftSummary}
          exercisePicker={sectionKey === "exercise_preferences"}
          newPoint={newPoint}
          onSave={() => void save()}
          placeholder={SECTION_META[sectionKey].placeholder}
          removePoint={(index) =>
            setDraftPoints((prev) => prev.filter((_, i) => i !== index))
          }
          saveError={saveError}
          saving={saving}
          setDraftSummary={setDraftSummary}
          setNewPoint={setNewPoint}
        />

        {section.evidence.length ? (
          <div className="mt-6 border-t border-border-soft pt-4">
            <button
              type="button"
              onClick={() => setShowEvidence((open) => !open)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
            >
              <span>Source quotes ({section.evidence.length})</span>
              <ChevronDown
                size={16}
                className={`shrink-0 transition ${showEvidence ? "rotate-180" : ""}`}
              />
            </button>
            {showEvidence ? (
              <div className="mt-2 space-y-2">
                {section.evidence.map((quote) => (
                  <p
                    key={quote}
                    className="rounded-xl border border-border-soft bg-surface-muted/50 px-3.5 py-2.5 text-[13px] italic leading-relaxed text-text-muted"
                  >
                    &ldquo;{quote}&rdquo;
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Coach-authored rules for one section.
 *
 * These are stored apart from the distilled output and merged in on read, so
 * what the coach writes here survives every later TikTok rebuild and reaches
 * the same agents the distilled rules do.
 */
function ManualSectionEditor({
  addPoint,
  dirty,
  draftPoints,
  draftSummary,
  exercisePicker = false,
  newPoint,
  onSave,
  placeholder,
  removePoint,
  saveError,
  saving,
  setDraftSummary,
  setNewPoint,
}: {
  addPoint: () => void;
  dirty: boolean;
  draftPoints: string[];
  draftSummary: string;
  exercisePicker?: boolean;
  newPoint: string;
  onSave: () => void;
  placeholder: string;
  removePoint: (index: number) => void;
  saveError: string | null;
  saving: boolean;
  setDraftSummary: (value: string) => void;
  setNewPoint: (value: string) => void;
}) {
  const atLimit = draftPoints.length >= 12;
  const inputPlaceholder = atLimit
    ? "12 rules max. Remove one to add another"
    : placeholder;
  const inputClassName =
    "w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-[14px] text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/50 disabled:opacity-60";

  return (
    <div className="mt-6 rounded-xl border border-border-soft bg-surface-muted/30 p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-text-muted">
          <PencilLine size={13} />
          Your own rules
        </p>
        {dirty ? (
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving ? <Loader2 className="animate-spin" size={13} /> : null}
            Save
          </button>
        ) : null}
      </div>

      <p className="mt-1 text-[12px] leading-relaxed text-text-muted">
        Written by you, kept through every rebuild, and used by your agents alongside anything
        learned from your content.
      </p>

      {draftPoints.length ? (
        <ul className="mt-3 space-y-2">
          {draftPoints.map((point, index) => (
            <li
              key={`${point}-${index}`}
              className="flex items-start gap-2 rounded-lg border border-border-soft bg-surface px-3 py-2"
            >
              <span className="flex-1 text-[14px] leading-snug text-text-primary">{point}</span>
              <button
                type="button"
                aria-label={`Remove rule: ${point}`}
                onClick={() => removePoint(index)}
                className="shrink-0 rounded p-0.5 text-text-muted transition hover:text-text-primary"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex gap-2">
        {exercisePicker ? (
          <ExerciseCombobox
            value={newPoint}
            disabled={atLimit}
            wrapperClassName="flex-1"
            placeholder={inputPlaceholder}
            className={inputClassName}
            onChangeText={setNewPoint}
            onSelectExercise={(ex) => setNewPoint(ex.name)}
            onSubmit={addPoint}
          />
        ) : (
          <input
            value={newPoint}
            disabled={atLimit}
            placeholder={inputPlaceholder}
            className={`flex-1 ${inputClassName}`}
            onChange={(e) => setNewPoint(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addPoint();
              }
            }}
          />
        )}
        <button
          type="button"
          onClick={addPoint}
          disabled={atLimit || !newPoint.trim()}
          aria-label="Add rule"
          className="shrink-0 rounded-lg border border-border-soft px-3 text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-40"
        >
          <Plus size={16} />
        </button>
      </div>

      <textarea
        value={draftSummary}
        onChange={(e) => setDraftSummary(e.target.value)}
        rows={2}
        maxLength={500}
        placeholder="Optional: a sentence in your own words that sums this area up (replaces the distilled summary)."
        className="mt-2 w-full resize-none rounded-lg border border-border-soft bg-surface px-3 py-2 text-[13px] leading-relaxed text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/50"
      />

      {saveError ? <p className="mt-2 text-[12px] text-red-400">{saveError}</p> : null}
    </div>
  );
}

function ActivePhase({
  entries,
  brain,
  stillBuilding = false,
  learningMore = false,
  onLearnMore,
  onSaveSection,
}: {
  entries: { key: SectionKey; section: CreatorBrainSection }[];
  brain: CreatorBrain;
  stillBuilding?: boolean;
  learningMore?: boolean;
  onLearnMore?: () => void;
  onSaveSection: (
    key: SectionKey,
    input: { summary: string; points: string[] },
  ) => Promise<void>;
}) {
  const sectionsDone = brain.source_stats?.sections_done ?? 0;
  const distilling = brain.source_stats?.stage === "distilling";
  const batchSize = brain.batch_size ?? 10;
  const defaultKey =
    entries.find((entry, index) => {
      if (distilling && index === sectionsDone) return true;
      return entry.section.points.length > 0;
    })?.key ?? entries[0]?.key ?? SECTION_ORDER[0];
  const [activeKey, setActiveKey] = useState<SectionKey>(defaultKey);
  const prevSectionsDone = useRef(sectionsDone);

  useEffect(() => {
    if (sectionsDone > prevSectionsDone.current && distilling) {
      const nextKey = SECTION_ORDER[Math.min(sectionsDone, SECTION_ORDER.length - 1)];
      setActiveKey(nextKey);
    }
    prevSectionsDone.current = sectionsDone;
  }, [distilling, sectionsDone]);

  // Resolve the whole entry, not just the section: SectionDetail saves against
  // its key, so a fallback must carry the key it actually rendered.
  const activeEntry = entries.find((entry) => entry.key === activeKey) ?? entries[0];

  const filledCount = distilling
    ? sectionsDone
    : entries.filter((entry) => entry.section.points.length > 0).length;
  const totalIngested =
    brain.ingestion?.total_ingested ?? brain.source_stats?.total_ingested ?? 0;
  const lastSynced = brain.last_synced_at || brain.generated_at;
  const canLearnMore = Boolean(brain.can_learn_more ?? true) && !stillBuilding && !learningMore;

  return (
    <div className="space-y-4">
      {stillBuilding ? <SyncProgressCard brain={brain} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-soft bg-surface px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-primary">I&apos;m live</p>
          {brain.source_handle ? (
            <p className="break-all text-[15px] font-semibold text-text-primary">
              @{brain.source_handle}
            </p>
          ) : null}
          <p className="text-[14px] font-semibold text-text-primary">
            {filledCount} of {entries.length} areas populated
            {lastSynced
              ? ` · Updated ${new Date(lastSynced).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}`
              : ""}
          </p>
          <p className="text-[12px] text-text-muted">
            {totalIngested ? `${totalIngested} posts ingested` : "Ready for your next batch"}
            {brain.source_stats?.transcribed ? ` · ${brain.source_stats.transcribed} transcripts` : ""}
          </p>
          <p className="text-[12px] text-text-secondary">
            I only learn when you ask. Each pass digests up to {batchSize} more videos.
          </p>
        </div>
        {onLearnMore ? (
          <button
            type="button"
            onClick={onLearnMore}
            disabled={!canLearnMore}
            className="creator-brain-cta inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition duration-200 hover:-translate-y-px hover:shadow-[0_12px_28px_-12px_rgba(255,90,20,0.75)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
          >
            {stillBuilding || learningMore ? (
              <Loader2 className="animate-spin" size={15} />
            ) : (
              <Sparkles size={15} />
            )}
            {stillBuilding || learningMore ? "Learning…" : `Learn ${batchSize} more`}
          </button>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="flex min-h-[min(68vh,640px)] flex-col lg:flex-row">
          <nav className="border-b border-border-soft lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
            <div className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible">
              {entries.map(({ key, section }, index) => {
                const meta = SECTION_META[key];
                const Icon = meta.icon;
                const selected = key === activeKey;
                const hasContent = section.points.length > 0;
                const isLearning = distilling && index === sectionsDone;
                const isPending = distilling && index > sectionsDone && !hasContent;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveKey(key)}
                    className={`flex min-w-[148px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition lg:min-w-0 lg:w-full ${
                      selected
                        ? "bg-primary/10 text-text-primary ring-1 ring-inset ring-primary/25"
                        : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                    }`}
                  >
                    <Icon size={15} className={selected ? "text-primary" : "text-text-muted"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold">{meta.label}</span>
                      <span className="block text-[11px] text-text-muted">
                        {isLearning
                          ? "Learning now…"
                          : hasContent
                            ? `${section.points.length} rules`
                            : isPending
                              ? "Queued"
                              : "Needs content"}
                      </span>
                    </span>
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        isLearning
                          ? "animate-pulse bg-primary"
                          : section.confidence === "high"
                            ? "bg-emerald-400"
                            : section.confidence === "medium"
                              ? "bg-amber-400"
                              : "bg-border-soft"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </nav>

          {activeEntry ? (
            <SectionDetail
              key={activeEntry.key}
              onSave={onSaveSection}
              section={activeEntry.section}
              sectionKey={activeEntry.key}
            />
          ) : null}
        </div>
      </div>

      <p className="text-[13px] leading-relaxed text-text-secondary">
        <span className="font-semibold text-text-primary">How I use this:</span> program AI,
        nutrition drafts, and reply suggestions read these rules — so FitFo coaches the way you
        actually coach.
      </p>
    </div>
  );
}

type CreatorBrainTab = "brain" | "voice";

export function CreatorBrainPanel() {
  const [state, setState] = useState<CreatorBrainState | null>(null);
  const [loading, setLoading] = useState(true);
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<CreatorBrainTab>("brain");
  const pollTimer = useRef<number | null>(null);

  const brain = state?.brain ?? null;
  const syncing = brainIsSyncing(brain);
  const running = brain?.status === "running";

  const load = useCallback(async () => {
    try {
      const next = await getCreatorBrain();
      setState(next);
      setError(null);
      return next;
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't load Brain.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (handleTouched || !state) return;
    const suggested = state.brain?.source_handle || state.default_handle || "";
    if (suggested) setHandle(suggested);
  }, [handleTouched, state]);

  useEffect(() => {
    if (!syncing) return;
    pollTimer.current = window.setInterval(() => void load(), POLL_MS);
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
    };
  }, [load, syncing]);

  const startBuild = async () => {
    if (starting || running) return;
    setStarting(true);
    setError(null);
    try {
      const next = await buildCreatorBrain(handle || brain?.source_handle || undefined);
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't start the build.");
    } finally {
      setStarting(false);
    }
  };

  // Authoring mode: lets a coach write their philosophy without ever connecting
  // TikTok. Stays on by itself once they've saved something.
  const [manualRequested, setManualRequested] = useState(false);
  const manualMode = manualRequested || Boolean(brain?.has_manual_sections);

  const saveSection = useCallback(
    async (key: SectionKey, input: { summary: string; points: string[] }) => {
      const next = await saveCreatorBrainSection(key, input);
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    },
    [],
  );

  const entries = useMemo(() => {
    const sections = brain?.sections ?? null;
    if (!sections) {
      // Nothing distilled yet — offer every section as a blank canvas so the
      // coach can write their own rules first.
      return manualMode
        ? SECTION_ORDER.map((key) => ({ key, section: emptySection(key) }))
        : [];
    }
    return SECTION_ORDER.map((key) => {
      const section = sections[key];
      if (!section) return null;
      return { key, section };
    }).filter(Boolean) as { key: SectionKey; section: CreatorBrainSection }[];
  }, [brain?.sections, manualMode]);

  const showPartialBrain = syncing && hasSectionContent(brain);
  const authoring = manualMode && !syncing && entries.length > 0;
  const flowPhase: FlowPhase = syncing
    ? "building"
    : brainIsLive(brain) || authoring
      ? "active"
      : "setup";
  const showBrainContent = brainIsLive(brain) || showPartialBrain || authoring;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[14px] text-text-muted">
        <Loader2 className="animate-spin" size={16} />
        Loading Brain…
      </div>
    );
  }

  if (state && !state.enabled) {
    return (
      <p className="py-16 text-center text-[14px] text-text-muted">
        Creator Brain isn&apos;t available on this account yet.
      </p>
    );
  }

  const brainTitle =
    flowPhase === "active"
      ? "Your coaching brain"
      : flowPhase === "building"
        ? "Learning how you coach"
        : "Meet your coaching agent";

  return (
    <div className="w-full space-y-6 px-1 py-2 sm:px-2 sm:py-3">
      <CreatorBrainMotionStyles />
      <header className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
          Creator Brain
        </p>
        <h1
          className="text-[22px] font-bold tracking-[-0.03em] text-text-primary sm:text-[26px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {tab === "voice" ? "Voice messages" : brainTitle}
        </h1>
        <div
          className="flex items-center gap-1 border-b"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
          role="tablist"
          aria-label="Creator Brain sections"
        >
          {(
            [
              { key: "brain" as const, label: "Brain", icon: Brain },
              { key: "voice" as const, label: "Voice", icon: Mic },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className="relative flex items-center gap-1.5 px-3.5 pb-2.5 pt-1 text-[13.5px] font-semibold transition"
                style={{ color: active ? "#f5f5f4" : "#71717a" }}
              >
                <Icon size={15} />
                {label}
                {active ? (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary" />
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      {tab === "brain" ? (
        <div
          className={
            flowPhase === "setup" || flowPhase === "building"
              ? "mx-auto w-full max-w-2xl space-y-8"
              : "w-full space-y-8"
          }
        >
          {flowPhase === "setup" ? (
            <SetupPhase
              brain={brain}
              error={error}
              handle={handle}
              onBuild={() => void startBuild()}
              onWriteManually={() => setManualRequested(true)}
              running={running}
              setHandle={setHandle}
              setHandleTouched={setHandleTouched}
              starting={starting}
            />
          ) : null}

          {syncing && !showPartialBrain ? <BuildingPhase brain={brain} /> : null}

          {showBrainContent ? (
            <ActivePhase
              brain={brain ?? { status: "idle" }}
              entries={entries}
              learningMore={starting}
              onLearnMore={() => void startBuild()}
              onSaveSection={saveSection}
              stillBuilding={syncing}
            />
          ) : null}
        </div>
      ) : (
        <section className="w-full space-y-5 rounded-2xl border border-border-soft bg-surface px-5 py-6 sm:px-8 sm:py-7">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Mic size={18} />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-[16px] font-bold tracking-tight text-text-primary">
                Clone your voice
              </h2>
              <p className="max-w-2xl text-[13px] leading-snug text-text-muted">
                Record a short sample so typed chat replies can send as audio in your tone.
              </p>
            </div>
          </div>
          <CoachVoiceSetupCard />
        </section>
      )}
    </div>
  );
}
