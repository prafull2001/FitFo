"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  DollarSign,
  Link2,
  Loader2,
  Plus,
  TrendingUp,
  Users,
  Video,
} from "lucide-react";

import {
  createCoachingReferralLink,
  fetchCoachingReferralDashboard,
  type CoachingReferralDashboard,
  type CoachingReferralLink,
} from "@/lib/coachingApi";
import {
  ReferralArrDonut,
  ReferralFunnelChart,
  ReferralLinkPerformanceChart,
  ReferralTimelineChart,
} from "./ReferralAnalyticsCharts";

const LOCAL_LINKS_KEY = "fitfo.coaching_referral_link_codes";

function formatMoney(cents: number, currency = "usd"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function readSavedCodes(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_LINKS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((c) => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function saveCode(code: string): void {
  const existing = readSavedCodes();
  if (existing.includes(code)) return;
  try {
    window.localStorage.setItem(LOCAL_LINKS_KEY, JSON.stringify([code, ...existing].slice(0, 50)));
  } catch {
    /* ignore */
  }
}

function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={
        accent
          ? "rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-primary/5 to-transparent p-5"
          : "rounded-2xl border border-border-soft bg-surface p-5"
      }
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p
        className={
          accent
            ? "mt-2 text-3xl font-bold tabular-nums tracking-tight text-primary"
            : "mt-2 text-2xl font-semibold tabular-nums tracking-tight text-text-primary"
        }
      >
        {value}
      </p>
      {sub ? <p className="mt-1.5 text-sm text-text-muted">{sub}</p> : null}
    </div>
  );
}

function LinkRow({ link }: { link: CoachingReferralLink }) {
  const [copied, setCopied] = useState(false);
  const stats = link.stats;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy your link:", link.url);
    }
  };

  return (
    <article className="rounded-2xl border border-border-soft bg-surface p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Video size={16} className="shrink-0 text-primary" />
            <span className="truncate">{link.label}</span>
          </div>
          <p className="mt-1 text-sm text-text-muted">
            @{link.coach_handle} · <span className="font-mono text-text-secondary">{link.code}</span>
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 truncate rounded-xl border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-secondary">
              {link.url}
            </div>
            <button
              type="button"
              onClick={copy}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-black transition hover:bg-primary-bright"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:w-[520px] lg:grid-cols-6">
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Clicks</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.clicks ?? 0}</p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Signups</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.signups ?? 0}</p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Payments</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.payments ?? 0}</p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Active</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.active_subscribers ?? 0}</p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">ARR</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {formatMoney(stats?.arr_cents ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-primary/25 bg-primary/10 px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-primary/80">Your 70%</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-primary">
              {formatMoney(stats?.your_cut_cents ?? 0)}
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}

export function ReferralDashboard({
  embedded = false,
  defaultCoachHandle = "",
  defaultCreatorName = "",
  defaultCreatorEmail = "",
}: {
  embedded?: boolean;
  defaultCoachHandle?: string;
  defaultCreatorName?: string;
  defaultCreatorEmail?: string;
} = {}) {
  const [email, setEmail] = useState(defaultCreatorEmail);
  const [dashboard, setDashboard] = useState<CoachingReferralDashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [label, setLabel] = useState("");
  const [creatorName, setCreatorName] = useState(defaultCreatorName);
  const [coachHandle, setCoachHandle] = useState(defaultCoachHandle);
  const [createEmail, setCreateEmail] = useState(defaultCreatorEmail);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdLink, setCreatedLink] = useState<CoachingReferralLink | null>(null);

  const loadDashboard = useCallback(async (creatorEmail: string) => {
    const trimmed = creatorEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Enter your email to see your links and earnings.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCoachingReferralDashboard(trimmed);
      setDashboard(data);
      try {
        window.localStorage.setItem("fitfo.coaching_referral_email", trimmed);
      } catch {
        /* ignore */
      }
    } catch (e) {
      setDashboard(null);
      setError(e instanceof Error ? e.message : "Could not load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (embedded) {
      setCoachHandle(defaultCoachHandle);
      setCreatorName(defaultCreatorName);
      if (defaultCreatorEmail) {
        setEmail(defaultCreatorEmail);
        setCreateEmail(defaultCreatorEmail);
        void loadDashboard(defaultCreatorEmail);
      }
      return;
    }
    try {
      const saved = window.localStorage.getItem("fitfo.coaching_referral_email");
      if (saved) {
        setEmail(saved);
        setCreateEmail(saved);
        void loadDashboard(saved);
      }
    } catch {
      /* ignore */
    }
  }, [
    embedded,
    defaultCoachHandle,
    defaultCreatorName,
    defaultCreatorEmail,
    loadDashboard,
  ]);

  const exampleEarnings = useMemo(() => {
    const subs = 15;
    const mrr = 10_000;
    const arr = subs * mrr * 12;
    const cut = Math.floor((arr * 7000) / 10_000);
    return { subs, arr, cut };
  }, []);

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    setCreatedLink(null);
    try {
      const link = await createCoachingReferralLink({
        label,
        creator_name: creatorName,
        coach_handle: coachHandle,
        creator_email: createEmail || email || undefined,
      });
      saveCode(link.code);
      setCreatedLink(link);
      setLabel("");
      const lookupEmail = (createEmail || email).trim().toLowerCase();
      if (lookupEmail) {
        await loadDashboard(lookupEmail);
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create link.");
    } finally {
      setCreating(false);
    }
  };

  const totals = dashboard?.totals;

  return (
    <div className={embedded ? "w-full" : "mx-auto w-full max-w-5xl px-4 py-10 sm:px-6"}>
      <header className={embedded ? "mb-6" : "mb-10"}>
        {!embedded ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-primary">
            <TrendingUp size={14} />
            Coaching referrals
          </div>
        ) : null}
        <h1
          className={
            embedded
              ? "text-xl font-bold tracking-tight text-text-primary"
              : "mt-4 text-3xl font-bold tracking-tight text-text-primary sm:text-4xl"
          }
        >
          Track what each post earns you
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">
          Create a link for every video or story you post. When someone joins through it,
          you see the ARR it brought in — and{" "}
          <span className="font-semibold text-text-primary">your 70% cut</span> in real time.
          {!embedded ? (
            <>
              {" "}
              Fifteen signups at $100/mo is{" "}
              <span className="font-semibold text-primary">{formatMoney(exampleEarnings.cut)}/yr</span>{" "}
              in your pocket.
            </>
          ) : null}
        </p>
      </header>

      <section className="mb-10 rounded-2xl border border-border-soft bg-surface p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <Plus size={16} className="text-primary" />
          Create a trackable link
        </div>
        <p className="mt-1 text-sm text-text-muted">
          Name the post (e.g. &quot;IG Reel — leg day tips&quot;), pick the coach page, and share the link in your bio or caption.
        </p>

        <form onSubmit={onCreate} className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium text-text-muted">Post / video name</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="IG Reel — why I switched to FitFo coaching"
              required
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-text-muted">Your name</span>
            <input
              value={creatorName}
              onChange={(e) => setCreatorName(e.target.value)}
              placeholder="Jacob"
              required
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-text-muted">Coach page handle</span>
            <input
              value={coachHandle}
              onChange={(e) => setCoachHandle(e.target.value)}
              placeholder="jacob"
              required
              readOnly={embedded && Boolean(defaultCoachHandle)}
              className={`mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50 ${
                embedded && defaultCoachHandle ? "opacity-80" : ""
              }`}
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium text-text-muted">Your email (to view stats later)</span>
            <input
              type="email"
              value={createEmail}
              onChange={(e) => setCreateEmail(e.target.value)}
              placeholder="you@email.com"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </label>

          {createError ? (
            <p className="text-sm text-red-400 sm:col-span-2">{createError}</p>
          ) : null}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
            >
              {creating ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}
              Create referral link
            </button>
          </div>
        </form>

        {createdLink ? (
          <div className="mt-5 rounded-xl border border-primary/25 bg-primary/5 p-4">
            <p className="text-sm font-semibold text-text-primary">Link created — drop this in your post</p>
            <p className="mt-1 break-all font-mono text-sm text-primary">{createdLink.url}</p>
          </div>
        ) : null}
      </section>

      {!embedded ? (
        <section className="mb-8 rounded-2xl border border-border-soft bg-surface p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <label className="block min-w-0 flex-1">
              <span className="text-xs font-medium text-text-muted">View your dashboard</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@email.com"
                className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadDashboard(email)}
              disabled={loading}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-border-soft px-5 text-sm font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary disabled:opacity-60"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
              Load earnings
            </button>
          </div>
          {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
        </section>
      ) : error ? (
        <p className="mb-6 text-sm text-red-400">{error}</p>
      ) : null}

      {totals ? (
        <>
          <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
            <DollarSign size={16} className="text-primary" />
            Performance overview
          </div>
          <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Link clicks"
              value={String(totals.clicks)}
              sub="Storefront visits with your ?ref="
              accent={false}
            />
            <StatCard
              label="Payments"
              value={String(totals.payments)}
              sub={formatMoney(totals.payment_volume_cents) + " collected"}
            />
            <StatCard
              label="Your annual cut (70%)"
              value={formatMoney(totals.your_cut_cents)}
              sub="What these posts pay you per year"
              accent
            />
            <StatCard
              label="Total ARR driven"
              value={formatMoney(totals.arr_cents)}
              sub="Annual recurring revenue from your links"
            />
            <StatCard
              label="Active subscribers"
              value={String(totals.active_subscribers)}
              sub={`${totals.signups} signups · ${totals.link_count} links`}
            />
            <StatCard
              label="Monthly recurring"
              value={formatMoney(totals.mrr_cents)}
              sub="MRR from attributed subscribers"
            />
          </div>

          {dashboard?.funnel && dashboard.timeseries ? (
            <div className="mb-8 grid gap-4 xl:grid-cols-2">
              <ReferralFunnelChart
                clicks={dashboard.funnel.clicks}
                signups={dashboard.funnel.signups}
                payments={dashboard.funnel.payments}
                clickToSignupPct={dashboard.funnel.click_to_signup_pct}
                signupToPaymentPct={dashboard.funnel.signup_to_payment_pct}
              />
              <ReferralTimelineChart series={dashboard.timeseries} />
            </div>
          ) : null}

          {dashboard?.links.length ? (
            <div className="mb-8 grid gap-4 xl:grid-cols-2">
              <ReferralLinkPerformanceChart links={dashboard.links} />
              <ReferralArrDonut links={dashboard.links} />
            </div>
          ) : null}

          <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Users size={16} className="text-primary" />
            Per-post breakdown
          </div>
          <div className="space-y-4">
            {dashboard?.links.length ? (
              dashboard.links.map((link) => <LinkRow key={link.id} link={link} />)
            ) : (
              <p className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-text-muted">
                No links yet for this email. Create one above and share it in your next post.
              </p>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
