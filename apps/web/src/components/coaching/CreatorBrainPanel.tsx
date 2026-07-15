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
  Salad,
  Sparkles,
  TrendingUp,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import {
  CoachingApiError,
  buildCreatorBrain,
  getCreatorBrain,
  type CreatorBrain,
  type CreatorBrainSection,
  type CreatorBrainState,
} from "@/lib/coachingApi";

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
  { label: string; icon: LucideIcon; blurb: string }
> = {
  programming_philosophy: {
    label: "Programming",
    icon: Dumbbell,
    blurb: "Splits, volume, and how you structure training",
  },
  exercise_preferences: {
    label: "Exercises",
    icon: TrendingUp,
    blurb: "Movements you favor, cues, and equipment leanings",
  },
  progression_rules: {
    label: "Progression",
    icon: Sparkles,
    blurb: "How you advance load, reps, and difficulty",
  },
  nutrition_philosophy: {
    label: "Nutrition",
    icon: Salad,
    blurb: "Calories, protein, flexibility, and diet approach",
  },
  communication_tone: {
    label: "Tone",
    icon: MessageCircle,
    blurb: "How you talk to clients — energy and phrasing",
  },
  injury_modifications: {
    label: "Injuries",
    icon: HeartPulse,
    blurb: "Adjustments around pain and limitations",
  },
  beginner_vs_advanced: {
    label: "Experience",
    icon: UserRound,
    blurb: "How advice changes by client level",
  },
  never_recommends: {
    label: "Never recommend",
    icon: Ban,
    blurb: "Things you warn against or refuse to program",
  },
};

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
  return Boolean(brain.sync_enabled && status === "active" && brain.sections);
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

function FlowSteps({ phase }: { phase: FlowPhase }) {
  const steps = [
    { key: "connect", label: "Connect" },
    { key: "learn", label: "Learn" },
    { key: "live", label: "Live" },
  ] as const;
  const activeIndex = phase === "setup" ? 0 : phase === "building" ? 1 : 2;

  return (
    <ol className="flex items-center gap-1.5 text-[12px]">
      {steps.map((step, index) => {
        const done = index < activeIndex;
        const active = index === activeIndex;
        return (
          <li key={step.key} className="flex items-center gap-1.5">
            <span
              className={`${
                active
                  ? "font-semibold text-primary"
                  : done
                    ? "text-text-secondary"
                    : "text-text-muted"
              }`}
            >
              {step.label}
            </span>
            {index < steps.length - 1 ? (
              <span className="text-text-muted/50" aria-hidden>
                ·
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function AgentOrb({ busy = false }: { busy?: boolean }) {
  return (
    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
      <span
        aria-hidden
        className={`absolute inset-0 rounded-full bg-primary/25 blur-md ${
          busy ? "animate-pulse" : ""
        }`}
      />
      <span
        aria-hidden
        className="absolute inset-[3px] rounded-full border border-primary/30 bg-primary/10"
      />
      <Brain size={18} className="relative z-1 text-primary" />
    </div>
  );
}

function AgentMessage({
  children,
  delayMs = 0,
}: {
  children: ReactNode;
  delayMs?: number;
}) {
  return (
    <div
      className="creator-brain-msg flex gap-3"
      style={{ animationDelay: `${delayMs}ms` }}
    >
      <AgentOrb />
      <div className="min-w-0 flex-1 pt-1.5 text-[15px] leading-relaxed text-text-secondary">
        {children}
      </div>
    </div>
  );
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
}: {
  handle: string;
  setHandle: (value: string) => void;
  setHandleTouched: (value: boolean) => void;
  starting: boolean;
  running: boolean;
  brain: CreatorBrain | null;
  error: string | null;
  onBuild: () => void;
}) {
  const failed = brain?.status === "failed";
  const canSubmit = Boolean(handle.trim()) && !running && !starting;

  return (
    <div className="relative mx-auto max-w-xl overflow-hidden">
      <style>{`
        @keyframes creator-brain-fade-up {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes creator-brain-breathe {
          0%, 100% { opacity: 0.35; transform: scale(1); }
          50% { opacity: 0.55; transform: scale(1.06); }
        }
        @keyframes creator-brain-chip {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .creator-brain-msg {
          animation: creator-brain-fade-up 0.55s ease-out both;
        }
        .creator-brain-chip {
          animation: creator-brain-chip 0.45s ease-out both;
        }
        .creator-brain-glow {
          animation: creator-brain-breathe 5.5s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .creator-brain-msg,
          .creator-brain-chip,
          .creator-brain-glow {
            animation: none !important;
          }
        }
      `}</style>

      <div
        aria-hidden
        className="creator-brain-glow pointer-events-none absolute -left-24 top-0 h-56 w-56 rounded-full bg-primary/20 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 top-28 h-44 w-44 rounded-full bg-orange-500/10 blur-3xl"
      />

      <div className="relative space-y-7">
        <AgentMessage delayMs={40}>
          <p className="text-[17px] font-semibold tracking-[-0.02em] text-text-primary">
            I&apos;m your Creator Brain.
          </p>
          <p className="mt-1.5">
            Drop your TikTok once — I&apos;ll watch how you coach, distill your rules, and keep
            learning as you post.
          </p>
        </AgentMessage>

        <AgentMessage delayMs={180}>
          <p>I&apos;ll pull these from your content:</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {SECTION_ORDER.map((key, index) => {
              const meta = SECTION_META[key];
              const Icon = meta.icon;
              return (
                <span
                  key={key}
                  className="creator-brain-chip inline-flex items-center gap-1.5 rounded-full border border-border-soft/80 bg-surface/70 px-2.5 py-1 text-[12px] text-text-secondary backdrop-blur-sm"
                  style={{ animationDelay: `${260 + index * 45}ms` }}
                  title={meta.blurb}
                >
                  <Icon size={12} className="text-primary" />
                  {meta.label}
                </span>
              );
            })}
          </div>
        </AgentMessage>

        <AgentMessage delayMs={320}>
          <p className="font-medium text-text-primary">What&apos;s your TikTok?</p>
          <form
            className="mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) onBuild();
            }}
          >
            <div className="flex items-center gap-2 rounded-2xl border border-border-soft bg-surface/80 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-sm focus-within:border-primary/45">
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
                  className="w-full bg-transparent px-1.5 py-2.5 text-[15px] text-text-primary outline-none placeholder:text-text-muted/60 disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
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
        </AgentMessage>
      </div>
    </div>
  );
}

function SyncProgressCard({ brain }: { brain: CreatorBrain | null }) {
  const steps = buildSteps(brain);
  const snippets = brain?.source_stats?.recent_snippets ?? [];
  const captions = brain?.source_stats?.captions ?? 0;
  const scraped = brain?.source_stats?.scraped_samples ?? [];

  return (
    <div className="space-y-4 rounded-2xl border border-primary/20 bg-primary/4 px-4 py-4">
      <div className="flex items-start gap-3">
        <AgentOrb busy />
        <div className="min-w-0 flex-1 pt-1">
          <p className="text-[15px] font-semibold text-text-primary">{stageLabel(brain)}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Working through your posts in batches — newer ones keep landing in the background.
          </p>
        </div>
      </div>

      <ol className="space-y-2">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-3 px-1 py-1">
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
          <ul className="mt-2 max-h-40 space-y-2 overflow-y-auto">
            {scraped.map((caption, index) => (
              <li
                key={`${index}-${caption.slice(0, 24)}`}
                className="text-[13px] leading-relaxed text-text-secondary"
              >
                <span className="text-text-muted">“</span>
                <span className="line-clamp-2">{caption}</span>
                <span className="text-text-muted">”</span>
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
              {snippets.slice(-2).map((snippet) => (
                <p key={snippet} className="text-[13px] italic leading-relaxed text-text-secondary">
                  &ldquo;{snippet}&rdquo;
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function BuildingPhase({ brain }: { brain: CreatorBrain | null }) {
  return (
    <div className="relative mx-auto max-w-xl space-y-6 overflow-hidden py-2">
      <div
        aria-hidden
        className="pointer-events-none absolute -left-20 top-0 h-48 w-48 rounded-full bg-primary/15 blur-3xl"
      />
      <AgentMessage>
        <p className="text-[17px] font-semibold tracking-[-0.02em] text-text-primary">
          On it{brain?.source_handle ? ` — @${brain.source_handle}` : ""}.
        </p>
        <p className="mt-1.5">
          I&apos;m reading your posts now. You can leave — I&apos;ll keep learning in the
          background.
        </p>
      </AgentMessage>
      <SyncProgressCard brain={brain} />
    </div>
  );
}

function SectionDetail({ section }: { section: CreatorBrainSection }) {
  const [showEvidence, setShowEvidence] = useState(false);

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
        <ConfidenceBadge level={section.confidence} />
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {section.points.length ? (
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              Rules we extracted
            </p>
            <ol className="mt-3 space-y-3">
              {section.points.map((point, index) => (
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
          <p className="rounded-xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-8 text-center text-[13px] text-text-muted">
            Not enough source material for this area yet. Post more TikTok content and FitFo will pick it up automatically.
          </p>
        )}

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

function ActivePhase({
  entries,
  brain,
  stillBuilding = false,
}: {
  entries: { key: SectionKey; section: CreatorBrainSection }[];
  brain: CreatorBrain;
  stillBuilding?: boolean;
}) {
  const sectionsDone = brain.source_stats?.sections_done ?? 0;
  const distilling = brain.source_stats?.stage === "distilling";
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

  const active = entries.find((entry) => entry.key === activeKey)?.section ?? entries[0]?.section;

  const filledCount = distilling
    ? sectionsDone
    : entries.filter((entry) => entry.section.points.length > 0).length;
  const totalIngested =
    brain.ingestion?.total_ingested ?? brain.source_stats?.total_ingested ?? 0;
  const lastSynced = brain.last_synced_at || brain.generated_at;

  return (
    <div className="space-y-4">
      {stillBuilding ? <SyncProgressCard brain={brain} /> : null}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border-soft bg-surface px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-primary">I&apos;m live</p>
          {brain.source_handle ? (
            <p className="mt-1 break-all text-[15px] font-semibold text-text-primary">
              @{brain.source_handle}
            </p>
          ) : null}
          <p className="mt-1 text-[14px] font-semibold text-text-primary">
            {filledCount} of {entries.length} areas populated
            {lastSynced
              ? ` · Updated ${new Date(lastSynced).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}`
              : ""}
          </p>
          <p className="text-[12px] text-text-muted">
            {totalIngested ? `${totalIngested} posts ingested` : "Syncing your content"}
            {brain.source_stats?.transcribed ? ` · ${brain.source_stats.transcribed} transcripts` : ""}
          </p>
          <p className="mt-1 text-[12px] text-text-secondary">
            I pick up new TikToks automatically and refine these rules over time.
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="flex min-h-[min(68vh,640px)] flex-col lg:flex-row">
          <nav className="border-b border-border-soft lg:w-56 lg:shrink-0 lg:border-b-0 lg:border-r">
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

          {active ? <SectionDetail key={activeKey} section={active} /> : null}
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

export function CreatorBrainPanel() {
  const [state, setState] = useState<CreatorBrainState | null>(null);
  const [loading, setLoading] = useState(true);
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      const next = await buildCreatorBrain(handle);
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't start the build.");
    } finally {
      setStarting(false);
    }
  };

  const entries = useMemo(() => {
    const sections = brain?.sections ?? null;
    if (!sections) return [];
    return SECTION_ORDER.map((key) => {
      const section = sections[key];
      if (!section) return null;
      return { key, section };
    }).filter(Boolean) as { key: SectionKey; section: CreatorBrainSection }[];
  }, [brain?.sections]);

  const showPartialBrain = syncing && hasSectionContent(brain);
  const flowPhase: FlowPhase = syncing
    ? "building"
    : brainIsLive(brain)
      ? "active"
      : "setup";
  const showBrainContent = brainIsLive(brain) || showPartialBrain;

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

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
          Creator Brain
        </p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1
            className="text-[22px] font-bold tracking-[-0.03em] text-text-primary sm:text-[26px]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {flowPhase === "active"
              ? "Your coaching brain"
              : flowPhase === "building"
                ? "Learning how you coach"
                : "Meet your coaching agent"}
          </h1>
          <FlowSteps phase={flowPhase} />
        </div>
      </header>

      {flowPhase === "setup" ? (
        <SetupPhase
          brain={brain}
          error={error}
          handle={handle}
          onBuild={() => void startBuild()}
          running={running}
          setHandle={setHandle}
          setHandleTouched={setHandleTouched}
          starting={starting}
        />
      ) : null}

      {syncing && !showPartialBrain ? <BuildingPhase brain={brain} /> : null}

      {showBrainContent && brain ? (
        <ActivePhase brain={brain} entries={entries} stillBuilding={syncing} />
      ) : null}
    </div>
  );
}
