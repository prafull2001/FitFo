"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  List,
  Loader2,
  RefreshCw,
  ExternalLink,
} from "lucide-react";

import {
  adminReferralMasterCsvUrl,
  fetchAdminReferralInteractions,
  fetchAdminReferralsDashboard,
  fetchAdminReferralsMaster,
  type AdminReferralPerson,
  type AdminReferralsMaster,
} from "@/lib/adminReferralsApi";
import type { CoachingReferralLink, ReferralCsvPeriod, ReferralInteraction } from "@/lib/coachingApi";
import {
  PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS,
  PUBLIC_REFERRAL_PAYOUT_CENTS,
  referralMasterCsvUrl,
  referralPayoutCsvUrl,
} from "@/lib/coachingApi";
import {
  ReferralArrDonut,
  ReferralFunnelChart,
  ReferralLinkPerformanceChart,
  ReferralTimelineChart,
} from "@/components/coaching/ReferralAnalyticsCharts";
import { ReferralBehaviorCharts } from "@/components/coaching/ReferralBehaviorCharts";
import { ReferralCsvExportModal } from "@/components/coaching/ReferralCsvExportModal";

type Scope =
  | { kind: "master" }
  | { kind: "creator"; email: string; label: string }
  | { kind: "coach"; handle: string; label: string }
  | { kind: "coach_viewer"; handle: string; viewerEmail: string; label: string };

function formatMoney(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function formatWhen(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-text-primary">{value}</p>
      {sub ? <p className="mt-1 text-xs text-text-muted">{sub}</p> : null}
    </div>
  );
}

function CopyableUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy link:", url);
    }
  };
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate font-mono text-xs text-primary">{url}</span>
      <button
        type="button"
        onClick={() => void copy()}
        className="shrink-0 rounded-lg border border-border-soft p-1.5 text-text-muted hover:text-primary"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  );
}

function AdminInteractionsOverlay({
  open,
  onClose,
  title,
  params,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  params: URLSearchParams;
}) {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<ReferralInteraction[]>([]);
  const [selected, setSelected] = useState<ReferralInteraction | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setSelected(null);
    void fetchAdminReferralInteractions(params)
      .then((data) => {
        if (!cancelled) setRows(data.interactions ?? []);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, params]);

  if (!open) return null;

  const line = (row: ReferralInteraction) =>
    [
      row.identity,
      row.device_type || "?",
      row.geo || row.timezone || "?",
      row.step || row.event_type,
      formatWhen(row.occurred_at),
      row.code,
      row.link_label,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#080808]">
      <header className="flex items-center justify-between border-b border-border-soft px-4 py-4 sm:px-6">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">
            {selected ? "Interaction details" : "All interactions"}
          </h2>
          <p className="text-sm text-text-muted">{title}</p>
        </div>
        <button
          type="button"
          onClick={() => (selected ? setSelected(null) : onClose())}
          className="rounded-xl border border-border-soft px-4 py-2 text-sm text-text-muted hover:text-text-primary"
        >
          {selected ? "Back" : "Close"}
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-sm text-text-muted">
            <Loader2 size={16} className="animate-spin" /> Loading…
          </p>
        ) : selected ? (
          <dl className="space-y-3 px-4 py-4 font-mono text-sm sm:px-6">
            {Object.entries(selected).map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs uppercase text-text-muted">{key}</dt>
                <dd className="mt-1 break-all text-text-primary">{String(value ?? "—")}</dd>
              </div>
            ))}
          </dl>
        ) : rows.length ? (
          <ul className="divide-y divide-border-soft">
            {rows.map((row) => (
              <li key={`${row.kind}-${row.id}`}>
                <button
                  type="button"
                  onClick={() => setSelected(row)}
                  className="block w-full truncate px-4 py-3 text-left font-mono text-xs text-text-secondary hover:bg-surface-muted sm:px-6 sm:text-sm"
                >
                  {line(row)}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-16 text-center text-sm text-text-muted">No interactions recorded.</p>
        )}
      </div>
    </div>
  );
}

function PersonButton({
  active,
  title,
  sub,
  onClick,
}: {
  active: boolean;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
        active
          ? "border-primary/40 bg-primary/10"
          : "border-border-soft bg-surface hover:border-primary/30"
      }`}
    >
      <p className="truncate text-sm font-semibold text-text-primary">{title}</p>
      <p className="truncate text-xs text-text-muted">{sub}</p>
    </button>
  );
}

export function AdminReferralsDashboard({ embedded = false }: { embedded?: boolean } = {}) {
  const [scope, setScope] = useState<Scope>({ kind: "master" });
  const [master, setMaster] = useState<AdminReferralsMaster | null>(null);
  const [dashboard, setDashboard] = useState<AdminReferralsMaster | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [interactionsOpen, setInteractionsOpen] = useState(false);
  const [csvModal, setCsvModal] = useState<"payout" | "master" | null>(null);

  const loadMaster = useCallback(async () => {
    const data = await fetchAdminReferralsMaster();
    setMaster(data);
    return data;
  }, []);

  const loadScope = useCallback(async (nextScope: Scope) => {
    setLoading(true);
    setError(null);
    try {
      if (nextScope.kind === "master") {
        const data = master ?? (await loadMaster());
        setDashboard(data);
      } else {
        const q = new URLSearchParams();
        if (nextScope.kind === "creator") {
          q.set("creator_email", nextScope.email);
        } else if (nextScope.kind === "coach_viewer") {
          q.set("coach_handle", nextScope.handle);
          q.set("viewer_email", nextScope.viewerEmail);
        } else {
          q.set("coach_handle", nextScope.handle);
        }
        const data = await fetchAdminReferralsDashboard(q);
        setDashboard(data);
      }
    } catch (e) {
      setDashboard(null);
      setError(e instanceof Error ? e.message : "Could not load referrals.");
    } finally {
      setLoading(false);
    }
  }, [loadMaster, master]);

  useEffect(() => {
    void loadMaster()
      .then((data) => {
        setDashboard(data);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Could not load referrals.");
      })
      .finally(() => setLoading(false));
  }, [loadMaster]);

  useEffect(() => {
    void loadScope(scope);
  }, [scope, loadScope]);

  const active = dashboard;
  const totals = active?.totals;
  const links = active?.links ?? [];
  const converters = active?.converters ?? [];
  const creators = master?.creators ?? [];
  const coaches = master?.coaches ?? [];

  const scopeTitle = useMemo(() => {
    if (scope.kind === "master") return "Master · all referral links";
    if (scope.kind === "creator") return `Creator · ${scope.label}`;
    if (scope.kind === "coach_viewer") {
      return `Coach dashboard · @${scope.handle} as ${scope.label}`;
    }
    return `Coach page · @${scope.handle} (all links)`;
  }, [scope]);

  const interactionParams = useMemo(() => {
    const q = new URLSearchParams();
    if (scope.kind === "master") {
      q.set("all_links", "true");
    } else if (scope.kind === "creator") {
      q.set("creator_email", scope.email);
    } else if (scope.kind === "coach_viewer") {
      q.set("coach_handle", scope.handle);
      q.set("viewer_email", scope.viewerEmail);
    } else {
      q.set("coach_handle", scope.handle);
    }
    return q;
  }, [scope]);

  const activeCoachHandle =
    scope.kind === "coach" || scope.kind === "coach_viewer" ? scope.handle : null;

  const coachCreators = useMemo(() => {
    if (!activeCoachHandle) return [];
    const emails = new Set<string>();
    return (master?.links ?? [])
      .filter(
        (link) =>
          link.coach_handle === activeCoachHandle &&
          (link.creator_email || "").trim(),
      )
      .filter((link) => {
        const email = (link.creator_email || "").trim().toLowerCase();
        if (emails.has(email)) return false;
        emails.add(email);
        return true;
      })
      .map((link) => ({
        key: (link.creator_email || "").trim().toLowerCase(),
        creator_email: (link.creator_email || "").trim().toLowerCase(),
        creator_name: link.creator_name,
        link_count: 0,
        clicks: 0,
        payments: 0,
      }));
  }, [activeCoachHandle, master?.links]);

  const refresh = () => void loadScope(scope);

  const exportScopeParams = useMemo(() => {
    const q = new URLSearchParams();
    if (scope.kind === "master") {
      q.set("all_links", "true");
    } else if (scope.kind === "creator") {
      q.set("creator_email", scope.email);
    } else if (scope.kind === "coach_viewer") {
      q.set("coach_handle", scope.handle);
      q.set("viewer_email", scope.viewerEmail);
    } else {
      q.set("coach_handle", scope.handle);
    }
    return q;
  }, [scope]);

  const payoutCreatorEmail =
    scope.kind === "creator" ? scope.email : null;

  const publicPayoutCount = totals?.payments ?? 0;
  const publicPayoutEligible =
    payoutCreatorEmail !== null &&
    publicPayoutCount >= PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS;

  const downloadCsv = (kind: "payout" | "master", period: ReferralCsvPeriod) => {
    let url = "";
    if (kind === "payout") {
      if (!payoutCreatorEmail) return;
      url = referralPayoutCsvUrl(payoutCreatorEmail, { days: period });
    } else if (scope.kind === "creator") {
      url = adminReferralMasterCsvUrl(exportScopeParams, period);
    } else if (scope.kind === "coach_viewer") {
      url = referralMasterCsvUrl({
        coachHandle: scope.handle,
        viewerEmail: scope.viewerEmail,
        days: period,
      });
    } else {
      url = adminReferralMasterCsvUrl(exportScopeParams, period);
    }
    window.location.assign(url);
  };

  return (
    <div className={embedded ? "grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]" : "mt-8 grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]"}>
      <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <div className="rounded-2xl border border-border-soft bg-surface p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Scope
          </p>
          <PersonButton
            active={scope.kind === "master"}
            title="Master"
            sub="Every link & all stats"
            onClick={() => setScope({ kind: "master" })}
          />
        </div>

        {creators.length ? (
          <div className="rounded-2xl border border-border-soft bg-surface p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
              Creator dashboards ({creators.length})
            </p>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {creators.map((person) => {
                const hasEmail = Boolean(person.creator_email);
                return (
                  <PersonButton
                    key={person.key || person.creator_email || person.creator_name || "anon"}
                    active={
                      scope.kind === "creator" &&
                      hasEmail &&
                      scope.email === person.creator_email
                    }
                    title={person.creator_name || person.creator_email || "Anonymous"}
                    sub={
                      hasEmail
                        ? `${person.link_count} links · ${person.clicks} clicks · ${person.payments} paid${
                            person.payments >= PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS
                              ? " · payout eligible"
                              : ""
                          }`
                        : "No email on file — cannot open dashboard"
                    }
                    onClick={() => {
                      if (!person.creator_email) return;
                      setScope({
                        kind: "creator",
                        email: person.creator_email,
                        label: person.creator_name || person.creator_email,
                      });
                    }}
                  />
                );
              })}
            </div>
          </div>
        ) : null}

        {coaches.length ? (
          <div className="rounded-2xl border border-border-soft bg-surface p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
              Coach pages ({coaches.length})
            </p>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {coaches.map((person: AdminReferralPerson) => (
                <PersonButton
                  key={person.coach_handle}
                  active={
                    scope.kind === "coach" &&
                    scope.handle === person.coach_handle
                  }
                  title={`@${person.coach_handle}`}
                  sub={`${person.link_count} links · ${person.creator_count ?? 0} creators · ${person.payments} paid`}
                  onClick={() =>
                    setScope({
                      kind: "coach",
                      handle: person.coach_handle!,
                      label: person.coach_handle!,
                    })
                  }
                />
              ))}
            </div>
          </div>
        ) : null}

        {coachCreators.length ? (
          <div className="rounded-2xl border border-border-soft bg-surface p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
              Open coach dashboard as…
            </p>
            <div className="space-y-2">
              {coachCreators.map((person) => (
                <PersonButton
                  key={person.creator_email!}
                  active={
                    scope.kind === "coach_viewer" &&
                    scope.viewerEmail === person.creator_email
                  }
                  title={person.creator_name || person.creator_email!}
                  sub={`Their view of @${activeCoachHandle}`}
                  onClick={() => {
                    if (!activeCoachHandle || !person.creator_email) return;
                    setScope({
                      kind: "coach_viewer",
                      handle: activeCoachHandle,
                      viewerEmail: person.creator_email,
                      label: person.creator_name || person.creator_email,
                    });
                  }}
                />
              ))}
            </div>
          </div>
        ) : null}
      </aside>

      <div className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-text-primary">{scopeTitle}</h2>
            <p className="text-sm text-text-muted">
              Same data creators and coaches see on{" "}
              <a
                href="/coaching/referrals"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                /coaching/referrals <ExternalLink size={12} />
              </a>
              . Public creators earn ${PUBLIC_REFERRAL_PAYOUT_CENTS / 100} per paid conversion
              during beta; coaches earn ~70% ARR on their own links.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-semibold text-text-primary hover:border-primary/40"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setInteractionsOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-semibold text-text-primary hover:border-primary/40"
            >
              <List size={14} />
              View clicks
            </button>
            {payoutCreatorEmail ? (
              <button
                type="button"
                onClick={() => setCsvModal("payout")}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-semibold text-text-primary hover:border-primary/40"
              >
                <Download size={14} />
                Export payout CSV
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setCsvModal("master")}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-semibold text-text-primary hover:border-primary/40"
            >
              <Download size={14} />
              Export master CSV
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-text-secondary">
          <span className="font-semibold text-text-primary">Public referral beta.</span> Creators on
          the public page earn ${PUBLIC_REFERRAL_PAYOUT_CENTS / 100} per paid conversion. At least{" "}
          <span className="font-semibold text-text-primary">
            {PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS} paid conversions
          </span>{" "}
          are required before FitFo issues a payout; they must email{" "}
          <a href="mailto:support@fitfo.app" className="font-medium text-primary hover:underline">
            support@fitfo.app
          </a>{" "}
          to enroll and submit a payout CSV. Coach-owned links use the ~70% ARR share model instead.
        </div>

        {scope.kind === "creator" ? (
          <div
            className={`rounded-xl border px-4 py-3 text-sm ${
              publicPayoutEligible
                ? "border-primary/30 bg-primary/10 text-text-primary"
                : "border-border-soft bg-surface-muted text-text-secondary"
            }`}
          >
            <span className="font-semibold">{scope.label}</span> has{" "}
            <span className="font-semibold tabular-nums">{publicPayoutCount}</span> paid conversion
            {publicPayoutCount === 1 ? "" : "s"}
            {publicPayoutEligible
              ? ` — eligible for payout (${formatMoney(publicPayoutCount * PUBLIC_REFERRAL_PAYOUT_CENTS)} at $${PUBLIC_REFERRAL_PAYOUT_CENTS / 100}/conversion).`
              : ` — needs ${PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS - publicPayoutCount} more before payout eligibility.`}
          </div>
        ) : null}

        {error ? <p className="text-sm text-red-400">{error}</p> : null}

        {loading && !active ? (
          <p className="text-sm text-text-muted">Loading referral data…</p>
        ) : active && totals ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <StatCard label="Links" value={String(totals.link_count)} />
              <StatCard label="Clicks" value={String(totals.clicks)} />
              <StatCard label="Signups" value={String(totals.signups)} />
              <StatCard label="Payments" value={String(totals.payments)} />
              <StatCard
                label="ARR driven"
                value={formatMoney(totals.arr_cents)}
                sub={`MRR ${formatMoney(totals.mrr_cents)}`}
              />
            </div>

            {active.funnel && active.timeseries ? (
              <div className="grid gap-4 xl:grid-cols-2">
                <ReferralFunnelChart
                  clicks={active.funnel.clicks}
                  signups={active.funnel.signups}
                  payments={active.funnel.payments}
                  clickToSignupPct={active.funnel.click_to_signup_pct}
                  signupToPaymentPct={active.funnel.signup_to_payment_pct}
                />
                <ReferralTimelineChart series={active.timeseries} />
              </div>
            ) : null}

            {active.analytics ? <ReferralBehaviorCharts analytics={active.analytics} /> : null}

            {links.length ? (
              <div className="grid gap-4 xl:grid-cols-2">
                <ReferralLinkPerformanceChart links={links} />
                <ReferralArrDonut links={links} />
              </div>
            ) : null}

            <section className="rounded-2xl border border-border-soft bg-surface p-5">
              <h3 className="text-sm font-semibold text-text-primary">All links in scope</h3>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border-soft text-xs uppercase tracking-wide text-text-muted">
                      <th className="px-2 py-2">Label</th>
                      <th className="px-2 py-2">Creator</th>
                      <th className="px-2 py-2">Coach</th>
                      <th className="px-2 py-2">Code</th>
                      <th className="px-2 py-2">Clicks</th>
                      <th className="px-2 py-2">Paid</th>
                      <th className="px-2 py-2">ARR</th>
                      <th className="px-2 py-2">URL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {links.map((link: CoachingReferralLink) => (
                      <tr key={link.id} className="border-b border-border-soft/60">
                        <td className="px-2 py-3 font-medium">{link.label}</td>
                        <td className="px-2 py-3 text-text-secondary">
                          {link.creator_name}
                          {link.creator_email ? (
                            <span className="block text-xs text-text-muted">{link.creator_email}</span>
                          ) : null}
                        </td>
                        <td className="px-2 py-3">@{link.coach_handle}</td>
                        <td className="px-2 py-3 font-mono text-xs">{link.code}</td>
                        <td className="px-2 py-3 tabular-nums">{link.stats?.clicks ?? 0}</td>
                        <td className="px-2 py-3 tabular-nums">{link.stats?.payments ?? 0}</td>
                        <td className="px-2 py-3 tabular-nums">
                          {formatMoney(link.stats?.arr_cents ?? 0)}
                        </td>
                        <td className="px-2 py-3">
                          <CopyableUrl url={link.url} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-border-soft bg-surface p-5">
              <h3 className="text-sm font-semibold text-text-primary">Paid conversions</h3>
              {converters.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border-soft text-xs uppercase tracking-wide text-text-muted">
                        <th className="px-2 py-2">Name</th>
                        <th className="px-2 py-2">Email</th>
                        <th className="px-2 py-2">Link</th>
                        <th className="px-2 py-2">Coach</th>
                        <th className="px-2 py-2">Date</th>
                        <th className="px-2 py-2 text-right">Payout</th>
                      </tr>
                    </thead>
                    <tbody>
                      {converters.map((row) => (
                        <tr key={row.entitlement_id} className="border-b border-border-soft/60">
                          <td className="px-2 py-3">{row.name}</td>
                          <td className="px-2 py-3 text-text-secondary">{row.email || "—"}</td>
                          <td className="px-2 py-3">{row.link_label || row.link_code}</td>
                          <td className="px-2 py-3">@{row.coach_handle}</td>
                          <td className="px-2 py-3 text-text-muted">{formatWhen(row.converted_at)}</td>
                          <td className="px-2 py-3 text-right font-semibold text-primary">
                            ${(row.payout_cents / 100).toFixed(0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-4 text-sm text-text-muted">No paid conversions in this scope yet.</p>
              )}
            </section>

            {active.partner_links?.length ? (
              <section className="rounded-2xl border border-border-soft bg-surface p-5">
                <h3 className="text-sm font-semibold text-text-primary">
                  Partner links (other creators on this coach page)
                </h3>
                <div className="mt-4 space-y-3">
                  {active.partner_links.map((link) => (
                    <div
                      key={link.id}
                      className="rounded-xl border border-border-soft bg-surface-muted p-3"
                    >
                      <p className="font-medium">{link.label}</p>
                      <p className="text-xs text-text-muted">
                        {link.creator_name} · @{link.coach_handle}
                      </p>
                      <CopyableUrl url={link.url} />
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}
      </div>

      <AdminInteractionsOverlay
        open={interactionsOpen}
        onClose={() => setInteractionsOpen(false)}
        title={scopeTitle}
        params={interactionParams}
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
