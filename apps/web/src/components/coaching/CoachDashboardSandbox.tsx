"use client";

/**
 * Sandboxed 1:1 replica of the FitFo coach dashboard, shown to prospective
 * coaches at /coaching/applications/sandbox.
 *
 * Fidelity strategy:
 * - The REAL dashboard chrome and roster surfaces are reused directly
 *   (CoachDashboardShell, sidebar/topbar, TodayPanel, ClientsPanel,
 *   ClientDrawer) — they are pure, props-driven components, so feeding them
 *   `sandboxData` gives the exact production look, health chips, and
 *   attention queue with zero network access.
 * - Surfaces whose production versions fetch internally (inbox, plans,
 *   check-ins, calls, growth, brain, materials, profile, landing) are
 *   replicated here as self-contained panels that mirror the real layouts
 *   and flows — including building a workout plan and "sending" it to a fake
 *   client, reviewing check-ins, and a launch-day revenue-text simulator.
 *
 * Guarantees:
 * - No fetch/XHR/websocket calls anywhere in this tree.
 * - All data comes from ./sandboxData; per-interaction ids use a ref counter
 *   (never Date.now()/Math.random() during render) so SSR markup matches the
 *   first client render.
 * - The page is visually fenced: a fixed amber frame plus persistent
 *   banners state that this is a sandbox and nothing is live.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CalendarClock,
  Check,
  ChevronRight,
  Copy,
  Download,
  MessageSquareText,
  PencilLine,
  Plus,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Video,
} from "lucide-react";

import { CoachDashboardShell } from "./dashboard/CoachDashboardShell";
import { buildNavSections } from "./dashboard/navConfig";
import type { DashboardView } from "./dashboard/viewKeys";
import { TodayPanel } from "./dashboard/TodayPanel";
import { ClientsPanel } from "./dashboard/ClientsPanel";
import { ClientDrawer } from "./dashboard/ClientDrawer";
import { clientHealth } from "./dashboard/health";
import { waitingOnYou } from "./dashboard/inboxStatus";
import type { AttentionItem } from "./dashboard/attention";
import type { CohortClient } from "@/lib/coachingApi";
import {
  deriveLandingPriceLabel,
  deriveSandboxEconomicsFromDraft,
  deriveSandboxPersonaFromDraft,
  loadCoachApplicationDraft,
  WIZARD_STEPS,
} from "@/lib/coachApplicationDraft";

import {
  AUTO_REPLIES,
  buildRevenueHistory,
  buildRevenueTexts,
  buildSandboxOverview,
  buildSandboxPayouts,
  ILLUSTRATIVE_PLATFORM_FEE_PCT,
  MESSAGE_THREADS,
  REVENUE_SIMULATOR_LIMITS,
  SANDBOX_ASSIGNED_PLANS,
  SANDBOX_BRAIN_QA,
  SANDBOX_CHECKINS,
  SANDBOX_EXERCISES,
  SANDBOX_FUNNEL,
  SANDBOX_LANDING,
  SANDBOX_MATERIALS,
  SANDBOX_NOTIFICATIONS,
  SANDBOX_OVERVIEW,
  SANDBOX_ROSTER,
  SANDBOX_TEMPLATES,
  type RevenuePoint,
  type SandboxAssignedPlan,
  type SandboxChatMessage,
  type SandboxCheckIn,
  type SandboxPlanDay,
  type SandboxThread,
} from "./sandboxData";

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const moneyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function formatMoney(cents: number): string {
  if (!Number.isFinite(cents)) return moneyFormatter.format(0);
  return moneyFormatter.format(cents / 100);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function cloneDays(days: readonly SandboxPlanDay[]): SandboxPlanDay[] {
  return days.map((day) => ({
    label: day.label,
    exercises: day.exercises.map((ex) => ({ ...ex })),
  }));
}

/** Card shell that matches the dashboard skin (shell provides the CSS vars). */
function PanelCard({
  title,
  hint,
  actions,
  children,
  className = "",
}: {
  title?: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-border-soft bg-surface ${className}`}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3 sm:px-5">
          <div>
            <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
            {hint ? <p className="mt-0.5 text-xs text-text-muted">{hint}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function DemoChip({ label = "Simulated" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-amber-300">
      <AlertTriangle size={10} aria-hidden />
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Revenue chart (shared by Growth)                                    */
/* ------------------------------------------------------------------ */

function RevenueChart({ data }: { data: RevenuePoint[] }) {
  const width = 640;
  const height = 220;
  const paddingX = 28;
  const paddingY = 28;

  const points = useMemo(() => {
    if (data.length === 0) return [];
    const max = Math.max(...data.map((d) => d.revenueCents));
    const usableWidth = width - paddingX * 2;
    const usableHeight = height - paddingY * 2;
    const stepX = data.length > 1 ? usableWidth / (data.length - 1) : 0;
    const span = max || 1;
    return data.map((d, i) => ({
      x: paddingX + i * stepX,
      y: height - paddingY - (d.revenueCents / span) * usableHeight,
      point: d,
    }));
  }, [data]);

  if (points.length === 0) return null;

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const lastPoint = points[points.length - 1]!;
  const firstPoint = points[0]!;
  const areaPath = `${linePath} L${lastPoint.x.toFixed(1)},${height - paddingY} L${firstPoint.x.toFixed(1)},${height - paddingY} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full"
      role="img"
      aria-label={`Illustrative monthly recurring revenue trend from ${firstPoint.point.month} to ${lastPoint.point.month}`}
    >
      <defs>
        <linearGradient id="sandbox-revenue-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--accent)", stopOpacity: 0.35 }} />
          <stop offset="100%" style={{ stopColor: "var(--accent)", stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((f) => {
        const y = height - paddingY - (height - paddingY * 2) * f;
        return (
          <line
            key={f}
            x1={paddingX}
            x2={width - paddingX}
            y1={y}
            y2={y}
            style={{ stroke: "var(--border-soft)" }}
            strokeWidth={1}
          />
        );
      })}
      <path d={areaPath} fill="url(#sandbox-revenue-fill)" stroke="none" />
      <path
        d={linePath}
        fill="none"
        style={{ stroke: "var(--accent)" }}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((p) => (
        <circle key={p.point.month} cx={p.x} cy={p.y} r={3.5} style={{ fill: "var(--accent)" }} />
      ))}
      {points.map((p) => (
        <text
          key={`label-${p.point.month}`}
          x={p.x}
          y={height - 6}
          textAnchor="middle"
          fontSize={10}
          style={{ fill: "var(--text-muted)" }}
        >
          {p.point.month}
        </text>
      ))}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

type PlanFlowStep = "list" | "build" | "review";

export function CoachDashboardSandbox() {
  const searchParams = useSearchParams();
  const returnToApplication = searchParams.get("return") === "application";
  const [view, setView] = useState<DashboardView>("today");
  const [drawerClient, setDrawerClient] = useState<CohortClient | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [clientSearch, setClientSearch] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  /* Inbox state */
  const [messagesByThread, setMessagesByThread] = useState<Record<string, SandboxChatMessage[]>>(
    () => {
      const initial: Record<string, SandboxChatMessage[]> = {};
      for (const thread of MESSAGE_THREADS) initial[thread.id] = thread.messages;
      return initial;
    },
  );
  const [readThreads, setReadThreads] = useState<Set<string>>(() => new Set());
  const [activeThreadId, setActiveThreadId] = useState<string>(MESSAGE_THREADS[0]?.id ?? "");
  const [draft, setDraft] = useState("");
  const [typingThreadId, setTypingThreadId] = useState<string | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);

  /* Plans state */
  const applicationDraft = useMemo(() => loadCoachApplicationDraft(), []);
  const coachPersona = useMemo(
    () => deriveSandboxPersonaFromDraft(applicationDraft),
    [applicationDraft],
  );
  // One economics object drives every revenue surface — Today card, growth
  // panel, revenue texts, payouts, simulator — so they can never disagree.
  const economics = useMemo(
    () => deriveSandboxEconomicsFromDraft(applicationDraft),
    [applicationDraft],
  );
  const simulatorSeed = economics.seed;
  const sandboxOverview = useMemo(() => buildSandboxOverview(economics), [economics]);
  const revenueHistory = useMemo(() => buildRevenueHistory(economics), [economics]);
  const sandboxPayouts = useMemo(() => buildSandboxPayouts(economics), [economics]);
  const allRevenueTexts = useMemo(() => buildRevenueTexts(economics), [economics]);
  const landingPriceLabel = useMemo(
    () => deriveLandingPriceLabel(applicationDraft, simulatorSeed.tier1PriceDollars),
    [applicationDraft, simulatorSeed.tier1PriceDollars],
  );

  const [assignedPlans, setAssignedPlans] = useState<SandboxAssignedPlan[]>(SANDBOX_ASSIGNED_PLANS);
  const [planStep, setPlanStep] = useState<PlanFlowStep>("list");
  const [planClientId, setPlanClientId] = useState<string>("sb-sofia");
  const [planTitle, setPlanTitle] = useState<string>(SANDBOX_TEMPLATES[0]!.title);
  const [planDays, setPlanDays] = useState<SandboxPlanDay[]>(() =>
    cloneDays(SANDBOX_TEMPLATES[0]!.days),
  );

  /* Check-ins state */
  const [reviewedCheckIns, setReviewedCheckIns] = useState<Set<string>>(() => new Set());
  const [openCheckInId, setOpenCheckInId] = useState<string | null>(SANDBOX_CHECKINS[0]?.id ?? null);
  const [checkInReply, setCheckInReply] = useState("");

  /* Revenue-texts simulator state */
  const [revenueTexts, setRevenueTexts] = useState(() => allRevenueTexts.slice(0, 2));
  const [autoLaunch, setAutoLaunch] = useState(false);

  /* Brain state */
  const [brainActive, setBrainActive] = useState<number | null>(null);
  const [brainThinking, setBrainThinking] = useState(false);

  /* Landing editor state */
  const [landingHeadline, setLandingHeadline] = useState<string>(SANDBOX_LANDING.headline);
  const [landingSubhead, setLandingSubhead] = useState<string>(
    () =>
      applicationDraft?.unique_value?.trim().slice(0, 160) ||
      SANDBOX_LANDING.subhead,
  );

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const autoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replyIndexRef = useRef(0);
  const idCounterRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
      if (autoTimerRef.current) clearInterval(autoTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messagesByThread, activeThreadId, typingThreadId]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const unreadThreadCount = useMemo(
    () => MESSAGE_THREADS.filter((t) => t.unread && !readThreads.has(t.id)).length,
    [readThreads],
  );

  const clientsAtRisk = useMemo(
    () => SANDBOX_ROSTER.filter((c) => clientHealth(c).key === "at_risk").length,
    [],
  );

  const pendingPlanReviews = useMemo(
    () => assignedPlans.filter((p) => p.status === "pending_review").length,
    [assignedPlans],
  );

  const sections = useMemo(
    () =>
      buildNavSections({
        unreadMessages: unreadThreadCount,
        clientsAtRisk,
        plansNeedingReview: pendingPlanReviews,
        missingDailyLogs: SANDBOX_OVERVIEW.stats.missing_checkins_today,
        brainEnabled: true,
      }),
    [unreadThreadCount, clientsAtRisk, pendingPlanReviews],
  );

  const navigate = useCallback((next: DashboardView) => {
    setView(next);
    setProfileMenuOpen(false);
    setNotificationsOpen(false);
  }, []);

  const openThreadForClient = useCallback(
    (clientId: string | null) => {
      const thread = MESSAGE_THREADS.find((t) => t.clientId === clientId) ?? MESSAGE_THREADS[0];
      if (thread) {
        setActiveThreadId(thread.id);
        setReadThreads((prev) => new Set(prev).add(thread.id));
        setMobileThreadOpen(true);
      }
      navigate("inbox");
    },
    [navigate],
  );

  const handlePrimaryAction = useCallback(
    (client: CohortClient) => {
      if (waitingOnYou(client)) {
        openThreadForClient(client.id);
        return;
      }
      setDrawerClient(client);
    },
    [openThreadForClient],
  );

  const handleAttentionAction = useCallback(
    (item: AttentionItem) => {
      switch (item.actionKind) {
        case "reply_message":
          openThreadForClient(item.clientId ?? null);
          return;
        case "review_plan":
          navigate("plans");
          return;
        case "review_checkin":
          navigate("checkins");
          return;
        case "resolve_billing":
          showToast("Demo — billing recovery tools run here in the live dashboard.");
          return;
        default: {
          const client = SANDBOX_ROSTER.find((c) => c.id === item.clientId) ?? null;
          if (client) setDrawerClient(client);
          else showToast("Demo — this opens the client's profile in the live dashboard.");
        }
      }
    },
    [navigate, openThreadForClient, showToast],
  );

  /* ---------------- Inbox handlers ---------------- */

  const activeThread: SandboxThread | null = useMemo(
    () => MESSAGE_THREADS.find((t) => t.id === activeThreadId) ?? MESSAGE_THREADS[0] ?? null,
    [activeThreadId],
  );
  const activeMessages = activeThread ? (messagesByThread[activeThread.id] ?? []) : [];
  const activeRosterClient = useMemo(
    () => SANDBOX_ROSTER.find((c) => c.id === activeThread?.clientId) ?? null,
    [activeThread],
  );
  const activeClientPlan = useMemo(
    () => assignedPlans.find((p) => p.clientId === activeThread?.clientId) ?? null,
    [assignedPlans, activeThread],
  );

  const appendMessage = useCallback((threadId: string, message: SandboxChatMessage) => {
    setMessagesByThread((prev) => ({
      ...prev,
      [threadId]: [...(prev[threadId] ?? []), message],
    }));
  }, []);

  const queueClientReply = useCallback(
    (threadId: string, text?: string) => {
      const typingTimer = setTimeout(() => {
        setTypingThreadId(threadId);
        const replyTimer = setTimeout(() => {
          setTypingThreadId(null);
          const replyText =
            text ?? AUTO_REPLIES[replyIndexRef.current % AUTO_REPLIES.length] ?? AUTO_REPLIES[0]!;
          if (!text) replyIndexRef.current += 1;
          idCounterRef.current += 1;
          appendMessage(threadId, {
            id: `auto-${threadId}-${idCounterRef.current}`,
            from: "client",
            text: replyText,
            timeLabel: "Just now",
          });
        }, 1400);
        timersRef.current.push(replyTimer);
      }, 700);
      timersRef.current.push(typingTimer);
    },
    [appendMessage],
  );

  const sendMessage = useCallback(() => {
    const trimmed = draft.trim();
    const threadId = activeThread?.id;
    if (!trimmed || !threadId) return;

    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    setTypingThreadId(null);

    idCounterRef.current += 1;
    appendMessage(threadId, {
      id: `local-${threadId}-${idCounterRef.current}`,
      from: "coach",
      text: trimmed,
      timeLabel: "Just now",
    });
    setDraft("");
    queueClientReply(threadId);
  }, [draft, activeThread, appendMessage, queueClientReply]);

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  /* ---------------- Plans handlers ---------------- */

  const startBuild = useCallback((templateId: string) => {
    const template = SANDBOX_TEMPLATES.find((t) => t.id === templateId);
    if (template) {
      setPlanTitle(template.title);
      setPlanDays(cloneDays(template.days));
    } else {
      setPlanTitle("Custom block");
      setPlanDays([{ label: "Day 1", exercises: [] }]);
    }
    setPlanStep("build");
  }, []);

  const sendPlan = useCallback(() => {
    const client = SANDBOX_ROSTER.find((c) => c.id === planClientId);
    if (!client) return;
    const clientName = client.preferred_name || client.name || "Client";
    setAssignedPlans((prev) => [
      {
        clientId: client.id,
        clientName,
        planTitle,
        week: 1,
        status: "active",
        sentAgoLabel: "Just now",
      },
      ...prev.filter((p) => p.clientId !== client.id),
    ]);
    setPlanStep("list");
    showToast(`Plan sent to ${clientName} — it's live in their app (demo).`);

    // Mirror the delivery into the client's DM thread like production does.
    const thread = MESSAGE_THREADS.find((t) => t.clientId === client.id);
    if (thread) {
      idCounterRef.current += 1;
      appendMessage(thread.id, {
        id: `plan-${thread.id}-${idCounterRef.current}`,
        from: "coach",
        text: `📋 New plan sent: ${planTitle} — ${planDays.length} day${planDays.length === 1 ? "" : "s"}/week. It's live in your FitFo app now.`,
        timeLabel: "Just now",
      });
      queueClientReply(thread.id, "Just saw the new plan — pumped to start! 🔥");
    }
  }, [planClientId, planTitle, planDays, appendMessage, queueClientReply, showToast]);

  /* ---------------- Check-in handlers ---------------- */

  const sendCheckInReply = useCallback(
    (checkIn: SandboxCheckIn) => {
      const trimmed = checkInReply.trim();
      if (!trimmed) return;
      setReviewedCheckIns((prev) => new Set(prev).add(checkIn.id));
      setCheckInReply("");
      showToast(`Check-in review sent to ${checkIn.clientName} (demo).`);
      const thread = MESSAGE_THREADS.find((t) => t.clientId === checkIn.clientId);
      if (thread) {
        idCounterRef.current += 1;
        appendMessage(thread.id, {
          id: `checkin-${thread.id}-${idCounterRef.current}`,
          from: "coach",
          text: `✅ Check-in reviewed: ${trimmed}`,
          timeLabel: "Just now",
        });
      }
    },
    [checkInReply, appendMessage, showToast],
  );

  /* ---------------- Revenue texts ---------------- */

  const simulateSale = useCallback(() => {
    setRevenueTexts((prev) => {
      if (prev.length >= allRevenueTexts.length) return prev;
      return allRevenueTexts.slice(0, prev.length + 1);
    });
  }, []);

  useEffect(() => {
    if (!autoLaunch) {
      if (autoTimerRef.current) clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
      return;
    }
    autoTimerRef.current = setInterval(() => {
      setRevenueTexts((prev) => {
        if (prev.length >= allRevenueTexts.length) {
          if (autoTimerRef.current) clearInterval(autoTimerRef.current);
          autoTimerRef.current = null;
          setAutoLaunch(false);
          return prev;
        }
        return allRevenueTexts.slice(0, prev.length + 1);
      });
    }, 2000);
    return () => {
      if (autoTimerRef.current) clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
    };
  }, [autoLaunch]);

  /* ---------------- Brain ---------------- */

  const askBrain = useCallback((index: number) => {
    setBrainActive(index);
    setBrainThinking(true);
    const timer = setTimeout(() => setBrainThinking(false), 800);
    timersRef.current.push(timer);
  }, []);

  /* ---------------- Top bar nodes ---------------- */

  const notificationsNode = (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications (${SANDBOX_OVERVIEW.notifications_unread} unread, simulated)`}
        onClick={() => setNotificationsOpen((v) => !v)}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border-soft bg-surface text-text-secondary transition hover:text-text-primary"
      >
        <Bell size={16} />
        {(SANDBOX_OVERVIEW.notifications_unread ?? 0) > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-black">
            {SANDBOX_OVERVIEW.notifications_unread}
          </span>
        ) : null}
      </button>
      {notificationsOpen ? (
        <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-border-soft bg-surface shadow-2xl shadow-black/40">
          <div className="flex items-center justify-between border-b border-border-soft px-3.5 py-2.5">
            <p className="text-xs font-semibold text-text-primary">Notifications</p>
            <DemoChip />
          </div>
          {SANDBOX_NOTIFICATIONS.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setNotificationsOpen(false);
                if (n.kind === "message") openThreadForClient(n.client_id ?? null);
                else if (n.kind === "check_in") navigate("checkins");
                else navigate("today");
              }}
              className="block w-full border-b border-border-soft px-3.5 py-2.5 text-left transition last:border-b-0 hover:bg-surface-muted/60"
            >
              <span className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-text-primary">{n.title}</span>
                {!n.read_at ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" /> : null}
              </span>
              {n.body ? (
                <span className="mt-0.5 block truncate text-xs text-text-muted">{n.body}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const profileMenuNode = profileMenuOpen ? (
    <div className="absolute top-14 right-4 z-50 w-64 overflow-hidden rounded-xl border border-border-soft bg-surface shadow-2xl shadow-black/40">
      <div className="border-b border-border-soft px-4 py-3">
        <p className="text-sm font-semibold text-text-primary">{coachPersona.name}</p>
        <p className="text-xs text-text-muted">Demo coach — nothing here is real.</p>
      </div>
      <Link
        href={returnToApplication ? "/coaching/applications?sandbox=1&step=4" : "/coaching/applications?step=1"}
        className="block px-4 py-2.5 text-sm font-semibold text-amber-300 transition hover:bg-surface-muted/60"
      >
        {returnToApplication ? "Continue application →" : "Apply to coach on FitFo →"}
      </Link>
      <Link
        href={returnToApplication ? "/coaching/applications?sandbox=1&step=4" : "/coaching/applications"}
        className="block px-4 py-2.5 text-sm text-text-secondary transition hover:bg-surface-muted/60"
      >
        Exit the demo
      </Link>
    </div>
  ) : null;

  /* ---------------- Views ---------------- */

  const clientsSubTabs = (
    <div className="mb-4 flex gap-1 rounded-xl border border-border-soft bg-surface p-1">
      {(
        [
          { key: "clients", label: "Clients" },
          { key: "checkins", label: "Check-ins" },
          { key: "plans", label: "Plans" },
        ] as const
      ).map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => navigate(t.key)}
          className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
            view === t.key
              ? "bg-surface-muted text-text-primary"
              : "text-text-muted hover:text-text-secondary"
          }`}
        >
          {t.label}
          {t.key === "plans" && pendingPlanReviews > 0 ? (
            <span className="ml-1.5 rounded-full bg-amber-500/20 px-1.5 text-[11px] font-bold text-amber-300">
              {pendingPlanReviews}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );

  function renderView(): ReactNode {
    switch (view) {
      case "today":
        return (
          <TodayPanel
            overview={sandboxOverview}
            firstName={coachPersona.first_name}
            pendingPlanReviews={pendingPlanReviews}
            brainEnabled
            onClientPrimaryAction={handlePrimaryAction}
            onOpenDrawer={setDrawerClient}
            onAttentionAction={handleAttentionAction}
            onNavigate={navigate}
          />
        );

      case "clients":
        return (
          <div className="mx-auto w-full max-w-[1180px] px-4 py-4 md:px-6">
            {clientsSubTabs}
            <ClientsPanel
              clients={SANDBOX_ROSTER}
              totalClients={SANDBOX_ROSTER.length}
              onOpenProfile={setDrawerClient}
              onOpenDrawer={setDrawerClient}
              onPrimaryAction={handlePrimaryAction}
              search={clientSearch}
              onSearchChange={setClientSearch}
              onAddClient={() => showToast("Demo — inviting clients works in the live dashboard.")}
              onGenerateAccessCode={() =>
                showToast("Demo — access codes are generated in the live dashboard.")
              }
              onExportClients={() => showToast("Demo — exports download in the live dashboard.")}
            />
          </div>
        );

      case "checkins":
        return (
          <div className="mx-auto w-full max-w-[1180px] px-4 py-4 md:px-6">
            {clientsSubTabs}
            <div className="space-y-3">
              {SANDBOX_CHECKINS.map((checkIn) => {
                const reviewed = reviewedCheckIns.has(checkIn.id);
                const open = openCheckInId === checkIn.id;
                return (
                  <PanelCard key={checkIn.id} className="overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOpenCheckInId(open ? null : checkIn.id)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left sm:px-5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[13px] font-bold text-text-secondary">
                          {checkIn.clientName.slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-text-primary">
                            {checkIn.clientName}
                          </p>
                          <p className="text-xs text-text-muted">
                            Weekly check-in · {checkIn.submittedLabel} · {checkIn.photoCount} photo
                            {checkIn.photoCount === 1 ? "" : "s"}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {reviewed ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                            <Check size={11} /> Reviewed
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                            Needs review
                          </span>
                        )}
                        <ChevronRight
                          size={15}
                          className={`text-text-muted transition ${open ? "rotate-90" : ""}`}
                        />
                      </div>
                    </button>
                    {open ? (
                      <div className="border-t border-border-soft px-4 py-4 sm:px-5">
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="rounded-xl border border-border-soft bg-surface-muted/50 p-3">
                            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                              Weight change
                            </p>
                            <p
                              className={`mt-1 text-lg font-semibold ${
                                checkIn.weightChangeLbs <= 0 ? "text-emerald-300" : "text-amber-300"
                              }`}
                            >
                              {checkIn.weightChangeLbs > 0 ? "+" : ""}
                              {checkIn.weightChangeLbs.toFixed(1)} lb
                            </p>
                          </div>
                          <div className="rounded-xl border border-border-soft bg-surface-muted/50 p-3">
                            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                              Workouts
                            </p>
                            <p className="mt-1 text-lg font-semibold text-text-primary">
                              {checkIn.workoutsCompleted}/{checkIn.workoutsPlanned}
                            </p>
                          </div>
                          <div className="rounded-xl border border-border-soft bg-surface-muted/50 p-3">
                            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                              Energy
                            </p>
                            <p className="mt-1 text-lg font-semibold text-text-primary capitalize">
                              {checkIn.energy}
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/5 p-3">
                            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-emerald-300">
                              Win
                            </p>
                            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
                              {checkIn.win}
                            </p>
                          </div>
                          <div className="rounded-xl border border-amber-500/15 bg-amber-500/5 p-3">
                            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-amber-300">
                              Struggle
                            </p>
                            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
                              {checkIn.struggle}
                            </p>
                          </div>
                        </div>
                        {!reviewed ? (
                          <div className="mt-3 flex items-center gap-2">
                            <input
                              type="text"
                              value={checkInReply}
                              onChange={(e) => setCheckInReply(e.target.value)}
                              placeholder={`Reply to ${checkIn.clientName.split(" ")[0]}'s check-in…`}
                              className="h-9 w-full flex-1 rounded-lg border border-border-soft bg-surface-muted px-3 text-[13px] text-text-primary outline-none placeholder:text-text-muted focus:border-amber-400/60"
                            />
                            <button
                              type="button"
                              onClick={() => sendCheckInReply(checkIn)}
                              disabled={!checkInReply.trim()}
                              className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-[13px] font-bold text-black transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Send size={13} /> Send review
                            </button>
                          </div>
                        ) : (
                          <p className="mt-3 text-xs text-text-muted">
                            Review delivered to their FitFo app (simulated).
                          </p>
                        )}
                      </div>
                    ) : null}
                  </PanelCard>
                );
              })}
            </div>
          </div>
        );

      case "plans":
        return (
          <div className="mx-auto w-full max-w-[1180px] px-4 py-4 md:px-6">
            {clientsSubTabs}
            {planStep === "list" ? (
              <div className="space-y-4">
                <PanelCard
                  title="Start a new training block"
                  hint="Pick a template or build from scratch, then send it straight to a client's app."
                >
                  <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
                    {SANDBOX_TEMPLATES.map((template) => (
                      <button
                        key={template.id}
                        type="button"
                        onClick={() => startBuild(template.id)}
                        className="rounded-xl border border-border-soft bg-surface-muted/50 p-4 text-left transition hover:border-amber-400/40"
                      >
                        <p className="text-sm font-semibold text-text-primary">{template.title}</p>
                        <p className="mt-1 text-xs text-text-muted">
                          {template.focus} · {template.daysPerWeek} days/week
                        </p>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => startBuild("blank")}
                      className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border-soft p-4 text-sm font-semibold text-text-muted transition hover:border-amber-400/40 hover:text-text-secondary"
                    >
                      <Plus size={15} /> Build from scratch
                    </button>
                  </div>
                </PanelCard>

                <PanelCard title="Client plans" hint="Every client's current block and where it stands.">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-border-soft text-[11px] uppercase tracking-[0.06em] text-text-muted">
                          <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Client</th>
                          <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Plan</th>
                          <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Week</th>
                          <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Status</th>
                          <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Sent</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assignedPlans.map((plan) => (
                          <tr key={`${plan.clientId}-${plan.planTitle}`} className="border-b border-border-soft last:border-b-0">
                            <td className="px-4 py-3 font-medium text-text-primary sm:px-5">{plan.clientName}</td>
                            <td className="px-4 py-3 text-text-secondary sm:px-5">{plan.planTitle}</td>
                            <td className="px-4 py-3 text-text-secondary sm:px-5">Week {plan.week}</td>
                            <td className="px-4 py-3 sm:px-5">
                              {plan.status === "active" ? (
                                <span className="inline-flex items-center rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                  Active
                                </span>
                              ) : plan.status === "pending_review" ? (
                                <span className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                                  Needs review
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-border-soft bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-text-muted">
                                  Draft
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-text-muted sm:px-5">{plan.sentAgoLabel}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </PanelCard>
              </div>
            ) : null}

            {planStep === "build" ? (
              <PanelCard
                title="Build the block"
                hint="Everything is editable — this is the same builder flow coaches use daily."
                actions={
                  <button
                    type="button"
                    onClick={() => setPlanStep("list")}
                    className="text-xs font-semibold text-text-muted transition hover:text-text-secondary"
                  >
                    Cancel
                  </button>
                }
              >
                <div className="space-y-4 p-4 sm:p-5">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="sandbox-plan-title" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                        Plan name
                      </label>
                      <input
                        id="sandbox-plan-title"
                        type="text"
                        value={planTitle}
                        onChange={(e) => setPlanTitle(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                      />
                    </div>
                    <div>
                      <label htmlFor="sandbox-plan-client" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                        Send to
                      </label>
                      <select
                        id="sandbox-plan-client"
                        value={planClientId}
                        onChange={(e) => setPlanClientId(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                      >
                        {SANDBOX_ROSTER.filter((c) => c.status === "active").map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    {planDays.map((day, dayIndex) => (
                      <div key={day.label} className="rounded-xl border border-border-soft bg-surface-muted/40 p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] font-semibold text-text-primary">{day.label}</p>
                          {planDays.length > 1 ? (
                            <button
                              type="button"
                              aria-label={`Remove ${day.label}`}
                              onClick={() =>
                                setPlanDays((prev) => prev.filter((_, i) => i !== dayIndex))
                              }
                              className="rounded-md p-1 text-text-muted transition hover:text-red-300"
                            >
                              <Trash2 size={13} />
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {day.exercises.map((exercise, exIndex) => (
                            <div
                              key={`${exercise.name}-${exIndex}`}
                              className="flex items-center gap-2 rounded-lg border border-border-soft bg-surface px-2.5 py-1.5"
                            >
                              <span className="min-w-0 flex-1 truncate text-[13px] text-text-primary">
                                {exercise.name}
                              </span>
                              <input
                                type="number"
                                aria-label={`${exercise.name} sets`}
                                value={exercise.sets}
                                min={1}
                                max={10}
                                onChange={(e) =>
                                  setPlanDays((prev) =>
                                    prev.map((d, i) =>
                                      i === dayIndex
                                        ? {
                                            ...d,
                                            exercises: d.exercises.map((ex, j) =>
                                              j === exIndex
                                                ? { ...ex, sets: clampNumber(Number(e.target.value), 1, 10) }
                                                : ex,
                                            ),
                                          }
                                        : d,
                                    ),
                                  )
                                }
                                className="h-7 w-12 rounded-md border border-border-soft bg-surface-muted px-1.5 text-center text-xs text-text-primary outline-none"
                              />
                              <span className="text-[11px] text-text-muted">×</span>
                              <input
                                type="text"
                                aria-label={`${exercise.name} reps`}
                                value={exercise.reps}
                                onChange={(e) =>
                                  setPlanDays((prev) =>
                                    prev.map((d, i) =>
                                      i === dayIndex
                                        ? {
                                            ...d,
                                            exercises: d.exercises.map((ex, j) =>
                                              j === exIndex ? { ...ex, reps: e.target.value } : ex,
                                            ),
                                          }
                                        : d,
                                    ),
                                  )
                                }
                                className="h-7 w-20 rounded-md border border-border-soft bg-surface-muted px-1.5 text-center text-xs text-text-primary outline-none"
                              />
                              <button
                                type="button"
                                aria-label={`Remove ${exercise.name}`}
                                onClick={() =>
                                  setPlanDays((prev) =>
                                    prev.map((d, i) =>
                                      i === dayIndex
                                        ? { ...d, exercises: d.exercises.filter((_, j) => j !== exIndex) }
                                        : d,
                                    ),
                                  )
                                }
                                className="rounded-md p-1 text-text-muted transition hover:text-red-300"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          ))}
                          <AddExerciseRow
                            onAdd={(name) =>
                              setPlanDays((prev) =>
                                prev.map((d, i) =>
                                  i === dayIndex
                                    ? {
                                        ...d,
                                        exercises: [...d.exercises, { name, sets: 3, reps: "8-10" }],
                                      }
                                    : d,
                                ),
                              )
                            }
                          />
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setPlanDays((prev) => [
                          ...prev,
                          { label: `Day ${prev.length + 1}`, exercises: [] },
                        ])
                      }
                      className="flex min-h-[80px] items-center justify-center gap-2 rounded-xl border border-dashed border-border-soft text-sm font-semibold text-text-muted transition hover:border-amber-400/40 hover:text-text-secondary"
                    >
                      <Plus size={15} /> Add a day
                    </button>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-border-soft pt-4">
                    <button
                      type="button"
                      onClick={() => setPlanStep("list")}
                      className="rounded-lg px-3.5 py-2 text-sm font-semibold text-text-muted transition hover:text-text-secondary"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanStep("review")}
                      disabled={planDays.every((d) => d.exercises.length === 0) || !planTitle.trim()}
                      className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Review & send
                    </button>
                  </div>
                </div>
              </PanelCard>
            ) : null}

            {planStep === "review" ? (
              <PanelCard
                title="Review before sending"
                hint="This is exactly what lands in the client's FitFo app."
              >
                <div className="space-y-4 p-4 sm:p-5">
                  <div className="rounded-xl border border-border-soft bg-surface-muted/40 p-4">
                    <p className="text-base font-semibold text-text-primary">{planTitle}</p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      For {SANDBOX_ROSTER.find((c) => c.id === planClientId)?.name ?? "client"} ·{" "}
                      {planDays.length} day{planDays.length === 1 ? "" : "s"}/week ·{" "}
                      {planDays.reduce((sum, d) => sum + d.exercises.length, 0)} exercises
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {planDays.map((day) => (
                        <div key={day.label} className="rounded-lg border border-border-soft bg-surface p-3">
                          <p className="text-[12.5px] font-semibold text-text-primary">{day.label}</p>
                          <ul className="mt-1 space-y-0.5">
                            {day.exercises.map((ex, i) => (
                              <li key={`${ex.name}-${i}`} className="text-xs text-text-secondary">
                                {ex.name} — {ex.sets}×{ex.reps}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPlanStep("build")}
                      className="rounded-lg px-3.5 py-2 text-sm font-semibold text-text-muted transition hover:text-text-secondary"
                    >
                      Back to builder
                    </button>
                    <button
                      type="button"
                      onClick={sendPlan}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300"
                    >
                      <Send size={14} /> Send to client
                    </button>
                  </div>
                </div>
              </PanelCard>
            ) : null}
          </div>
        );

      case "inbox":
        return (
          <div className="flex h-full min-h-0 flex-col px-0 py-0">
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Thread list */}
              <div
                className={`${
                  mobileThreadOpen ? "hidden" : "flex"
                } w-full shrink-0 flex-col overflow-y-auto border-border-soft bg-surface md:flex md:w-72 md:border-r`}
              >
                <p className="flex items-center gap-1.5 border-b border-border-soft px-3.5 py-2.5 text-xs text-text-muted">
                  <MessageSquareText size={13} aria-hidden />
                  Simulated inbox — replies are canned.
                </p>
                {MESSAGE_THREADS.map((thread) => {
                  const isActive = thread.id === activeThread?.id;
                  const unread = thread.unread && !readThreads.has(thread.id);
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => {
                        setActiveThreadId(thread.id);
                        setReadThreads((prev) => new Set(prev).add(thread.id));
                        setMobileThreadOpen(true);
                      }}
                      aria-current={isActive}
                      className={`flex items-start gap-2.5 border-b border-border-soft px-3.5 py-3 text-left transition ${
                        isActive ? "bg-surface-muted" : "hover:bg-surface-muted/60"
                      }`}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[12px] font-bold text-text-secondary">
                        {thread.clientName.slice(0, 1)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-text-primary">
                            {thread.clientName}
                          </span>
                          {unread ? (
                            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-text-muted">
                          {(messagesByThread[thread.id]?.at(-1)?.text ?? thread.preview).slice(0, 64)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Thread */}
              <div className={`${mobileThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col bg-surface md:flex`}>
                {activeThread ? (
                  <>
                    <div className="flex items-center gap-2 border-b border-border-soft px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setMobileThreadOpen(false)}
                        aria-label="Back to threads"
                        className="rounded-lg p-1 text-text-muted hover:bg-surface-muted md:hidden"
                      >
                        <ArrowLeft size={16} />
                      </button>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[12px] font-bold text-text-secondary">
                        {activeThread.clientName.slice(0, 1)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-text-primary">
                          {activeThread.clientName}
                        </p>
                        <p className="text-[11px] text-text-muted">Simulated conversation</p>
                      </div>
                      {activeRosterClient ? (
                        <button
                          type="button"
                          onClick={() => setDrawerClient(activeRosterClient)}
                          className="rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
                        >
                          View client
                        </button>
                      ) : null}
                    </div>

                    <div ref={scrollRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
                      {activeMessages.map((message) => {
                        const mine = message.from === "coach";
                        return (
                          <div key={message.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                            <div
                              className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                                mine ? "bg-amber-400 text-black" : "bg-surface-muted text-text-primary"
                              }`}
                            >
                              <p className="whitespace-pre-wrap">{message.text}</p>
                            </div>
                            <span className="mt-1 text-[10.5px] text-text-muted">{message.timeLabel}</span>
                          </div>
                        );
                      })}
                      {typingThreadId === activeThread.id ? (
                        <div
                          role="status"
                          aria-label={`${activeThread.clientName} is typing (simulated)`}
                          className="flex items-start"
                        >
                          <div className="flex items-center gap-1 rounded-2xl bg-surface-muted px-3.5 py-2.5">
                            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.3s]" />
                            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.15s]" />
                            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted" />
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 border-t border-border-soft px-3 py-3">
                      <label htmlFor="sandbox-message-composer" className="sr-only">
                        Reply message
                      </label>
                      <input
                        id="sandbox-message-composer"
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={handleComposerKeyDown}
                        placeholder="Type a reply…"
                        className="h-9 w-full flex-1 rounded-lg border border-border-soft bg-surface-muted px-3 text-[13px] text-text-primary outline-none placeholder:text-text-muted focus:border-amber-400/60"
                      />
                      <button
                        type="button"
                        onClick={sendMessage}
                        disabled={!draft.trim()}
                        aria-label="Send message"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-400 text-black transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Send size={15} />
                      </button>
                    </div>
                  </>
                ) : null}
              </div>

              {/* Client context rail */}
              <div className="hidden w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border-soft bg-surface p-4 xl:flex">
                {activeRosterClient ? (
                  <>
                    <div>
                      <p className="text-sm font-semibold text-text-primary">
                        {activeRosterClient.name}
                      </p>
                      <p className="mt-0.5 text-xs text-text-muted">
                        {activeRosterClient.goal_statement ?? "No goal on file"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-soft bg-surface-muted/40 p-3">
                      <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                        Status
                      </p>
                      <p className="mt-1 text-sm font-semibold" style={{ color: clientHealth(activeRosterClient).color }}>
                        {clientHealth(activeRosterClient).label}
                      </p>
                      <div className="mt-2 space-y-1 text-xs text-text-secondary">
                        <p>Adherence: {activeRosterClient.adherence?.workout_adherence_pct ?? "—"}%</p>
                        <p>Workouts this week: {activeRosterClient.workouts_this_week}</p>
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-soft bg-surface-muted/40 p-3">
                      <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                        Current plan
                      </p>
                      {activeClientPlan ? (
                        <>
                          <p className="mt-1 text-[13px] font-semibold text-text-primary">
                            {activeClientPlan.planTitle}
                          </p>
                          <p className="text-xs text-text-muted">Week {activeClientPlan.week}</p>
                        </>
                      ) : (
                        <p className="mt-1 text-xs text-text-muted">No plan assigned yet.</p>
                      )}
                      <button
                        type="button"
                        onClick={() => navigate("plans")}
                        className="mt-2 text-xs font-semibold text-amber-300 transition hover:text-amber-200"
                      >
                        Open plans →
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-text-muted">Select a conversation.</p>
                )}
              </div>
            </div>
          </div>
        );

      case "calls":
        return (
          <div className="mx-auto w-full max-w-[900px] space-y-4 px-4 py-4 md:px-6">
            <PanelCard
              title="Upcoming calls"
              hint="Group sessions and 1:1s clients booked from your page."
              actions={
                <button
                  type="button"
                  onClick={() => showToast("Demo — scheduling opens the calendar in the live dashboard.")}
                  className="flex items-center gap-1.5 rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
                >
                  <Plus size={13} /> Schedule
                </button>
              }
            >
              <div>
                {SANDBOX_OVERVIEW.upcoming_sessions.map((session) => {
                  const title = typeof session.title === "string" ? session.title : "Coaching call";
                  const iso = typeof session.scheduled_for === "string" ? session.scheduled_for : null;
                  const when = iso
                    ? new Date(iso).toLocaleString(undefined, {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })
                    : "TBD";
                  const duration =
                    typeof session.duration_min === "number" ? `${session.duration_min} min` : null;
                  return (
                    <div
                      key={String(session.id)}
                      className="flex items-center justify-between gap-3 border-b border-border-soft px-4 py-3.5 last:border-b-0 sm:px-5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-text-secondary">
                          <Video size={15} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-text-primary">{title}</p>
                          <p className="text-xs text-text-muted">
                            {when}
                            {duration ? ` · ${duration}` : ""}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => showToast("Demo — live video rooms open in the real dashboard.")}
                        className="shrink-0 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black transition hover:bg-amber-300"
                      >
                        Join
                      </button>
                    </div>
                  );
                })}
              </div>
            </PanelCard>
            <PanelCard title="Past calls" hint="Replays are saved automatically for clients who missed it.">
              <div>
                {[
                  { id: "past-1", title: "Nutrition Q&A — July", label: "Last Thursday · 41 min · 12 attended" },
                  { id: "past-2", title: "Form check: squat day", label: "2 weeks ago · 33 min · 9 attended" },
                ].map((call) => (
                  <div
                    key={call.id}
                    className="flex items-center justify-between gap-3 border-b border-border-soft px-4 py-3.5 last:border-b-0 sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-text-primary">{call.title}</p>
                      <p className="text-xs text-text-muted">{call.label}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => showToast("Demo — replays stream in the live dashboard.")}
                      className="shrink-0 rounded-lg border border-border-soft px-3 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
                    >
                      Watch replay
                    </button>
                  </div>
                ))}
              </div>
            </PanelCard>
          </div>
        );

      case "growth":
      case "webinars":
        return (
          <div className="mx-auto w-full max-w-[1180px] space-y-4 px-4 py-4 md:px-6">
            <div className="grid gap-4 lg:grid-cols-2">
              <PanelCard title="Revenue over time" hint="Illustrative demo data.">
                <div className="p-4 sm:p-5">
                  <RevenueChart data={revenueHistory} />
                </div>
              </PanelCard>

              <PanelCard
                title="Launch funnel"
                hint="Where your audience is in the journey from view to paid client."
              >
                <div className="space-y-2.5 p-4 sm:p-5">
                  {SANDBOX_FUNNEL.map((step, i) => {
                    const max = SANDBOX_FUNNEL[0]!.value;
                    const widthPct = Math.max(6, Math.round((step.value / max) * 100));
                    return (
                      <div key={step.label}>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-text-secondary">{step.label}</span>
                          <span className="font-semibold tabular-nums text-text-primary">
                            {step.value.toLocaleString()}
                          </span>
                        </div>
                        <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className="h-full rounded-full bg-amber-400/80"
                            style={{ width: `${widthPct}%`, opacity: 1 - i * 0.12 }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </PanelCard>
            </div>

            {/* Revenue texts simulator */}
            <PanelCard
              title="Revenue texts"
              hint="On launch day, FitFo texts you every sale as it happens. Try it."
              actions={<DemoChip label="Simulator" />}
            >
              <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[320px_1fr]">
                <div className="mx-auto w-full max-w-[320px]">
                  <div className="rounded-[28px] border-4 border-border-soft bg-black p-3">
                    <div className="mx-auto mb-2 h-1.5 w-16 rounded-full bg-surface-muted" />
                    <div className="flex items-center gap-2 border-b border-border-soft pb-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400 text-[11px] font-black text-black">
                        F
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-text-primary">FitFo</p>
                        <p className="text-[10px] text-text-muted">Messages · now</p>
                      </div>
                    </div>
                    <div className="flex h-[300px] flex-col justify-end gap-2 overflow-y-auto py-2">
                      {revenueTexts.map((text) => (
                        <div key={text.id} className="max-w-[92%] rounded-2xl rounded-bl-md bg-surface-muted px-3 py-2">
                          <p className="text-[12px] leading-relaxed text-text-primary">{text.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="space-y-3">
                  <p className="text-sm leading-relaxed text-text-secondary">
                    Every purchase, renewal, and milestone pings your phone the second it happens —
                    no dashboard refreshing on launch day. These are the exact texts (with fake
                    names) our coaches get.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={simulateSale}
                      disabled={revenueTexts.length >= allRevenueTexts.length}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Smartphone size={14} /> Simulate a sale
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoLaunch((v) => !v)}
                      disabled={revenueTexts.length >= allRevenueTexts.length}
                      className={`rounded-lg border px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                        autoLaunch
                          ? "border-amber-400/60 text-amber-300"
                          : "border-border-soft text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {autoLaunch ? "Pause launch day" : "Play launch day"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoLaunch(false);
                        setRevenueTexts(allRevenueTexts.slice(0, 2));
                      }}
                      className="rounded-lg px-2.5 py-2 text-xs font-semibold text-text-muted transition hover:text-text-secondary"
                    >
                      Reset
                    </button>
                  </div>
                  <p className="text-[11px] text-text-muted">
                    {revenueTexts.length} of {allRevenueTexts.length} launch-day texts received —
                    all simulated, no SMS is ever sent from this page.
                  </p>
                </div>
              </div>
            </PanelCard>

            {/* Revenue simulator */}
            <RevenueSimulatorCard seed={simulatorSeed} />
          </div>
        );

      case "brain":
        return (
          <div className="mx-auto w-full max-w-[900px] space-y-4 px-4 py-4 md:px-6">
            <PanelCard
              title="Creator Brain"
              hint="An assistant trained on your clients, content, and check-ins."
              actions={<DemoChip label="Canned demo" />}
            >
              <div className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap gap-2">
                  {SANDBOX_BRAIN_QA.map((qa, i) => (
                    <button
                      key={qa.q}
                      type="button"
                      onClick={() => askBrain(i)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        brainActive === i
                          ? "border-amber-400/60 text-amber-300"
                          : "border-border-soft text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {qa.q}
                    </button>
                  ))}
                </div>
                {brainActive !== null ? (
                  <div className="rounded-xl border border-border-soft bg-surface-muted/40 p-4">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                      <Sparkles size={13} /> Brain
                    </p>
                    {brainThinking ? (
                      <div className="mt-2 flex items-center gap-1">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.3s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.15s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted" />
                      </div>
                    ) : (
                      <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-text-secondary">
                        {SANDBOX_BRAIN_QA[brainActive]!.a}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-text-muted">
                    Pick a question — answers are canned for the demo, but the real Brain reads your
                    actual roster, check-ins, and content.
                  </p>
                )}
              </div>
            </PanelCard>
          </div>
        );

      case "materials":
        return (
          <div className="mx-auto w-full max-w-[1180px] px-4 py-4 md:px-6">
            <PanelCard
              title="Marketing materials"
              hint="Launch assets generated for your brand — scripts, templates, and story packs."
            >
              <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                {SANDBOX_MATERIALS.map((material) => (
                  <div key={material.id} className="rounded-xl border border-border-soft bg-surface-muted/40 p-4">
                    <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-amber-300">
                      {material.kind}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-text-primary">{material.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-text-muted">{material.detail}</p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => showToast("Demo — downloads work in the live dashboard.")}
                        className="flex items-center gap-1.5 rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
                      >
                        <Download size={12} /> Download
                      </button>
                      <button
                        type="button"
                        onClick={() => showToast("Demo — copied in the live dashboard.")}
                        className="flex items-center gap-1.5 rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
                      >
                        <Copy size={12} /> Copy
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </PanelCard>
          </div>
        );

      case "landing":
        return (
          <div className="mx-auto w-full max-w-[1180px] px-4 py-4 md:px-6">
            <div className="grid gap-4 lg:grid-cols-2">
              <PanelCard
                title="Public page editor"
                hint="Edits preview instantly — publishing is disabled in the demo."
                actions={<DemoChip label="Nothing publishes" />}
              >
                <div className="space-y-3 p-4 sm:p-5">
                  <div>
                    <label htmlFor="sandbox-landing-headline" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                      Headline
                    </label>
                    <input
                      id="sandbox-landing-headline"
                      type="text"
                      value={landingHeadline}
                      onChange={(e) => setLandingHeadline(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                    />
                  </div>
                  <div>
                    <label htmlFor="sandbox-landing-subhead" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                      Subheadline
                    </label>
                    <textarea
                      id="sandbox-landing-subhead"
                      value={landingSubhead}
                      onChange={(e) => setLandingSubhead(e.target.value)}
                      rows={2}
                      className="mt-1.5 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-amber-400/60"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => showToast("Demo — publishing goes live from the real dashboard.")}
                    className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300"
                  >
                    <PencilLine size={14} /> Publish changes
                  </button>
                </div>
              </PanelCard>

              <PanelCard title="Live preview" hint="What clients see at fitfo.app/your-handle.">
                <div className="p-4 sm:p-5">
                  <div className="mx-auto max-w-[340px] rounded-[28px] border-4 border-border-soft bg-black p-4">
                    <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-surface-muted" />
                    <p className="text-[10px] font-black uppercase tracking-[0.3em] text-amber-300">
                      {coachPersona.brand_name}
                    </p>
                    <h4 className="mt-2 text-xl leading-tight font-bold text-text-primary">
                      {landingHeadline || "Your headline"}
                    </h4>
                    <p className="mt-2 text-xs leading-relaxed text-text-secondary">
                      {landingSubhead || "Your subheadline"}
                    </p>
                    <div className="mt-3 space-y-1.5">
                      {SANDBOX_LANDING.bullets.map((bullet) => (
                        <p key={bullet} className="flex items-start gap-1.5 text-[11px] text-text-secondary">
                          <Check size={12} className="mt-0.5 shrink-0 text-amber-300" /> {bullet}
                        </p>
                      ))}
                    </div>
                    <div className="mt-4 rounded-xl bg-amber-400 px-3 py-2.5 text-center text-xs font-bold text-black">
                      Start coaching — {landingPriceLabel}
                    </div>
                  </div>
                </div>
              </PanelCard>
            </div>
          </div>
        );

      case "payouts":
      case "profile":
        return (
          <div className="mx-auto w-full max-w-[900px] space-y-4 px-4 py-4 md:px-6">
            <PanelCard title="Profile & settings" hint="Demo values — saving is disabled.">
              <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                <div>
                  <label htmlFor="sandbox-profile-name" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                    Coach name
                  </label>
                  <input
                    id="sandbox-profile-name"
                    type="text"
                    defaultValue={coachPersona.name}
                    className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                  />
                </div>
                <div>
                  <label htmlFor="sandbox-profile-brand" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                    Brand
                  </label>
                  <input
                    id="sandbox-profile-brand"
                    type="text"
                    defaultValue={coachPersona.brand_name}
                    className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                  />
                </div>
                <div>
                  <label htmlFor="sandbox-profile-price" className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
                    Monthly price
                  </label>
                  <input
                    id="sandbox-profile-price"
                    type="text"
                    defaultValue={`$${economics.seed.tier1PriceDollars}`}
                    className="mt-1.5 h-10 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-amber-400/60"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => showToast("Demo — nothing is saved from this page.")}
                    className="h-10 rounded-lg bg-amber-400 px-4 text-sm font-bold text-black transition hover:bg-amber-300"
                  >
                    Save changes
                  </button>
                </div>
              </div>
            </PanelCard>

            <PanelCard
              title="Payouts"
              hint={`You keep ${100 - ILLUSTRATIVE_PLATFORM_FEE_PCT}% of every sale (FitFo fee: ${ILLUSTRATIVE_PLATFORM_FEE_PCT}%). Weekly direct deposits of your take-home.`}
              actions={
                <div className="text-right">
                  <p className="text-[11px] text-text-muted">Next payout</p>
                  <p className="text-sm font-bold text-emerald-300">
                    {formatMoney(economics.nextPayoutCents)} · Friday
                  </p>
                </div>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border-soft text-[11px] uppercase tracking-[0.06em] text-text-muted">
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Date</th>
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Amount</th>
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Method</th>
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sandboxPayouts.map((row) => (
                      <tr key={row.id} className="border-b border-border-soft last:border-b-0">
                        <td className="px-4 py-3 text-text-secondary sm:px-5">{row.dateLabel}</td>
                        <td className="px-4 py-3 font-medium text-text-primary sm:px-5">
                          {formatMoney(row.amountCents)}
                        </td>
                        <td className="px-4 py-3 text-text-secondary sm:px-5">{row.method}</td>
                        <td className="px-4 py-3 sm:px-5">
                          <span className="inline-flex items-center rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </PanelCard>
          </div>
        );

      default:
        return (
          <div className="mx-auto w-full max-w-[900px] px-4 py-8 text-sm text-text-muted md:px-6">
            <CalendarClock size={16} className="mb-2" />
            This view is part of the live dashboard.
          </div>
        );
    }
  }

  /* ---------------- Frame ---------------- */

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-black">
      {/* Sandbox banner */}
      <div className="z-[90] shrink-0 border-b-2 border-amber-400 bg-amber-500/15 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-2 text-xs font-black tracking-wide text-amber-300 uppercase sm:text-sm">
            <AlertTriangle size={15} aria-hidden className="shrink-0" />
            <span>
              {returnToApplication
                ? `Step 3 of ${WIZARD_STEPS.length} · Live sandbox — every client, message, and dollar is simulated.`
                : "Sandbox environment — not live. Every client, message, and dollar is simulated."}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={
                returnToApplication
                  ? "/coaching/applications?sandbox=1&step=4"
                  : "/coaching/applications"
              }
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/10 sm:text-sm"
            >
              <ArrowLeft size={13} aria-hidden />
              {returnToApplication ? "Back to application" : "Back to application"}
            </Link>
            {!returnToApplication ? (
              <Link
                href="/coaching/applications?step=1"
                className="inline-flex items-center rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black transition hover:bg-amber-300 sm:text-sm"
              >
                Apply to coach
              </Link>
            ) : (
              <Link
                href="/coaching/applications?sandbox=1&step=4"
                className="inline-flex items-center rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black transition hover:bg-amber-300 sm:text-sm"
              >
                Continue to step 4 · Submit →
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Dashboard (real shell, sandbox data). The first child is the shell —
          it hardcodes h-[100dvh], so clamp it to this slot's height. */}
      <div className="relative min-h-0 flex-1 [&>div:first-child]:!h-full">
        <CoachDashboardShell
          coachName={coachPersona.name}
          view={view}
          sections={sections}
          onNavigate={navigate}
          notifications={notificationsNode}
          profileMenu={profileMenuNode}
          profileMenuOpen={profileMenuOpen}
          onOpenProfileMenu={() => setProfileMenuOpen((v) => !v)}
          drawer={
            <ClientDrawer
              open={drawerClient !== null}
              client={drawerClient}
              onClose={() => setDrawerClient(null)}
              onOpenProfile={(client) => {
                setDrawerClient(null);
                openThreadForClient(client.id);
              }}
              onPrimaryAction={(client) => {
                setDrawerClient(null);
                handlePrimaryAction(client);
              }}
            />
          }
        >
          {renderView()}
        </CoachDashboardShell>

        {/* Thick sandbox frame around the dashboard itself */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[85] border-4 border-dashed border-amber-400/70"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-3 left-1/2 z-[85] -translate-x-1/2 rounded-full border border-amber-400/60 bg-black/80 px-4 py-1.5 text-[11px] font-black tracking-[0.14em] text-amber-300 uppercase backdrop-blur"
        >
          Sandboxed environment · not live
        </div>
      </div>

      {/* Toast */}
      {toast ? (
        <div className="pointer-events-none fixed bottom-14 left-1/2 z-[95] -translate-x-1/2 rounded-xl border border-border-soft bg-surface px-4 py-2.5 text-sm font-semibold text-text-primary shadow-2xl shadow-black/50">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small subcomponents                                                 */
/* ------------------------------------------------------------------ */

function AddExerciseRow({ onAdd }: { onAdd: (name: string) => void }) {
  const [selected, setSelected] = useState<string>(SANDBOX_EXERCISES[0]!);
  return (
    <div className="flex items-center gap-2 pt-1">
      <select
        aria-label="Exercise to add"
        value={selected}
        onChange={(e) => setSelected(e.target.value)}
        className="h-8 min-w-0 flex-1 rounded-lg border border-border-soft bg-surface-muted px-2 text-xs text-text-primary outline-none"
      >
        {SANDBOX_EXERCISES.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onAdd(selected)}
        className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border-soft px-2.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary"
      >
        <Plus size={12} /> Add
      </button>
    </div>
  );
}

function RevenueSimulatorCard({
  seed,
}: {
  seed: import("@/lib/coachApplicationDraft").RevenueSimulatorSeed;
}) {
  const [tier1Clients, setTier1Clients] = useState<number>(seed.tier1Clients);
  const [tier2Clients, setTier2Clients] = useState<number>(seed.tier2Clients);
  const [tier1Price, setTier1Price] = useState<number>(seed.tier1PriceDollars);
  const [tier2Price, setTier2Price] = useState<number>(seed.tier2PriceDollars);

  const projection = useMemo(() => {
    const grossDollars = tier1Clients * tier1Price + tier2Clients * tier2Price;
    const grossCents = Math.round(grossDollars * 100);
    const platformCutCents = Math.round(grossCents * (ILLUSTRATIVE_PLATFORM_FEE_PCT / 100));
    const takeHomeCents = grossCents - platformCutCents;
    return { grossCents, platformCutCents, takeHomeCents };
  }, [tier1Clients, tier1Price, tier2Clients, tier2Price]);

  const slider = (
    id: string,
    label: string,
    display: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (raw: string) => void,
  ) => (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium uppercase tracking-[0.06em] text-text-muted">
          {label}
        </label>
        <span className="text-sm font-semibold tabular-nums text-text-primary">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-2 w-full accent-amber-400"
      />
    </div>
  );

  return (
    <PanelCard
      title="Revenue simulator"
      hint={
        seed.sourcedFromApplication
          ? "Prefilled from your application — drag the sliders to explore."
          : "Drag the sliders — what could your business look like on FitFo?"
      }
    >
      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-2">
        <div className="space-y-6 rounded-xl border border-border-soft bg-surface-muted/40 p-4">
          {slider(
            "sandbox-sim-tier1-clients",
            "Tier 1 clients",
            String(tier1Clients),
            tier1Clients,
            REVENUE_SIMULATOR_LIMITS.tierClients.min,
            REVENUE_SIMULATOR_LIMITS.tierClients.max,
            REVENUE_SIMULATOR_LIMITS.tierClients.step,
            (raw) =>
              setTier1Clients(
                clampNumber(
                  Number(raw),
                  REVENUE_SIMULATOR_LIMITS.tierClients.min,
                  REVENUE_SIMULATOR_LIMITS.tierClients.max,
                ),
              ),
          )}
          {slider(
            "sandbox-sim-tier2-clients",
            "Tier 2 clients",
            String(tier2Clients),
            tier2Clients,
            REVENUE_SIMULATOR_LIMITS.tierClients.min,
            REVENUE_SIMULATOR_LIMITS.tierClients.max,
            REVENUE_SIMULATOR_LIMITS.tierClients.step,
            (raw) =>
              setTier2Clients(
                clampNumber(
                  Number(raw),
                  REVENUE_SIMULATOR_LIMITS.tierClients.min,
                  REVENUE_SIMULATOR_LIMITS.tierClients.max,
                ),
              ),
          )}
          {slider(
            "sandbox-sim-tier1-price",
            "Tier 1 price / month",
            formatMoney(tier1Price * 100),
            tier1Price,
            REVENUE_SIMULATOR_LIMITS.tierPrice.min,
            REVENUE_SIMULATOR_LIMITS.tierPrice.max,
            REVENUE_SIMULATOR_LIMITS.tierPrice.step,
            (raw) =>
              setTier1Price(
                clampNumber(
                  Number(raw),
                  REVENUE_SIMULATOR_LIMITS.tierPrice.min,
                  REVENUE_SIMULATOR_LIMITS.tierPrice.max,
                ),
              ),
          )}
          {slider(
            "sandbox-sim-tier2-price",
            "Tier 2 price / month",
            formatMoney(tier2Price * 100),
            tier2Price,
            REVENUE_SIMULATOR_LIMITS.tierPrice.min,
            REVENUE_SIMULATOR_LIMITS.tierPrice.max,
            REVENUE_SIMULATOR_LIMITS.tierPrice.step,
            (raw) =>
              setTier2Price(
                clampNumber(
                  Number(raw),
                  REVENUE_SIMULATOR_LIMITS.tierPrice.min,
                  REVENUE_SIMULATOR_LIMITS.tierPrice.max,
                ),
              ),
          )}
          <p className="text-[11px] text-text-muted">
            {seed.singleTierOffer
              ? "Most coaches start with one offer — leave Tier 2 at 0 if that is you."
              : "Tier counts and prices are seeded from what you wrote in your application."}
          </p>
        </div>

        <div className="space-y-3 rounded-xl border border-border-soft bg-surface-muted/40 p-4">
          <h4 className="text-sm font-semibold text-text-primary">Projected monthly numbers</h4>
          <Row label="Tier 1 clients" value={String(tier1Clients)} muted />
          <Row label="Tier 2 clients" value={String(tier2Clients)} muted />
          <div className="my-1 h-px bg-border-soft" />
          <Row label="Gross monthly revenue" value={formatMoney(projection.grossCents)} big />
          <Row
            label={`FitFo platform fee (${ILLUSTRATIVE_PLATFORM_FEE_PCT}%)`}
            value={`- ${formatMoney(projection.platformCutCents)}`}
            muted
          />
          <div className="my-1 h-px bg-border-soft" />
          <Row
            label={`Your take-home (you keep ${100 - ILLUSTRATIVE_PLATFORM_FEE_PCT}%)`}
            value={formatMoney(projection.takeHomeCents)}
            big
            positive
          />
          <p className="pt-2 text-[11px] text-text-muted">
            Illustrative only — actual fees, plan pricing, and payout timing are set when you apply.
          </p>
        </div>
      </div>
    </PanelCard>
  );
}

function Row({
  label,
  value,
  big = false,
  muted = false,
  positive = false,
}: {
  label: string;
  value: string;
  big?: boolean;
  muted?: boolean;
  positive?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={muted ? "text-xs text-text-muted" : "text-sm text-text-secondary"}>{label}</span>
      <span
        className={`font-semibold tabular-nums ${big ? "text-lg" : "text-sm"} ${
          positive ? "text-emerald-300" : "text-text-primary"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
