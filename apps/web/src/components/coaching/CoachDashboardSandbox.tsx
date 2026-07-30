"use client";

/**
 * Fully sandboxed demo of the FitFo coach dashboard, shown to prospective
 * coaches at /coaching/applications/sandbox so they can see what running
 * their business on FitFo looks like.
 *
 * IMPORTANT: this component is intentionally self-contained.
 * - No fetch/XHR/websocket calls.
 * - No imports from the real dashboard panels or auth hooks.
 * - All data comes from ./sandboxData and is deterministic (no Date.now(),
 *   new Date(), or Math.random() during render) so the server-rendered
 *   markup always matches the first client render — no hydration
 *   mismatches. Any per-interaction randomness/ids use a plain ref counter
 *   instead of Date.now()/Math.random(), and only run inside event
 *   handlers (never during render).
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
import { AlertTriangle, ArrowLeft, MessageSquareText, Send } from "lucide-react";

import {
  AUTO_REPLIES,
  ILLUSTRATIVE_PLATFORM_FEE_PCT,
  MESSAGE_THREADS,
  OVERVIEW_STATS,
  PREMIUM_PRICE_MULTIPLIER,
  REVENUE_HISTORY,
  REVENUE_SIMULATOR_DEFAULTS,
  REVENUE_SIMULATOR_LIMITS,
  SANDBOX_CLIENTS,
  SANDBOX_PAYOUTS,
  type RevenuePoint,
  type SandboxChatMessage,
  type SandboxClientStatus,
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

/* ------------------------------------------------------------------ */
/* Overview panel                                                      */
/* ------------------------------------------------------------------ */

function StatCard({
  label,
  value,
  sub,
  positive = false,
}: {
  label: string;
  value: string;
  sub?: string;
  positive?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border-soft bg-surface p-4 sm:p-5">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
        {label}
      </p>
      <p
        className="mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.03em] text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </p>
      {sub ? (
        <p className={`mt-1.5 text-xs ${positive ? "text-emerald-400" : "text-text-muted"}`}>
          {sub}
        </p>
      ) : null}
    </div>
  );
}

function RevenueChart({ data }: { data: RevenuePoint[] }) {
  const width = 640;
  const height = 220;
  const paddingX = 28;
  const paddingY = 28;

  const points = useMemo(() => {
    if (data.length === 0) return [];
    const max = Math.max(...data.map((d) => d.revenueCents));
    const min = 0;
    const usableWidth = width - paddingX * 2;
    const usableHeight = height - paddingY * 2;
    const stepX = data.length > 1 ? usableWidth / (data.length - 1) : 0;
    const span = max - min || 1;
    return data.map((d, i) => ({
      x: paddingX + i * stepX,
      y: height - paddingY - ((d.revenueCents - min) / span) * usableHeight,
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
      aria-label={`Illustrative monthly recurring revenue trend from ${firstPoint.point.month} to ${lastPoint.point.month}, rising from ${formatMoney(firstPoint.point.revenueCents)} to ${formatMoney(lastPoint.point.revenueCents)}`}
    >
      <defs>
        <linearGradient id="sandbox-revenue-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--primary)", stopOpacity: 0.35 }} />
          <stop offset="100%" style={{ stopColor: "var(--primary)", stopOpacity: 0 }} />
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
        style={{ stroke: "var(--primary)" }}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((p) => (
        <circle key={p.point.month} cx={p.x} cy={p.y} r={3.5} style={{ fill: "var(--primary)" }} />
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

function OverviewPanel() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
        <StatCard
          label="Monthly recurring revenue"
          value={formatMoney(OVERVIEW_STATS.mrrCents)}
          sub={`+${OVERVIEW_STATS.mrrDeltaPct}% vs last month`}
          positive
        />
        <StatCard
          label="Active clients"
          value={String(OVERVIEW_STATS.activeClients)}
          sub="across all plans"
        />
        <StatCard
          label="New this month"
          value={String(OVERVIEW_STATS.newClientsThisMonth)}
          sub="clients onboarded"
        />
        <StatCard
          label="Retention rate"
          value={`${OVERVIEW_STATS.retentionPct}%`}
          sub="renewed last cycle"
        />
        <StatCard
          label="Next payout"
          value={formatMoney(OVERVIEW_STATS.nextPayoutCents)}
          sub={`arrives ${OVERVIEW_STATS.nextPayoutDateLabel}`}
        />
      </div>

      <div className="rounded-2xl border border-border-soft bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text-primary">Revenue over time</h3>
          <span className="text-xs text-text-muted">Illustrative demo data</span>
        </div>
        <div className="mt-4">
          <RevenueChart data={REVENUE_HISTORY} />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Revenue simulator panel                                             */
/* ------------------------------------------------------------------ */

function SliderField({
  id,
  label,
  display,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  display: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: string) => void;
}) {
  return (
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
        className="mt-2 w-full accent-primary"
      />
    </div>
  );
}

function SimulatorRow({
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
          positive ? "text-emerald-400" : "text-text-primary"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function RevenueSimulatorPanel() {
  const [clients, setClients] = useState<number>(REVENUE_SIMULATOR_DEFAULTS.clients);
  const [price, setPrice] = useState<number>(REVENUE_SIMULATOR_DEFAULTS.pricePerClientDollars);
  const [premiumMix, setPremiumMix] = useState<number>(REVENUE_SIMULATOR_DEFAULTS.premiumMixPct);

  const handleClientsChange = useCallback((raw: string) => {
    const { min, max } = REVENUE_SIMULATOR_LIMITS.clients;
    setClients(clampNumber(Number(raw), min, max));
  }, []);

  const handlePriceChange = useCallback((raw: string) => {
    const { min, max } = REVENUE_SIMULATOR_LIMITS.price;
    setPrice(clampNumber(Number(raw), min, max));
  }, []);

  const handlePremiumMixChange = useCallback((raw: string) => {
    const { min, max } = REVENUE_SIMULATOR_LIMITS.premiumMix;
    setPremiumMix(clampNumber(Number(raw), min, max));
  }, []);

  const projection = useMemo(() => {
    const premiumClients = Math.round(clients * (premiumMix / 100));
    const standardClients = Math.max(0, clients - premiumClients);
    const premiumPriceDollars = price * PREMIUM_PRICE_MULTIPLIER;
    const grossDollars = standardClients * price + premiumClients * premiumPriceDollars;
    const grossCents = Math.round(grossDollars * 100);
    const platformCutCents = Math.round(grossCents * (ILLUSTRATIVE_PLATFORM_FEE_PCT / 100));
    const takeHomeCents = grossCents - platformCutCents;
    return { standardClients, premiumClients, grossCents, platformCutCents, takeHomeCents };
  }, [clients, price, premiumMix]);

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-text-secondary">
        Drag the sliders to see how a coaching business could look on FitFo. This is a
        simplified, illustrative model — your real pricing, plan mix, and FitFo&apos;s fee are
        set when you apply.
      </p>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-6 rounded-2xl border border-border-soft bg-surface p-4 sm:p-6">
          <SliderField
            id="sandbox-sim-clients"
            label="Number of clients"
            display={String(clients)}
            value={clients}
            min={REVENUE_SIMULATOR_LIMITS.clients.min}
            max={REVENUE_SIMULATOR_LIMITS.clients.max}
            step={REVENUE_SIMULATOR_LIMITS.clients.step}
            onChange={handleClientsChange}
          />
          <SliderField
            id="sandbox-sim-price"
            label="Price per client / month"
            display={formatMoney(price * 100)}
            value={price}
            min={REVENUE_SIMULATOR_LIMITS.price.min}
            max={REVENUE_SIMULATOR_LIMITS.price.max}
            step={REVENUE_SIMULATOR_LIMITS.price.step}
            onChange={handlePriceChange}
          />
          <SliderField
            id="sandbox-sim-premium-mix"
            label="% of clients on a Premium plan"
            display={`${premiumMix}%`}
            value={premiumMix}
            min={REVENUE_SIMULATOR_LIMITS.premiumMix.min}
            max={REVENUE_SIMULATOR_LIMITS.premiumMix.max}
            step={REVENUE_SIMULATOR_LIMITS.premiumMix.step}
            onChange={handlePremiumMixChange}
          />
          <p className="text-[11px] text-text-muted">
            Premium-plan clients are modeled at {PREMIUM_PRICE_MULTIPLIER}× the base price.
          </p>
        </div>

        <div className="space-y-3 rounded-2xl border border-border-soft bg-surface p-4 sm:p-6">
          <h3 className="text-sm font-semibold text-text-primary">Projected monthly numbers</h3>
          <SimulatorRow label="Standard-plan clients" value={String(projection.standardClients)} muted />
          <SimulatorRow label="Premium-plan clients" value={String(projection.premiumClients)} muted />
          <div className="my-1 h-px bg-border-soft" />
          <SimulatorRow label="Gross monthly revenue" value={formatMoney(projection.grossCents)} big />
          <SimulatorRow
            label={`FitFo platform fee (illustrative, ${ILLUSTRATIVE_PLATFORM_FEE_PCT}%)`}
            value={`- ${formatMoney(projection.platformCutCents)}`}
            muted
          />
          <div className="my-1 h-px bg-border-soft" />
          <SimulatorRow label="Your take-home" value={formatMoney(projection.takeHomeCents)} big positive />
          <p className="pt-2 text-[11px] text-text-muted">
            Illustrative only — actual fees, plan pricing, and payout timing are set when you
            apply and vary by plan.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Clients panel                                                       */
/* ------------------------------------------------------------------ */

const STATUS_META: Record<SandboxClientStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300" },
  trial: { label: "Trial", className: "border-sky-500/20 bg-sky-500/10 text-sky-300" },
  paused: { label: "Paused", className: "border-border-soft bg-surface-muted text-text-muted" },
};

function StatusBadge({ status }: { status: SandboxClientStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

function adherenceColor(pct: number): string {
  if (pct >= 80) return "bg-emerald-500";
  if (pct >= 65) return "bg-amber-400";
  return "bg-red-400";
}

function AdherenceBar({ pct }: { pct: number }) {
  const clamped = clampNumber(pct, 0, 100);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-muted">
        <div className={`h-full rounded-full ${adherenceColor(clamped)}`} style={{ width: `${clamped}%` }} />
      </div>
      <span className="text-xs tabular-nums text-text-secondary">{clamped}%</span>
    </div>
  );
}

function ClientsPanel() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
      <div className="border-b border-border-soft px-4 py-3 sm:px-5">
        <h3 className="text-sm font-semibold text-text-primary">Client roster</h3>
        <p className="mt-0.5 text-xs text-text-muted">Simulated roster — 8 example clients</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-border-soft text-[11px] uppercase tracking-[0.06em] text-text-muted">
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Client
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Plan
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Status
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Last check-in
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Adherence
              </th>
            </tr>
          </thead>
          <tbody>
            {SANDBOX_CLIENTS.map((client) => (
              <tr key={client.id} className="border-b border-border-soft last:border-b-0">
                <td className="px-4 py-3 font-medium text-text-primary sm:px-5">{client.name}</td>
                <td className="px-4 py-3 text-text-secondary sm:px-5">{client.plan}</td>
                <td className="px-4 py-3 sm:px-5">
                  <StatusBadge status={client.status} />
                </td>
                <td className="px-4 py-3 text-text-secondary sm:px-5">{client.lastCheckIn}</td>
                <td className="px-4 py-3 sm:px-5">
                  <AdherenceBar pct={client.adherencePct} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Payouts panel                                                       */
/* ------------------------------------------------------------------ */

function PayoutsPanel() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
      <div className="border-b border-border-soft px-4 py-3 sm:px-5">
        <h3 className="text-sm font-semibold text-text-primary">Past payouts</h3>
        <p className="mt-0.5 text-xs text-text-muted">Simulated deposit history</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead>
            <tr className="border-b border-border-soft text-[11px] uppercase tracking-[0.06em] text-text-muted">
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Date
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Amount
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Method
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {SANDBOX_PAYOUTS.map((row) => (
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
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Messages panel                                                      */
/* ------------------------------------------------------------------ */

function MessageBubble({ message }: { message: SandboxChatMessage }) {
  const mine = message.from === "coach";
  return (
    <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
      <div
        className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
          mine ? "bg-primary text-black" : "bg-surface-muted text-text-primary"
        }`}
      >
        <p className="whitespace-pre-wrap">{message.text}</p>
      </div>
      <span className="mt-1 text-[10.5px] text-text-muted">{message.timeLabel}</span>
    </div>
  );
}

function TypingBubble({ clientName }: { clientName: string }) {
  return (
    <div role="status" aria-label={`${clientName} is typing (simulated)`} className="flex items-start">
      <div className="flex items-center gap-1 rounded-2xl bg-surface-muted px-3.5 py-2.5">
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.3s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted [animation-delay:-0.15s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-text-muted" />
      </div>
    </div>
  );
}

type MobileMessagesView = "list" | "thread";

function MessagesPanel() {
  const firstThreadId = MESSAGE_THREADS[0]?.id ?? "";

  const [messagesByThread, setMessagesByThread] = useState<Record<string, SandboxChatMessage[]>>(
    () => {
      const initial: Record<string, SandboxChatMessage[]> = {};
      for (const thread of MESSAGE_THREADS) {
        initial[thread.id] = thread.messages;
      }
      return initial;
    },
  );
  const [activeThreadId, setActiveThreadId] = useState<string>(firstThreadId);
  const [draft, setDraft] = useState("");
  const [typingThreadId, setTypingThreadId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<MobileMessagesView>("list");

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const replyIndexRef = useRef(0);
  const idCounterRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Clear every pending timer on unmount so no state update fires after
  // the component (or the tab it lives on) goes away.
  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messagesByThread, activeThreadId, typingThreadId]);

  const activeThread = useMemo(
    () => MESSAGE_THREADS.find((thread) => thread.id === activeThreadId) ?? MESSAGE_THREADS[0] ?? null,
    [activeThreadId],
  );
  const activeMessages = activeThread ? (messagesByThread[activeThread.id] ?? []) : [];

  const selectThread = useCallback((id: string) => {
    setActiveThreadId(id);
    setMobileView("thread");
  }, []);

  const sendMessage = useCallback(() => {
    const trimmed = draft.trim();
    const threadId = activeThread?.id;
    if (!trimmed || !threadId) return;

    // Cancel any in-flight simulated typing/reply so replies never overlap.
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    setTypingThreadId(null);

    idCounterRef.current += 1;
    const outgoingId = `local-${threadId}-${idCounterRef.current}`;
    setMessagesByThread((prev) => ({
      ...prev,
      [threadId]: [...(prev[threadId] ?? []), { id: outgoingId, from: "coach", text: trimmed, timeLabel: "Just now" }],
    }));
    setDraft("");

    const typingTimer = setTimeout(() => {
      setTypingThreadId(threadId);
      const replyTimer = setTimeout(() => {
        setTypingThreadId(null);
        const replyText = AUTO_REPLIES[replyIndexRef.current % AUTO_REPLIES.length] ?? AUTO_REPLIES[0]!;
        replyIndexRef.current += 1;
        idCounterRef.current += 1;
        const replyId = `auto-${threadId}-${idCounterRef.current}`;
        setMessagesByThread((prev) => ({
          ...prev,
          [threadId]: [...(prev[threadId] ?? []), { id: replyId, from: "client", text: replyText, timeLabel: "Just now" }],
        }));
      }, 1400);
      timersRef.current.push(replyTimer);
    }, 700);
    timersRef.current.push(typingTimer);
  }, [draft, activeThread]);

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  return (
    <div>
      <p className="mb-3 flex items-center gap-1.5 text-xs text-text-muted">
        <MessageSquareText size={13} aria-hidden />
        Simulated inbox — replies are canned, not real clients.
      </p>
      <div className="flex h-[540px] overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div
          className={`${
            mobileView === "thread" ? "hidden" : "flex"
          } w-full shrink-0 flex-col overflow-y-auto border-border-soft md:flex md:w-72 md:border-r`}
        >
          {MESSAGE_THREADS.map((thread) => {
            const isActive = thread.id === activeThread?.id;
            return (
              <button
                key={thread.id}
                type="button"
                onClick={() => selectThread(thread.id)}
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
                    {thread.unread ? (
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-text-muted">{thread.preview}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className={`${mobileView === "list" ? "hidden" : "flex"} min-w-0 flex-1 flex-col md:flex`}>
          {activeThread ? (
            <>
              <div className="flex items-center gap-2 border-b border-border-soft px-4 py-3">
                <button
                  type="button"
                  onClick={() => setMobileView("list")}
                  aria-label="Back to threads"
                  className="rounded-lg p-1 text-text-muted hover:bg-surface-muted md:hidden"
                >
                  <ArrowLeft size={16} />
                </button>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[12px] font-bold text-text-secondary">
                  {activeThread.clientName.slice(0, 1)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-text-primary">
                    {activeThread.clientName}
                  </p>
                  <p className="text-[11px] text-text-muted">Simulated conversation</p>
                </div>
              </div>

              <div ref={scrollRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
                {activeMessages.map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))}
                {typingThreadId === activeThread.id ? (
                  <TypingBubble clientName={activeThread.clientName} />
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
                  className="h-9 w-full flex-1 rounded-lg border border-border-soft bg-surface-muted px-3 text-[13px] text-text-primary outline-none placeholder:text-text-muted focus:border-primary/60"
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={!draft.trim()}
                  aria-label="Send message"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send size={15} />
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shell: banner + tabs                                                */
/* ------------------------------------------------------------------ */

type SandboxTab = "overview" | "simulator" | "clients" | "messages" | "payouts";

const TABS: { key: SandboxTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "simulator", label: "Revenue simulator" },
  { key: "clients", label: "Clients" },
  { key: "messages", label: "Messages" },
  { key: "payouts", label: "Payouts" },
];

function renderPanel(tab: SandboxTab): ReactNode {
  switch (tab) {
    case "overview":
      return <OverviewPanel />;
    case "simulator":
      return <RevenueSimulatorPanel />;
    case "clients":
      return <ClientsPanel />;
    case "messages":
      return <MessagesPanel />;
    case "payouts":
      return <PayoutsPanel />;
    default:
      return null;
  }
}

export function CoachDashboardSandbox() {
  const [tab, setTab] = useState<SandboxTab>("overview");

  return (
    <div className="min-h-screen bg-bg text-text-primary">
      <div className="sticky top-0 z-40 border-b border-amber-500/30 bg-amber-500/10 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 sm:text-sm">
            <AlertTriangle size={14} aria-hidden className="shrink-0" />
            <span>DEMO — simulated data. Nothing on this page is real.</span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/coaching/applications"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/10 sm:text-sm"
            >
              <ArrowLeft size={13} aria-hidden />
              Back to application
            </Link>
            <Link
              href="/coaching/applications"
              className="inline-flex items-center rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black transition hover:bg-primary-bright sm:text-sm"
            >
              Apply to coach
            </Link>
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-primary"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Coach dashboard demo
          </p>
          <h1
            className="mt-2 text-2xl font-bold tracking-[-0.02em] text-balance text-text-primary sm:text-3xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            This is what running your business on FitFo looks like
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-pretty text-text-secondary">
            Every number, client, and message below is fake and only exists so you can click
            around. Nothing here is saved, sent, or connected to a real account.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Coach dashboard demo sections"
          className="mb-6 flex gap-1 overflow-x-auto border-b border-border-soft pb-px"
        >
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`sandbox-tab-${t.key}`}
              aria-selected={tab === t.key}
              aria-controls={`sandbox-tabpanel-${t.key}`}
              onClick={() => setTab(t.key)}
              className={`shrink-0 border-b-2 px-3.5 py-2.5 text-sm font-semibold transition ${
                tab === t.key
                  ? "border-primary text-text-primary"
                  : "border-transparent text-text-muted hover:text-text-secondary"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`sandbox-tabpanel-${tab}`} aria-labelledby={`sandbox-tab-${tab}`}>
          {renderPanel(tab)}
        </div>
      </main>
    </div>
  );
}
