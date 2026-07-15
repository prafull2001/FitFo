"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  DollarSign,
  Download,
  Link2,
  Loader2,
  List,
  Plus,
  TrendingUp,
  Users,
  Video,
} from "lucide-react";

import {
  createCoachingReferralLink,
  fetchCoachingReferralDashboard,
  fetchReferralCoachOptions,
  PUBLIC_REFERRAL_PAYOUT_CENTS,
  referralMasterCsvUrl,
  referralPayoutCsvUrl,
  type CoachingReferralDashboard,
  type CoachingReferralLink,
  type PublicCoachListItem,
  type ReferralCsvPeriod,
} from "@/lib/coachingApi";
import {
  ReferralArrDonut,
  ReferralFunnelChart,
  ReferralLinkPerformanceChart,
  ReferralTimelineChart,
} from "./ReferralAnalyticsCharts";
import { ReferralBehaviorCharts } from "./ReferralBehaviorCharts";
import { ReferralCsvExportModal } from "./ReferralCsvExportModal";
import { ReferralInteractionsPanel } from "./ReferralInteractionsPanel";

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
          ? "rounded-xl border border-primary/30 bg-linear-to-br from-primary/15 via-primary/5 to-transparent px-3.5 py-3"
          : "rounded-xl border border-border-soft bg-surface px-3.5 py-3"
      }
    >
      <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p
        className={
          accent
            ? "mt-1 text-xl font-bold tabular-nums tracking-tight text-primary"
            : "mt-1 text-lg font-semibold tabular-nums tracking-tight text-text-primary"
        }
      >
        {value}
      </p>
      {sub ? <p className="mt-0.5 text-[11px] text-text-muted">{sub}</p> : null}
    </div>
  );
}

function formatFlatPayout(count: number): string {
  return formatMoney(count * PUBLIC_REFERRAL_PAYOUT_CENTS);
}

function formatStepDate(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function CopyableLinkStrip({
  link,
  sublabel,
}: {
  link: CoachingReferralLink;
  sublabel?: string;
}) {
  const [copied, setCopied] = useState(false);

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
    <div className="rounded-lg border border-border-soft bg-surface-muted p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-text-primary">{link.label}</p>
          <p className="mt-0.5 truncate font-mono text-[11px] text-primary">{link.url}</p>
        </div>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-semibold text-black transition hover:bg-primary-bright"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function ReferralLinksFooter({
  title,
  description,
  ownLinks,
  partnerLinks,
}: {
  title: string;
  description: string;
  ownLinks: CoachingReferralLink[];
  partnerLinks?: CoachingReferralLink[];
}) {
  const hasPartner = Boolean(partnerLinks?.length);

  if (!ownLinks.length && !hasPartner) {
    return (
      <section className="rounded-xl border border-border-soft bg-surface p-4">
        <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-text-primary">
          <Link2 size={15} className="text-primary" />
          {title}
        </div>
        <p className="text-[12px] text-text-muted">{description}</p>
        <p className="mt-3 rounded-lg border border-dashed border-border-soft px-3 py-4 text-center text-[12px] text-text-muted">
          No links yet. Tap New link to create one.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-4">
      <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-text-primary">
        <Link2 size={15} className="text-primary" />
        {title}
      </div>
      <p className="mb-3 text-[12px] text-text-muted">{description}</p>

      {ownLinks.length ? (
        <div className="space-y-3">
          {hasPartner ? (
            <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Your links
            </p>
          ) : null}
          {ownLinks.map((link) => (
            <CopyableLinkStrip key={link.id} link={link} />
          ))}
        </div>
      ) : null}

      {hasPartner ? (
        <div className={ownLinks.length ? "mt-6 space-y-3" : "space-y-3"}>
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Other creators&apos; links
          </p>
          {partnerLinks!.map((link) => (
            <CopyableLinkStrip
              key={link.id}
              link={link}
              sublabel={`${link.creator_name}${link.creator_email ? ` · ${link.creator_email}` : ""} · ${link.code}`}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function PublicLinkRow({ link }: { link: CoachingReferralLink }) {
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

        <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4 lg:w-[360px]">
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Clicks</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.clicks ?? 0}</p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Conversions</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{stats?.payments ?? 0}</p>
          </div>
          <div className="rounded-xl border border-primary/25 bg-primary/10 px-3 py-2.5 text-center sm:col-span-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-primary/80">Earned @ $20</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-primary">
              {formatFlatPayout(stats?.payments ?? 0)}
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}

function LinkRow({
  link,
  cutLabel = "Your 70%",
}: {
  link: CoachingReferralLink;
  cutLabel?: string;
}) {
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
            <p className="text-[10px] font-medium uppercase tracking-wide text-primary/80">{cutLabel}</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-primary">
              {formatMoney(stats?.your_cut_cents ?? 0)}
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}

function PartnerLinkRow({ link }: { link: CoachingReferralLink }) {
  const [copied, setCopied] = useState(false);
  const stats = link.stats;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy link:", link.url);
    }
  };

  return (
    <article className="rounded-2xl border border-border-soft bg-surface p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
            <Users size={16} className="shrink-0 text-primary" />
            <span className="truncate">{link.creator_name}</span>
            <span className="rounded-full border border-border-soft bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-text-muted">
              Creator
            </span>
          </div>
          <p className="mt-1 text-sm text-text-muted">
            {link.label} · <span className="font-mono text-text-secondary">{link.code}</span>
          </p>
          {link.creator_email ? (
            <p className="mt-1 text-xs text-text-muted">{link.creator_email}</p>
          ) : null}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 truncate rounded-xl border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-secondary">
              {link.url}
            </div>
            <button
              type="button"
              onClick={copy}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:w-[420px] lg:grid-cols-5">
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
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">ARR</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {formatMoney(stats?.arr_cents ?? 0)}
            </p>
          </div>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Creator 70%</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {formatMoney(stats?.your_cut_cents ?? 0)}
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}

function TotalsGrid({
  totals,
  accentCut = true,
  showCut = true,
}: {
  totals: CoachingReferralDashboard["totals"];
  accentCut?: boolean;
  showCut?: boolean;
}) {
  return (
    <div className={`grid gap-2.5 sm:grid-cols-2 ${showCut ? "lg:grid-cols-3 xl:grid-cols-6" : "lg:grid-cols-2 xl:grid-cols-5"}`}>
      <StatCard
        label="Link clicks"
        value={String(totals.clicks)}
        sub="Storefront visits with ?ref="
      />
      <StatCard
        label="Payments"
        value={String(totals.payments)}
        sub={formatMoney(totals.payment_volume_cents) + " collected"}
      />
      {showCut ? (
        <StatCard
          label={accentCut ? "Your annual cut (70%)" : "Creator earnings (70%)"}
          value={formatMoney(totals.your_cut_cents)}
          sub={accentCut ? "What these posts pay you per year" : "Paid to the link creator"}
          accent={accentCut}
        />
      ) : null}
      <StatCard
        label="Total ARR driven"
        value={formatMoney(totals.arr_cents)}
        sub="Annual recurring revenue from these links"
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
  const [coaches, setCoaches] = useState<PublicCoachListItem[]>([]);
  const [coachesLoading, setCoachesLoading] = useState(false);
  const [scopeLinks, setScopeLinks] = useState<CoachingReferralLink[]>([]);
  const [selectedScope, setSelectedScope] = useState<"all" | string>("all");
  const [csvModal, setCsvModal] = useState<"payout" | "master" | null>(null);
  const [interactionsOpen, setInteractionsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(!embedded);

  const loadCreatorDashboard = useCallback(
    async (creatorEmail: string, linkId?: string) => {
      const trimmed = creatorEmail.trim().toLowerCase();
      if (!trimmed || !trimmed.includes("@")) {
        setError("Enter your email to see your links and earnings.");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const data = await fetchCoachingReferralDashboard({
          creatorEmail: trimmed,
          linkId: linkId && linkId !== "all" ? linkId : undefined,
        });
        setDashboard(data);
        if (!linkId || linkId === "all") {
          setScopeLinks(data.links ?? []);
          setSelectedScope("all");
        }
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
    },
    [],
  );

  const loadCoachDashboard = useCallback(
    async (handle: string, viewerEmail: string, linkId?: string) => {
      const trimmedHandle = handle.trim().toLowerCase();
      const trimmedEmail = viewerEmail.trim().toLowerCase();
      if (!trimmedHandle) {
        setError("Coach page not found.");
        return;
      }
      if (!trimmedEmail || !trimmedEmail.includes("@")) {
        setError("Sign in to view referral stats for your coaching page.");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const data = await fetchCoachingReferralDashboard({
          coachHandle: trimmedHandle,
          viewerEmail: trimmedEmail,
          linkId: linkId && linkId !== "all" ? linkId : undefined,
        });
        setDashboard(data);
        if (!linkId || linkId === "all") {
          setScopeLinks([...(data.links ?? []), ...(data.partner_links ?? [])]);
          setSelectedScope("all");
        }
      } catch (e) {
        setDashboard(null);
        setError(e instanceof Error ? e.message : "Could not load dashboard.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const reloadScopedDashboard = useCallback(
    (scope: "all" | string) => {
      const lookupEmail = (createEmail || email).trim().toLowerCase();
      if (embedded && defaultCoachHandle && lookupEmail) {
        void loadCoachDashboard(
          defaultCoachHandle,
          lookupEmail,
          scope === "all" ? undefined : scope,
        );
      } else if (lookupEmail) {
        void loadCreatorDashboard(lookupEmail, scope === "all" ? undefined : scope);
      }
    },
    [
      createEmail,
      defaultCoachHandle,
      email,
      embedded,
      loadCoachDashboard,
      loadCreatorDashboard,
    ],
  );

  const handleScopeChange = (scope: "all" | string) => {
    setSelectedScope(scope);
    reloadScopedDashboard(scope);
  };

  useEffect(() => {
    let cancelled = false;
    setCoachesLoading(true);
    void fetchReferralCoachOptions()
      .then((rows) => {
        if (!cancelled) setCoaches(rows.filter((c) => c.handle));
      })
      .catch(() => {
        if (!cancelled) setCoaches([]);
      })
      .finally(() => {
        if (!cancelled) setCoachesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (embedded) {
      setCoachHandle(defaultCoachHandle);
      setCreatorName(defaultCreatorName);
      if (defaultCreatorEmail && defaultCoachHandle) {
        setEmail(defaultCreatorEmail);
        setCreateEmail(defaultCreatorEmail);
        void loadCoachDashboard(defaultCoachHandle, defaultCreatorEmail);
      }
      return;
    }
    try {
      const saved = window.localStorage.getItem("fitfo.coaching_referral_email");
      if (saved) {
        setEmail(saved);
        setCreateEmail(saved);
        void loadCreatorDashboard(saved);
      }
    } catch {
      /* ignore */
    }
  }, [
    embedded,
    defaultCoachHandle,
    defaultCreatorName,
    defaultCreatorEmail,
    loadCoachDashboard,
    loadCreatorDashboard,
  ]);

  const coachOptions = useMemo(() => {
    return [...coaches].sort((a, b) => {
      const left = (a.brand_name || a.name || a.handle || "").toLowerCase();
      const right = (b.brand_name || b.name || b.handle || "").toLowerCase();
      return left.localeCompare(right);
    });
  }, [coaches]);

  const selectedCoachLabel = useMemo(() => {
    const match = coachOptions.find((c) => c.handle === coachHandle);
    if (!match) return coachHandle ? `@${coachHandle}` : "Select a coach page";
    const name = match.brand_name || match.name || match.handle;
    return `${name} (@${match.handle})`;
  }, [coachHandle, coachOptions]);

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
      if (embedded) setCreateOpen(false);
      const lookupEmail = (createEmail || email).trim().toLowerCase();
      if (embedded && defaultCoachHandle && lookupEmail) {
        await loadCoachDashboard(defaultCoachHandle, lookupEmail, selectedScope === "all" ? undefined : selectedScope);
      } else if (lookupEmail) {
        await loadCreatorDashboard(lookupEmail, selectedScope === "all" ? undefined : selectedScope);
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create link.");
    } finally {
      setCreating(false);
    }
  };

  const totals = dashboard?.totals;
  const ownTotals = dashboard?.own_totals;
  const partnerTotals = dashboard?.partner_totals;
  const isCoachView = dashboard?.view === "coach";
  const isPublicView = !embedded && !isCoachView;
  const isScopedLink = selectedScope !== "all";
  const showCoachSplit = isCoachView && !isScopedLink;
  const coachHandleLocked = embedded && Boolean(defaultCoachHandle);
  const converters = dashboard?.converters ?? [];
  const conversionCount = converters.length || totals?.payments || 0;
  const exportEmail = (email || dashboard?.creator_email || dashboard?.viewer_email || "").trim().toLowerCase();
  const selectedScopeLabel =
    selectedScope === "all"
      ? "All links"
      : scopeLinks.find((l) => l.id === selectedScope)?.label || "Selected link";

  const interactionsFetchInput = useMemo(() => {
    if (!exportEmail || !dashboard) return null;
    const linkId = selectedScope === "all" ? undefined : selectedScope;
    if (isCoachView && (defaultCoachHandle || coachHandle)) {
      return {
        coachHandle: defaultCoachHandle || coachHandle,
        viewerEmail: exportEmail,
        linkId,
      };
    }
    return { creatorEmail: exportEmail, linkId };
  }, [
    coachHandle,
    dashboard,
    defaultCoachHandle,
    exportEmail,
    isCoachView,
    selectedScope,
  ]);

  const footerLinks = useMemo(() => {
    if (!dashboard) {
      return { own: [] as CoachingReferralLink[], partner: [] as CoachingReferralLink[] };
    }

    const allOwn = dashboard.links ?? [];
    const allPartner = dashboard.partner_links ?? [];

    if (selectedScope !== "all") {
      const scoped =
        scopeLinks.find((l) => l.id === selectedScope) ??
        [...allOwn, ...allPartner].find((l) => l.id === selectedScope);
      if (!scoped) return { own: [], partner: [] };
      const isPartner =
        allPartner.some((l) => l.id === scoped.id) &&
        !(allOwn.some((l) => l.id === scoped.id));
      return isPartner ? { own: [], partner: [scoped] } : { own: [scoped], partner: [] };
    }

    if (showCoachSplit) {
      return { own: allOwn, partner: allPartner };
    }

    return { own: allOwn, partner: [] };
  }, [dashboard, scopeLinks, selectedScope, showCoachSplit]);

  const footerTitle = isScopedLink
    ? "Your link"
    : showCoachSplit
      ? "All your referral links"
      : isCoachView
        ? "Your referral links"
        : "Your referral links";

  const footerDescription = isScopedLink
    ? `Copy and share this trackable URL for ${selectedScopeLabel}.`
    : showCoachSplit
      ? "Every link below is ready to copy into a post, bio, or caption."
      : "Every link you created is listed below — copy and paste into your posts.";

  const downloadCsv = (kind: "payout" | "master", period: ReferralCsvPeriod) => {
    if (!exportEmail) return;
    const linkId = selectedScope === "all" ? undefined : selectedScope;
    const url =
      kind === "payout"
        ? referralPayoutCsvUrl(exportEmail, { days: period, linkId })
        : isCoachView
          ? referralMasterCsvUrl({
              coachHandle: defaultCoachHandle || coachHandle,
              viewerEmail: exportEmail,
              days: period,
              linkId,
            })
          : referralMasterCsvUrl({ creatorEmail: exportEmail, days: period, linkId });
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className={embedded ? "w-full space-y-4" : "mx-auto w-full max-w-5xl space-y-6 px-4 py-10 sm:px-6"}>
      <header>
        {!embedded ? (
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-primary">
            <TrendingUp size={14} />
            Coaching referrals · Beta
          </div>
        ) : null}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1
              className={
                embedded
                  ? "text-lg font-bold tracking-tight text-text-primary"
                  : "text-3xl font-bold tracking-tight text-text-primary sm:text-4xl"
              }
            >
              {embedded ? "Referrals" : "Track what each post earns you"}
            </h1>
            {!embedded ? (
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-muted">
                Create a link for every video or story you post. Each paid conversion through your
                link earns <span className="font-semibold text-primary">$20</span> during the beta
                program. Export your CSV to get paid.
              </p>
            ) : (
              <p className="mt-0.5 text-[12px] text-text-muted">
                ~70% of ARR from links to @{defaultCoachHandle || coachHandle}
              </p>
            )}
          </div>
          {embedded ? (
            <button
              type="button"
              onClick={() => setCreateOpen((v) => !v)}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-black transition hover:bg-primary-bright"
            >
              <Plus size={15} />
              {createOpen ? "Close" : "New link"}
            </button>
          ) : null}
        </div>
        {isPublicView ? (
          <div className="mt-4 max-w-2xl rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-text-secondary">
            <span className="font-semibold text-text-primary">Beta program.</span> Referral payouts
            are tracked here but not sent automatically yet. At least{" "}
            <span className="font-semibold text-text-primary">3 paid conversions</span> are required
            for payouts. Email{" "}
            <a href="mailto:support@fitfo.app" className="font-medium text-primary hover:underline">
              support@fitfo.app
            </a>{" "}
            to enroll and start earning. A payout CSV export is required to receive payment from FitFo.
          </div>
        ) : null}
      </header>

      {createOpen ? (
        <section className="rounded-xl border border-border-soft bg-surface p-3.5 sm:p-4">
          {!embedded ? (
            <>
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Plus size={16} className="text-primary" />
                Create a trackable link
              </div>
              <p className="mt-1 text-sm text-text-muted">
                Name the post, pick the coach page, and share the link.
              </p>
            </>
          ) : (
            <p className="mb-2.5 text-[12px] font-medium text-text-secondary">
              Name this post, then paste the link in your bio or caption.
            </p>
          )}

          <form
            onSubmit={onCreate}
            className={embedded ? "grid gap-2.5" : "mt-5 grid gap-4 sm:grid-cols-2"}
          >
            <label className={embedded ? "block" : "block sm:col-span-2"}>
              <span className="text-[11px] font-medium text-text-muted">Post / video name</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="IG Reel — leg day tips"
                required
                className="mt-1 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50"
              />
            </label>
            {!embedded ? (
              <>
                <label className="block">
                  <span className="text-[11px] font-medium text-text-muted">Your name</span>
                  <input
                    value={creatorName}
                    onChange={(e) => setCreatorName(e.target.value)}
                    placeholder="Jacob"
                    required
                    className="mt-1 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-text-muted">Coach page</span>
                  <select
                    value={coachHandle}
                    onChange={(e) => setCoachHandle(e.target.value)}
                    required
                    disabled={coachHandleLocked || coachesLoading || coachOptions.length === 0}
                    className={`mt-1 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-70 ${
                      coachHandleLocked ? "cursor-default" : ""
                    }`}
                  >
                    {!coachHandle ? (
                      <option value="">
                        {coachesLoading ? "Loading coaches…" : "Select a coach page"}
                      </option>
                    ) : null}
                    {coachHandle &&
                    !coachOptions.some((c) => c.handle === coachHandle) ? (
                      <option value={coachHandle}>{selectedCoachLabel}</option>
                    ) : null}
                    {coachOptions.map((coach) => (
                      <option key={coach.id} value={coach.handle ?? ""}>
                        {(coach.brand_name || coach.name || coach.handle) ?? "Coach"} (@
                        {coach.handle})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-[11px] font-medium text-text-muted">
                    Your email (to view stats later)
                  </span>
                  <input
                    type="email"
                    value={createEmail}
                    onChange={(e) => setCreateEmail(e.target.value)}
                    placeholder="you@email.com"
                    className="mt-1 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50"
                  />
                </label>
              </>
            ) : null}

            {createError ? (
              <p className="text-sm text-red-400 sm:col-span-2">{createError}</p>
            ) : null}

            <div className={embedded ? "" : "sm:col-span-2"}>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
              >
                {creating ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}
                Create link
              </button>
            </div>
          </form>

          {createdLink ? (
            <div className="mt-3 flex flex-col gap-2 rounded-lg border border-primary/25 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 break-all font-mono text-[12px] text-primary">{createdLink.url}</p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(createdLink.url);
                  } catch {
                    window.prompt("Copy your link:", createdLink.url);
                  }
                }}
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-semibold text-black"
              >
                <Copy size={13} />
                Copy
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {!embedded ? (
        <section className="rounded-xl border border-border-soft bg-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="block min-w-0 flex-1">
              <span className="text-[11px] font-medium text-text-muted">View your dashboard</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@email.com"
                className="mt-1 w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadCreatorDashboard(email)}
              disabled={loading}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-border-soft px-4 text-[13px] font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary disabled:opacity-60"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
              Load earnings
            </button>
          </div>
          {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
        </section>
      ) : error ? (
        <p className="text-sm text-red-400">{error}</p>
      ) : null}

      {totals ? (
        <>
          {scopeLinks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleScopeChange("all")}
                disabled={loading}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                  selectedScope === "all"
                    ? "bg-primary text-black"
                    : "border border-border-soft bg-surface-muted text-text-secondary hover:border-primary/40 hover:text-primary"
                }`}
              >
                All links
              </button>
              {scopeLinks.map((link) => (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => handleScopeChange(link.id)}
                  disabled={loading}
                  className={`max-w-[10rem] truncate rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                    selectedScope === link.id
                      ? "bg-primary text-black"
                      : "border border-border-soft bg-surface-muted text-text-secondary hover:border-primary/40 hover:text-primary"
                  }`}
                  title={link.label}
                >
                  {link.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-text-primary">
              <DollarSign size={15} className="text-primary" />
              {isCoachView
                ? isScopedLink
                  ? selectedScopeLabel
                  : "All referrals to your page"
                : isPublicView
                  ? isScopedLink
                    ? selectedScopeLabel
                    : "Your referral earnings"
                  : "Performance overview"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {exportEmail && interactionsFetchInput ? (
                <button
                  type="button"
                  onClick={() => setInteractionsOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft px-3 text-[12px] font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
                >
                  <List size={14} />
                  Clicks
                </button>
              ) : null}
              {isPublicView && exportEmail ? (
                <button
                  type="button"
                  onClick={() => setCsvModal("payout")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-[12px] font-semibold text-primary transition hover:bg-primary/15"
                >
                  <Download size={14} />
                  Payout CSV
                </button>
              ) : null}
              {exportEmail && (isPublicView || (isCoachView && defaultCoachHandle)) ? (
                <button
                  type="button"
                  onClick={() => setCsvModal("master")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft px-3 text-[12px] font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
                >
                  <Download size={14} />
                  CSV
                </button>
              ) : null}
            </div>
          </div>

          {isPublicView ? (
            <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Paid conversions"
                value={String(conversionCount)}
                sub="$20 each during beta"
                accent
              />
              <StatCard
                label="Total owed"
                value={formatFlatPayout(conversionCount)}
                sub="Submit CSV to get paid"
              />
              <StatCard label="Link clicks" value={String(totals.clicks)} sub="Storefront visits" />
              <StatCard
                label="Links tracked"
                value={String(totals.link_count)}
                sub={`${totals.signups} signups started`}
              />
            </div>
          ) : (
            <TotalsGrid totals={totals} accentCut={isCoachView ? false : !isPublicView} showCut={!isCoachView && !isPublicView} />
          )}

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

          {dashboard?.analytics ? (
            <ReferralBehaviorCharts analytics={dashboard.analytics} />
          ) : null}

          {isPublicView ? (
            <section className="mb-8 rounded-2xl border border-border-soft bg-surface p-6">
              <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Users size={16} className="text-primary" />
                People who converted through your links
              </div>
              <p className="mb-5 text-sm text-text-muted">
                Each name below is a paid conversion — $20 per person. Include this list in your
                payout CSV export.
              </p>
              {converters.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border-soft text-xs uppercase tracking-wide text-text-muted">
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Email</th>
                        <th className="px-3 py-2 font-medium">Post / link</th>
                        <th className="px-3 py-2 font-medium">Coach</th>
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium text-right">Payout</th>
                      </tr>
                    </thead>
                    <tbody>
                      {converters.map((row) => (
                        <tr key={row.entitlement_id} className="border-b border-border-soft/60">
                          <td className="px-3 py-3 font-medium text-text-primary">{row.name}</td>
                          <td className="px-3 py-3 text-text-secondary">{row.email || "—"}</td>
                          <td className="px-3 py-3 text-text-secondary">{row.link_label || row.link_code}</td>
                          <td className="px-3 py-3 text-text-secondary">@{row.coach_handle}</td>
                          <td className="px-3 py-3 text-text-muted">{formatStepDate(row.converted_at)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-primary">$20</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-text-muted">
                  No paid conversions yet. Share your link and check back when someone joins.
                </p>
              )}
            </section>
          ) : null}

          {showCoachSplit ? (
            <>
              <section className="mb-10 rounded-2xl border border-primary/20 bg-primary/5 p-6">
                <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
                  <Video size={16} className="text-primary" />
                  Your referral links
                </div>
                <p className="mb-5 text-sm text-text-muted">
                  Links you created to promote your coaching page. You keep ~70% of ARR after an
                  approximate 0–5% processing fee (admin + card costs). Contact the FitFo team for
                  your exact rate.
                </p>
                {ownTotals ? (
                  <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard
                      label="Gross annual cut (70%)"
                      value={formatMoney(ownTotals.your_cut_cents ?? 0)}
                      sub="Before processing fees"
                      accent
                    />
                    <StatCard
                      label="Est. net (after fees)"
                      value={`${formatMoney(ownTotals.net_cut_high_cents ?? ownTotals.your_cut_cents ?? 0)} – ${formatMoney(ownTotals.net_cut_low_cents ?? ownTotals.your_cut_cents ?? 0)}`}
                      sub="Approx. 0–5% withheld — ask the team"
                    />
                    <StatCard label="ARR driven" value={formatMoney(ownTotals.arr_cents ?? 0)} />
                    <StatCard label="Conversions" value={String(ownTotals.payments ?? 0)} />
                  </div>
                ) : null}

                {dashboard.links.length ? (
                  <div className="mb-6 grid gap-4 xl:grid-cols-2">
                    <ReferralLinkPerformanceChart links={dashboard.links} />
                    <ReferralArrDonut links={dashboard.links} />
                  </div>
                ) : null}

                <div className="space-y-4">
                  {dashboard.links.length ? (
                    dashboard.links.map((link) => <LinkRow key={link.id} link={link} />)
                  ) : (
                    <p className="rounded-2xl border border-dashed border-border-soft bg-surface p-8 text-center text-sm text-text-muted">
                      You haven&apos;t created any referral links yet. Make one above to track your own posts.
                    </p>
                  )}
                </div>
              </section>

              <section className="mb-4 rounded-2xl border border-border-soft bg-surface p-6">
                <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
                  <Users size={16} className="text-primary" />
                  Other creators promoting your page
                </div>
                <p className="mb-5 text-sm text-text-muted">
                  Referral links other people made pointing to your coaching storefront. Earnings go to them — you see the traffic and revenue they drove.
                </p>
                {partnerTotals ? <TotalsGrid totals={partnerTotals} accentCut={false} /> : null}

                <div className="space-y-4">
                  {dashboard.partner_links?.length ? (
                    dashboard.partner_links.map((link) => (
                      <PartnerLinkRow key={link.id} link={link} />
                    ))
                  ) : (
                    <p className="rounded-2xl border border-dashed border-border-soft bg-surface-muted p-8 text-center text-sm text-text-muted">
                      No creator referrals to your page yet. When partners share links to @{dashboard.coach_handle}, they&apos;ll show up here.
                    </p>
                  )}
                </div>
              </section>
            </>
          ) : isCoachView && isScopedLink ? (
            <div className="space-y-4">
              {[...(dashboard.links ?? []), ...(dashboard.partner_links ?? [])].map((link) =>
                (link.creator_email || "").trim().toLowerCase() === exportEmail ? (
                  <LinkRow key={link.id} link={link} />
                ) : (
                  <PartnerLinkRow key={link.id} link={link} />
                ),
              )}
            </div>
          ) : (
            <>
              {!isPublicView && !isScopedLink && dashboard?.links.length ? (
                <div className="mb-8 grid gap-4 xl:grid-cols-2">
                  <ReferralLinkPerformanceChart links={dashboard.links} />
                  <ReferralArrDonut links={dashboard.links} />
                </div>
              ) : null}

              {!isScopedLink ? (
                <>
              <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Users size={16} className="text-primary" />
                Per-post breakdown
              </div>
              <div className="space-y-4">
                {dashboard?.links.length ? (
                  dashboard.links.map((link) =>
                    isPublicView ? (
                      <PublicLinkRow key={link.id} link={link} />
                    ) : (
                      <LinkRow key={link.id} link={link} />
                    ),
                  )
                ) : (
                  <p className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-text-muted">
                    No links yet for this email. Create one above and share it in your next post.
                  </p>
                )}
              </div>
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {dashboard ? (
        <ReferralLinksFooter
          title={footerTitle}
          description={footerDescription}
          ownLinks={footerLinks.own}
          partnerLinks={showCoachSplit && !isScopedLink ? footerLinks.partner : undefined}
        />
      ) : createdLink ? (
        <ReferralLinksFooter
          title="Your referral links"
          description="Copy and share this trackable URL."
          ownLinks={[createdLink]}
        />
      ) : null}

      <ReferralInteractionsPanel
        open={interactionsOpen}
        onClose={() => setInteractionsOpen(false)}
        scopeLabel={selectedScopeLabel}
        fetchInput={interactionsFetchInput}
      />

      <ReferralCsvExportModal
        open={csvModal !== null}
        title={csvModal === "payout" ? "Export payout CSV" : "Export master CSV"}
        onClose={() => setCsvModal(null)}
        onSelect={(period) => {
          if (csvModal) downloadCsv(csvModal, period);
        }}
      />
    </div>
  );
}
